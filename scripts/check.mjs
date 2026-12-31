// SPDX-License-Identifier: MIT
// Compares the deployment on X Layer with this repository. Read-only. Run from the repository root after the launch.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const { createPublicClient, http, parseAbi, keccak256, toHex, getContractAddress } = createRequire(new URL('../keeper/package.json', import.meta.url))('viem');

const json = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const d = json('../keeper/deployments/xlayer.json');
const read = (name) => readFileSync(new URL(`../keeper/deployments/${name}.address`, import.meta.url), 'utf8').trim();
const [admin, guardian] = [read('rovelend-admin'), read('rovelend-guardian')];
const client = createPublicClient({ transport: http(process.env.XLAYER_RPC_URL ?? 'https://rpc.xlayer.tech', { retryCount: 6, retryDelay: 400 }) });
const abi = parseAbi([
  'function owner() view returns (address)', 'function guardian() view returns (address)', 'function supplyCap() view returns (uint256)',
  'function paused() view returns (bool)', 'function totalAssets() view returns (uint256)', 'function pool() view returns (address)',
  'function implementation() view returns (address)', 'function keyHash() view returns (bytes32)', 'function getMinDelay() view returns (uint256)',
  'function hasRole(bytes32,address) view returns (bool)', 'function getBorrowPrice(address) view returns (uint256)',
  'function markets(address) view returns (uint16,uint16,uint16,uint8,bool,bool,uint128,uint128)',
]);
const poolAbi = json('../contracts/out/LendingPool.sol/LendingPool.json').abi;
const get = (address, functionName, args = [], a = abi) => client.readContract({ address, abi: a, functionName, args });
let bad = 0;
const same = (name, got, want) => {
  const ok = String(got).toLowerCase() === String(want).toLowerCase();
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'BAD '} ${name}: ${got}${ok ? '' : ` (expected ${want})`}`);
};
/**
 * Runtime code without the immutable values, which differ per deployment, and without the compiler's trailing metadata,
 * a hash of the source text that changes with every comment.
 */
async function code(name, address) {
  const { object, immutableReferences } = json(`../contracts/out/${name}.sol/${name}.json`).deployedBytecode;
  const mask = (hex) => {
    const bytes = Buffer.from(hex.slice(2), 'hex');
    for (const { start, length } of Object.values(immutableReferences ?? {}).flat()) bytes.fill(0, start, start + length);
    return keccak256(bytes.subarray(0, bytes.length - 2 - (bytes.length > 2 ? bytes.readUInt16BE(bytes.length - 2) : 0)));
  };
  same(`${name} code`, mask((await client.getCode({ address })) ?? '0x'), mask(object));
}

same('chain', await client.getChainId(), 196);
const implementation = await get(d.accountFactory, 'implementation');
same('account implementation', implementation, getContractAddress({ from: d.accountFactory, nonce: 1n }));
await code('LendingPool', d.pool);
await code('OracleRouter', d.router);
await code('RevenueRouter', d.revenueRouter);
await code('LiquidationExecutor', d.executor);
await code('QuantumAccountFactory', d.accountFactory);
await code('QuantumAccount', implementation);
await code('QuantumAdmin', d.quantumAdmin);
for (const c of ['pool', 'router', 'revenueRouter']) same(`${c} owner is the timelock`, await get(d[c], 'owner'), d.timelock);
same('timelock delay', await get(d.timelock, 'getMinDelay'), 172800);
const role = (name) => keccak256(toHex(name));
same('two-key admin proposes', await get(d.timelock, 'hasRole', [role('PROPOSER_ROLE'), d.quantumAdmin]), true);
same('deployer cannot propose', await get(d.timelock, 'hasRole', [role('PROPOSER_ROLE'), admin]), false);
same('deployer has no admin role', await get(d.timelock, 'hasRole', [`0x${'0'.repeat(64)}`, admin]), false);
same('administrator wallet', await get(d.quantumAdmin, 'owner'), admin);
same('guardian', await get(d.pool, 'guardian'), guardian);
same('supply cap', await get(d.pool, 'supplyCap'), 50_000_000_000n);
same('paused', await get(d.pool, 'paused'), false);
same('accounts use this pool', await get(implementation, 'pool'), d.pool);
const limits = { WOKB: [5000, 6200, 10_000n * 10n ** 6n], xETH: [6000, 7000, 20_000n * 10n ** 6n], xSOL: [5500, 6600, 10_000n * 10n ** 6n] };
same('markets', d.markets.map((m) => m.symbol), Object.keys(limits));
for (const m of d.markets) {
  const c = await get(d.pool, 'markets', [m.asset], poolAbi);
  same(`${m.symbol} limits`, [c[0], c[1], c[6]], limits[m.symbol]);
  console.log(`     ${m.symbol} borrow price ${Number(await get(d.router, 'getBorrowPrice', [m.asset])) / 1e18}`);
}
console.log(`administrator key: ${BigInt(await get(d.quantumAdmin, 'keyHash')) ? 'linked' : 'NOT LINKED YET'}`);
console.log(bad ? `${bad} PROBLEMS` : 'ALL GOOD');
process.exit(bad ? 1 : 0);
