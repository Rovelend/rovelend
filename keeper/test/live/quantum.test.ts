// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import {
  type Abi, type Address, type Hex, bytesToHex, concatHex, createPublicClient, decodeErrorResult, decodeFunctionResult,
  encodeAbiParameters, encodeDeployData, encodeFunctionData, getContractAddress, hexToBytes, http, keccak256, maxUint256,
  numberToHex, pad, parseAbi, parseEther, toHex,
} from 'viem';

/**
 * Runs a two-key loan with real ML-DSA-65 signatures against X Layer mainnet: the live precompile, prices, USDG and the
 * live Rovelend pool. Everything happens inside read-only eth_call requests, so nothing is sent or stored.
 * Needs `forge build` first.
 */
const client = createPublicClient({ transport: http(process.env.XLAYER_RPC_URL ?? 'https://rpc.xlayer.tech', { retryCount: 5 }) });
const POOL: Address = '0x8747cF7c913B63129543B97811dB7268a88072bC';
const USDG: Address = '0x4ae46a509f6b1d9056937ba4500cb143933d2dc8';
const WOKB: Address = '0xe538905cf8410324e03a5a23c1c177a474d59b2b';
const OWNER: Address = '0xbb9a35f790ea6ea9763b99e885f33bcf95860d40'; // any account with USDG
const RECEIVER: Address = '0x000000000000000000000000000000000000c002';
const CREATE2: Address = '0x4e59b44847b379578588920ca78fbf26c0b4956c';
const SALT = pad('0x01');

const artifact = (name: string) => JSON.parse(readFileSync(new URL(`../../../contracts/out/${name}.sol/${name}.json`, import.meta.url), 'utf8'));
const [accountArtifact, factoryArtifact, driver] = ['QuantumAccount', 'QuantumAccountFactory', 'QuantumDriver'].map(artifact);
const abi = accountArtifact.abi as Abi;
const erc20 = parseAbi(['function approve(address,uint256) returns (bool)', 'function balanceOf(address) view returns (uint256)']);
const poolAbi = parseAbi(['function debtOf(address,address) view returns (uint256)']);

const initCode = encodeDeployData({ abi: factoryArtifact.abi, bytecode: factoryArtifact.bytecode.object, args: [POOL] });
const FACTORY = getContractAddress({ opcode: 'CREATE2', from: CREATE2, salt: SALT, bytecode: initCode });
const implementation = getContractAddress({ from: FACTORY, nonce: 1n });
const ACCOUNT = getContractAddress({
  opcode: 'CREATE2', from: FACTORY, salt: pad(OWNER), bytecode: concatHex(['0x3d602d80600a3d3981f3363d3d373d3d3d363d73', implementation, '0x5af43d82803e903d91602b57fd5bf3']),
});

type Call = { target: Address; data: Hex };
const on = (functionName: string, args: unknown[]): Call => ({ target: ACCOUNT, data: encodeFunctionData({ abi, functionName, args }) });
const token = (target: Address, functionName: 'approve' | 'balanceOf', args: any): Call => ({ target, data: encodeFunctionData({ abi: erc20, functionName, args }) });
const hash = (types: string, values: unknown[]) => keccak256(encodeAbiParameters(types.split(',').map((type) => ({ type })), values));
const typeHash = (text: string) => keccak256(toHex(text));

const newKey = () => {
  const pair = ml_dsa65.keygen(crypto.getRandomValues(new Uint8Array(32)));
  const publicKey = bytesToHex(pair.publicKey);
  return { publicKey, keyHash: keccak256(publicKey), sign: (digest: Hex) => bytesToHex(ml_dsa65.sign(hexToBytes(digest), pair.secretKey)) };
};
const digest = (keyHash: Hex, nonce: bigint, action: Hex) =>
  hash('bytes32,uint256,address,address,bytes32,uint256,bytes32', [typeHash('Rovelend Quantum v1'), 196n, ACCOUNT, OWNER, keyHash, nonce, action]);
const loan = (name: string, amount: bigint) =>
  hash('bytes32,address,uint256,address,uint256', [typeHash(`${name}(address asset,uint256 amount,address receiver,uint256 deadline)`), WOKB, amount, RECEIVER, maxUint256]);

