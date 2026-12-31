// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createTestClient, encodeDeployData, encodeFunctionData, http, maxUint256, parseAbi, publicActions, walletActions, type Abi, type Address, type Hex } from 'viem';
import { executorAbi, poolAbi } from '../src/abi.ts';
import { Alerts } from '../src/alerts.ts';
import { chainOf } from '../src/chain.ts';
import { loadConfig, type Config } from '../src/config.ts';
import { Liquidator } from '../src/liquidator.ts';
import { PositionBook, WAD } from '../src/positions.ts';

/**
 * Runs the bot against the contracts that are live on X Layer, on a local anvil fork. Nothing reaches the real chain.
 * Anvil has no ML-DSA-65 precompile. A stand-in accepts any input of the right length, so this test says nothing about
 * signatures; test/live/quantum.test.ts checks those against the real precompile. Needs `forge build` first.
 */
const PORT = 18_546;
const RPC = `http://127.0.0.1:${PORT}`;
const UPSTREAM = process.env.XLAYER_RPC_URL ?? 'https://rpc.xlayer.tech';
/** The first of anvil's published development keys. It is public and must never hold anything. */
const BOT_KEY: Hex = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const BOT: Address = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const PRECOMPILE: Address = '0x786C617965720000000000000000000000000100';
const USDG: Address = '0x4ae46a509f6b1d9056937ba4500cb143933d2dc8';
const USDG_HOLDER: Address = '0xbb9a35f790ea6ea9763b99e885f33bcf95860d40';
const WOKB_FEED: Address = '0x4Ff345b18a2bF894F8627F41501FBf30d5C5e7BE';
const lender: Address = '0x000000000000000000000000000000000000b001';
const alice: Address = '0x000000000000000000000000000000000000b002';
const small: Address = '0x000000000000000000000000000000000000b003';

const artifact = (path: string) => JSON.parse(readFileSync(new URL(`../../contracts/out/${path}.json`, import.meta.url), 'utf8'));
const [accountAbi, factoryAbi, adminAbi] = ['QuantumAccount', 'QuantumAccountFactory', 'QuantumAdmin'].map((n) => artifact(`${n}.sol/${n}`).abi as Abi);
const feedAbi = parseAbi([
  'function set(int256 answer, uint256 timestamp)',
  'function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)',
]);
const tokenAbi = parseAbi([
  'function transfer(address to, uint256 amount) returns (bool)',
  'function approve(address spender, uint256 amount) returns (bool)',
  'function balanceOf(address account) view returns (uint256)',
]);
const setOperatorAbi = parseAbi(['function setOperator(address newOperator)']);

const publicKey = (seed: string): Hex => `0x${seed.repeat(1_952)}`;
const signature: Hex = `0x${'5a'.repeat(3_309)}`;

const live = JSON.parse(readFileSync(new URL('../deployments/xlayer.json', import.meta.url), 'utf8'));
const { asset: WOKB, route } = live.markets.find((m: { symbol: string }) => m.symbol === 'WOKB');
const dir = mkdtempSync(join(tmpdir(), 'rovelend-e2e-'));
let anvil: ChildProcess;
let config: Config;
let client: ReturnType<typeof testClient>;

const testClient = (c: Config) =>
  createTestClient({ mode: 'anvil', chain: chainOf(c), transport: http(RPC, { timeout: 60_000 }) }).extend(publicActions).extend(walletActions);

/** The gas is fixed: anvil estimates at the time of the last block, where no interest is due yet, and comes out too low. */
async function as(account: Address, address: Address, abi: any, functionName: string, args: unknown[]): Promise<void> {
  await client.impersonateAccount({ address: account });
  await client.setBalance({ address: account, value: 10n ** 20n });
  const hash = await client.writeContract({ account, address, abi, functionName, args, chain: null, gas: 8_000_000n } as any);
  assert.equal((await client.waitForTransactionReceipt({ hash })).status, 'success', functionName);
  await client.stopImpersonatingAccount({ address: account });
}
const read = (address: Address, abi: any, functionName: string, args: unknown[] = []) => client.readContract({ address, abi, functionName, args } as any) as Promise<any>;
const debtOf = (account: Address): Promise<bigint> => read(live.pool, poolAbi, 'debtOf', [account, WOKB]);

const bot = (over: Partial<Config> = {}) => {
  const c = { ...config, stateDir: mkdtempSync(join(dir, 'state-')), ...over };
  return new Liquidator(client as any, c, new PositionBook(client as any, c.deployment, c.logRange, c.stateDir, 0n), new Alerts(undefined, 3_600));
};
const sending = { dryRun: false, privateKey: BOT_KEY };

/** Makes a two-key account through the live factory and takes a loan of `ltv` percent. Returns the account. */
async function borrower(owner: Address, collateral: bigint, ltv: bigint): Promise<Address> {
  await as(owner, live.accountFactory, factoryAbi, 'create', [0n, publicKey('a1'), signature]);
  const account: Address = await read(live.accountFactory, factoryAbi, 'accountOf', [owner]);
  await as(route[0], WOKB, tokenAbi, 'transfer', [owner, collateral]);
  await as(owner, WOKB, tokenAbi, 'approve', [account, collateral]);
  await as(owner, account, accountAbi, 'depositCollateral', [WOKB, collateral]);
  const value = (collateral * (await read(WOKB_FEED, feedAbi, 'latestRoundData'))[1]) / 10n ** 20n;
  await as(owner, account, accountAbi, 'borrow', [WOKB, (value * ltv) / 100n, owner, maxUint256, publicKey('a1'), signature]);
  return account;
}

let account: Address;
let smallAccount: Address;