test('a two-key loan works with real signatures on the live chain', async () => {
  const balanceSlots = await Promise.all([0n, 1n, 2n, 3n, 4n, 5n, 51n].map(async (n) => {
    const slot = hash('address,uint256', [OWNER, n]);
    const { data } = await client.call({ ...{ to: WOKB, data: token(WOKB, 'balanceOf', [OWNER]).data }, stateOverride: [{ address: WOKB, stateDiff: [{ slot, value: pad('0x1234567') }] }] });
    return BigInt(data!) === 0x1234567n ? slot : undefined;
  }));
  const slot = balanceSlots.find((s) => s);
  assert.ok(slot, 'balance slot of WOKB');

  const run = async (calls: Call[]) => {
    const { data } = await client.call({
      to: OWNER, gas: 29_000_000n, data: encodeFunctionData({ abi: driver.abi, functionName: 'run', args: [calls] }),
      stateOverride: [{ address: OWNER, code: driver.deployedBytecode.object }, { address: WOKB, stateDiff: [{ slot, value: pad(numberToHex(parseEther('1'))) }] }],
    });
    return decodeFunctionResult({ abi: driver.abi as Abi, functionName: 'run', data: data! }) as { ok: boolean; data: Hex; gasUsed: bigint }[];
  };
  const failure = (r: { ok: boolean; data: Hex }) => (r.ok ? 'no error' : decodeErrorResult({ abi, data: r.data }).errorName);

  const [key, stranger] = [newKey(), newKey()];
  const register = digest(key.keyHash, 0n, hash('bytes32,uint256', [typeHash('Register(uint256 recoveryDelay)'), 0n]));
  const shares = 2_000_000n;
  const withdraw = [shares, shares - 1_000n, RECEIVER, maxUint256] as const;
  const withdrawAction = hash('bytes32,uint256,uint256,address,uint256', [typeHash('Withdraw(uint256 shares,uint256 minAssets,address receiver,uint256 deadline)'), ...withdraw]);
  const borrow = [WOKB, 1_000_000n, RECEIVER, maxUint256] as const;
  const back = [WOKB, parseEther('1'), RECEIVER, maxUint256] as const;
  const borrowDigest = digest(key.keyHash, 1n, loan('Borrow', borrow[1]));
  const signed = key.sign(borrowDigest);
  const damaged = concatHex([signed.slice(0, 200) as Hex, `0x${signed.slice(200, 202) === '00' ? '01' : '00'}`, `0x${signed.slice(202)}`]);

  const steps: [string, Call, string?][] = [
    ['deploy', { target: CREATE2, data: concatHex([SALT, initCode]) }],
    ['create', { target: FACTORY, data: encodeFunctionData({ abi: factoryArtifact.abi, functionName: 'create', args: [0n, key.publicKey, key.sign(register)] }) }],
    ['approve USDG', token(USDG, 'approve', [ACCOUNT, maxUint256])],
    ['approve WOKB', token(WOKB, 'approve', [ACCOUNT, maxUint256])],
    ['supply', on('supply', [5_000_000n])],
    ['collateral', on('depositCollateral', [WOKB, parseEther('1')])],
    ['damaged signature', on('borrow', [...borrow, key.publicKey, damaged]), 'InvalidSignature'],
    ['stranger with the right key hash', on('borrow', [...borrow, key.publicKey, stranger.sign(borrowDigest)]), 'InvalidSignature'],
    ['stranger', on('borrow', [...borrow, stranger.publicKey, stranger.sign(borrowDigest)]), 'WrongKey'],
    ['other receiver', on('borrow', [WOKB, borrow[1], OWNER, maxUint256, key.publicKey, signed]), 'InvalidSignature'],
    ['borrow', on('borrow', [...borrow, key.publicKey, signed])],
    ['replay', on('borrow', [...borrow, key.publicKey, signed]), 'InvalidSignature'],
    ['repay', on('repay', [WOKB, maxUint256])],
    ['collateral back', on('withdrawCollateral', [...back, key.publicKey, key.sign(digest(key.keyHash, 2n, loan('WithdrawCollateral', back[1])))])],
    ['withdraw', on('withdraw', [...withdraw, key.publicKey, key.sign(digest(key.keyHash, 3n, withdrawAction))])],
    ['received USDG', token(USDG, 'balanceOf', [RECEIVER])],
    ['received WOKB', token(WOKB, 'balanceOf', [RECEIVER])],
    ['debt', { target: POOL, data: encodeFunctionData({ abi: poolAbi, functionName: 'debtOf', args: [ACCOUNT, WOKB] }) }],
  ];
  const [results, before] = await Promise.all([run(steps.map((s) => s[1])), run([token(USDG, 'balanceOf', [RECEIVER]), token(WOKB, 'balanceOf', [RECEIVER])])]);
  steps.forEach(([name, , error], i) => {
    if (error) assert.equal(failure(results[i]!), error, name);
    else assert.ok(results[i]!.ok, `${name}: ${results[i]!.data}`);
  });
  const gained = (i: number, j: number) => BigInt(results[i]!.data) - BigInt(before[j]!.data);
  const usdg = gained(15, 0);
  assert.ok(usdg >= 2_999_000n && usdg <= 3_001_000n, `received ${usdg}`);
  assert.equal(gained(16, 1), parseEther('1'));
  assert.equal(BigInt(results[17]!.data), 0n);
  console.log(steps.map(([name], i) => `${name} ${results[i]!.gasUsed}`).join(', '));
});