before(async () => {
  anvil = spawn('anvil', ['--fork-url', UPSTREAM, '--chain-id', '31337', '--port', `${PORT}`, '--silent'], { stdio: 'ignore' });
  for (let i = 0; ; ++i) {
    const body = '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}';
    if (await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body }).then((r) => r.ok, () => false)) break;
    assert.ok(i < 100 && anvil.exitCode === null, 'anvil did not start');
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  const file = join(dir, 'deployment.json');
  const write = (startBlock: number) => writeFileSync(file, JSON.stringify({ ...live, chainId: 31337, startBlock }));
  const load = () => loadConfig({ KEEPER_RPC_URL: RPC, KEEPER_DEPLOYMENT: file, STATE_DIR: join(dir, 'state') });
  write(live.startBlock);
  config = load();
  client = testClient(config);
  // Loans opened on the real chain are not part of this test.
  write(Number(await client.getBlockNumber()) + 1);
  config = load();

  // Returns 1 if public key, signature and digest have the right length.
  await client.setCode({ address: PRECOMPILE, bytecode: '0x366114ad145f5260205ff3' });
  await as(USDG_HOLDER, USDG, tokenAbi, 'transfer', [lender, 20_000_000_000n]);
  await as(lender, USDG, tokenAbi, 'approve', [live.pool, maxUint256]);
  await as(lender, live.pool, parseAbi(['function supply(uint256 assets, address receiver) returns (uint256)']), 'supply', [20_000_000_000n, lender]);
  account = await borrower(alice, 10n * WAD, 48n);
  smallAccount = await borrower(small, WAD / 50n, 48n);
});

after(() => {
  anvil?.kill();
  rmSync(dir, { recursive: true, force: true });
});

test('the bot finds loans of two-key accounts and leaves healthy ones alone', async () => {
  const book = new PositionBook(client as any, config.deployment, config.logRange, mkdtempSync(join(dir, 'state-')), 0n);
  const positions = await book.refresh();
  assert.deepEqual(positions.map((p) => p.account.toLowerCase()).sort(), [account, smallAccount].map((a) => a.toLowerCase()).sort());
  assert.ok(positions.every((p) => p.health! > WAD));
  assert.deepEqual(await bot().run(), []);
});

test('the executor stays off until the administrator names an operator with both keys', async () => {
  await assert.rejects(bot(sending).check(), /not the operator/);
  const owner: Address = await read(live.quantumAdmin, adminAbi, 'owner');
  if (BigInt(await read(live.quantumAdmin, adminAbi, 'keyHash')) === 0n) {
    await as(owner, live.quantumAdmin, adminAbi, 'register', [0n, publicKey('c3'), signature]);
    const data = encodeFunctionData({ abi: setOperatorAbi, functionName: 'setOperator', args: [BOT] });
    await as(owner, live.quantumAdmin, adminAbi, 'execute', [live.executor, data, maxUint256, publicKey('c3'), signature]);
  } else {
    // The real key is registered by now and its public key is not known here.
    await as(live.quantumAdmin, live.executor, setOperatorAbi, 'setOperator', [BOT]);
  }
  assert.equal(await read(live.executor, executorAbi, 'operator'), BOT);
  await bot(sending).check();
});

test('after a price drop the bot repays the loan and the profit goes to the administrator', async () => {
  const [, answer] = await read(WOKB_FEED, feedAbi, 'latestRoundData');
  const decimals = await read(WOKB_FEED, parseAbi(['function decimals() view returns (uint8)']), 'decimals');
  const mock = artifact('MockAggregator.sol/MockAggregator');
  const { data: code } = await client.call({ data: encodeDeployData({ abi: mock.abi as Abi, bytecode: mock.bytecode.object, args: [decimals, answer] }) });
  await client.setCode({ address: WOKB_FEED, bytecode: code! });
  await client.setStorageAt({ address: WOKB_FEED, index: 0, value: `0x${'0'.repeat(64)}` });
  await as(lender, WOKB_FEED, feedAbi, 'set', [(answer * 75n) / 100n, (await client.getBlock()).timestamp]);

  const before = { debt: await debtOf(account), treasury: await read(USDG, tokenAbi, 'balanceOf', [live.quantumAdmin]) as bigint };
  assert.equal((await bot().run()).length > 0, true);
  assert.ok((await debtOf(account)) >= before.debt, 'a dry run sends nothing');

  const runner = bot(sending);
  for (let i = 0; i < 5 && (await runner.run()).length > 0; ++i);
  const debt = await debtOf(account);
  assert.equal(debt, 0n);
  assert.ok((await read(USDG, tokenAbi, 'balanceOf', [live.quantumAdmin])) > before.treasury);
});

test('a small loan is skipped at the default profit limit and closed without one', async () => {
  assert.ok((await debtOf(smallAccount)) > 0n, 'left open so far');
  await bot({ ...sending, minProfit: 0 }).run();
  assert.equal(await debtOf(smallAccount), 0n);
});

test('the owner still gets the rest of the collateral with both keys', async () => {
  const [collateral] = (await read(live.pool, parseAbi(['function positions(address,address) view returns (uint128 collateral, uint128 debtShares)']), 'positions', [account, WOKB])) as [bigint, bigint];
  assert.ok(collateral > 0n);
  const before = (await read(WOKB, tokenAbi, 'balanceOf', [alice])) as bigint;
  await as(alice, account, accountAbi, 'withdrawCollateral', [WOKB, collateral, alice, maxUint256, publicKey('a1'), signature]);
  assert.equal(((await read(WOKB, tokenAbi, 'balanceOf', [alice])) as bigint) - before, collateral);
});
