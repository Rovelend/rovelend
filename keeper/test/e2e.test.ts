// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createTestClient, http, parseAbi, publicActions, walletActions, type Address, type Hex } from 'viem';
import { poolAbi } from '../src/abi.ts';
import { Alerts, webhook } from '../src/alerts.ts';
import { chainOf, connect } from '../src/chain.ts';
import { loadConfig, type Config } from '../src/config.ts';
import { Liquidator } from '../src/liquidator.ts';
import { Monitor } from '../src/monitor.ts';
import { PositionBook, WAD } from '../src/positions.ts';
import { XLAYER_GAS_ASSET, XLAYER_MARKETS } from '../src/xlayer.ts';

/**
 * Runs both services against the protocol on a local anvil fork of X Layer. Nothing reaches the real chain.
 * The key is the first of anvil's published development keys. It is public and must never hold anything.
 */
const ANVIL_KEY: Hex = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const PORT = 18_545;
const RPC = `http://127.0.0.1:${PORT}`;
const UPSTREAM = process.env.XLAYER_RPC_URL ?? 'https://rpc.xlayer.tech';
const SEQUENCER_FEED: Address = '0x45c2b8C204568A03Dc7A2E32B71D67Fe97F908A9';
const USDG: Address = '0x4ae46a509f6b1d9056937ba4500cb143933d2dc8';
const USDG_HOLDER: Address = '0xbb9a35f790ea6ea9763b99e885f33bcf95860d40';
const FEEDS = {
  xETH: '0x8b85b50535551F8E8cDAF78dA235b5Cf1005907b',
  WOKB: '0x4Ff345b18a2bF894F8627F41501FBf30d5C5e7BE',
} as const;
const lender: Address = '0x000000000000000000000000000000000000a001';
const alice: Address = '0x000000000000000000000000000000000000a002';
const bob: Address = '0x000000000000000000000000000000000000a003';

const tokenAbi = parseAbi([
  'function transfer(address to, uint256 amount) returns (bool)',
  'function approve(address spender, uint256 amount) returns (bool)',
  'function balanceOf(address account) view returns (uint256)',
]);
const actionsAbi = parseAbi([
  'function supply(uint256 assets, address receiver) returns (uint256)',
  'function depositCollateral(address asset, uint256 amount)',
  'function borrow(address asset, uint256 amount, address receiver)',
  'function pause()',
]);
const mockFeedAbi = parseAbi([
  'function set(int256 answer, uint256 timestamp)',
  'function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)',
]);

const here = fileURLToPath(new URL('..', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'keeper-e2e-'));
const deploymentFile = join(dir, 'deployment.json');
const received: string[] = [];
let anvil: ChildProcess;
let hook: Server;
let mockFeed: Address;
let config: Config;
let client: ReturnType<typeof testClient>;

function testClient(c: Config) {
  return createTestClient({ mode: 'anvil', chain: chainOf(c), transport: http(RPC, { timeout: 60_000 }) })
    .extend(publicActions)
    .extend(walletActions);
}

/** The gas is fixed: anvil estimates at the time of the last block, where no interest is due yet, and comes out too low. */
async function as(account: Address, address: Address, abi: any, functionName: string, args: unknown[]): Promise<void> {
  await client.impersonateAccount({ address: account });
  await client.setBalance({ address: account, value: 10n ** 20n });
  const hash = await client.writeContract({ account, address, abi, functionName, args, chain: null, gas: 8_000_000n } as any);
  assert.equal((await client.waitForTransactionReceipt({ hash })).status, 'success', functionName);
  await client.stopImpersonatingAccount({ address: account });
}

/** Replaces a feed by a settable one and changes its answer. */
async function setFeed(feed: Address, change: (answer: bigint) => bigint): Promise<void> {
  const [, answer] = await client.readContract({ address: feed, abi: mockFeedAbi, functionName: 'latestRoundData' });
  await client.setCode({ address: feed, bytecode: (await client.getCode({ address: mockFeed }))! });
  // Rounds are kept in the first slot; one is enough for the adapter's checks.
  await client.setStorageAt({ address: feed, index: 0, value: `0x${'0'.repeat(64)}` });
  const { timestamp } = await client.getBlock();
  await as(lender, feed, mockFeedAbi, 'set', [change(answer), timestamp]);
}

async function open(user: Address, symbol: 'xETH' | 'WOKB', collateral: bigint, ltv: bigint): Promise<void> {
  const market = XLAYER_MARKETS.find((m) => m.symbol === symbol)!;
  const pool = config.deployment.pool;
  await as(market.route[0]!, market.asset, tokenAbi, 'transfer', [user, collateral]);
  await as(user, market.asset, tokenAbi, 'approve', [pool, collateral]);
  await as(user, pool, actionsAbi, 'depositCollateral', [market.asset, collateral]);
  const [, answer] = await client.readContract({ address: FEEDS[symbol], abi: mockFeedAbi, functionName: 'latestRoundData' });
  await as(user, pool, actionsAbi, 'borrow', [market.asset, (((collateral * answer) / 10n ** 20n) * ltv) / 100n, user]);
}

const bot = (c: Config, bytecode?: Hex) =>
  new Liquidator(client as any, c, new PositionBook(client as any, c.deployment, c.logRange, c.stateDir, 0n), alerts(), bytecode);
const alerts = () => new Alerts(webhook(config.webhookUrl!), 3_600);
const debtOf = (user: Address, asset: Address) =>
  client.readContract({ address: config.deployment.pool, abi: poolAbi, functionName: 'debtOf', args: [user, asset] });
const variant = (over: Partial<Config>): Config => ({ ...config, stateDir: mkdtempSync(join(dir, 'state-')), ...over });

before(async () => {
  hook = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      received.push(JSON.parse(body).text);
      response.end();
    });
  }).listen(0, '127.0.0.1');
  await new Promise((resolve) => hook.once('listening', resolve));

  anvil = spawn('anvil', ['--fork-url', UPSTREAM, '--chain-id', '31337', '--port', `${PORT}`, '--silent'], { stdio: 'ignore' });
  for (let i = 0; ; ++i) {
    const ready = await fetch(RPC, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}',
    }).then((r) => r.ok, () => false);
    if (ready) break;
    assert.ok(i < 100 && anvil.exitCode === null, 'anvil did not start');
    await new Promise((resolve) => setTimeout(resolve, 300));
  }

  // Foundry may only write below keeper/deployments.
  const output = join(here, 'deployments', 'e2e-output.json');
  mkdirSync(join(here, 'deployments'), { recursive: true });
  const deployed = spawnSync(
    'forge',
    ['script', 'script/DeployFork.s.sol', '--sig', 'run(string)', '../keeper/deployments/e2e-output.json', '--rpc-url', RPC, '--private-key', ANVIL_KEY, '--broadcast', '--slow'],
    { cwd: join(here, '..', 'contracts'), encoding: 'utf8' },
  );
  assert.equal(deployed.status, 0, `${deployed.stdout}\n${deployed.stderr}`.slice(-3_000));
  const o = JSON.parse(readFileSync(output, 'utf8'));
  rmSync(output);
  // The keeper's market list and the contracts' configuration must describe the same tokens.
  assert.deepEqual(o.symbols, XLAYER_MARKETS.map((m) => m.symbol));
  assert.deepEqual(o.assets.map((a: string) => a.toLowerCase()), XLAYER_MARKETS.map((m) => m.asset));
  mockFeed = o.mockFeed;
  writeFileSync(
    deploymentFile,
    JSON.stringify({ chainId: 31337, startBlock: o.startBlock, pool: o.pool, router: o.router, revenueRouter: o.revenueRouter, executor: o.executor, gasAsset: XLAYER_GAS_ASSET, markets: XLAYER_MARKETS }),
  );
  config = loadConfig({
    KEEPER_RPC_URL: RPC,
    KEEPER_DEPLOYMENT: deploymentFile,
    STATE_DIR: join(dir, 'state'),
    ALERT_WEBHOOK_URL: `http://127.0.0.1:${(hook.address() as { port: number }).port}/`,
  });
  await connect(config);
  client = testClient(config);

  const { pool } = config.deployment;
  await as(USDG_HOLDER, USDG, tokenAbi, 'transfer', [lender, 200_000_000_000n]);
  await as(lender, USDG, tokenAbi, 'approve', [pool, 2n ** 255n]);
  await as(lender, pool, actionsAbi, 'supply', [200_000_000_000n, lender]);
  await open(alice, 'xETH', 10n * WAD, 58n);
  await open(bob, 'WOKB', 100n * WAD, 48n);
});

after(() => {
  anvil?.kill();
  hook?.close();
  rmSync(dir, { recursive: true, force: true });
});

const xETH = XLAYER_MARKETS[1]!.asset;

test('healthy positions: indexed, nothing to do, no unexpected alert', async () => {
  const c = variant({});
  const book = new PositionBook(client as any, c.deployment, c.logRange, c.stateDir, 0n);
  const positions = await book.refresh();
  assert.equal(positions.length, 2);
  assert.ok(positions.every((p) => p.health! > WAD));
  // A restart continues from the saved file.
  assert.equal(new PositionBook(client as any, c.deployment, c.logRange, c.stateDir, 0n).size, 2);
  assert.deepEqual(await bot(c).run(), []);
  const problems = await monitor(variant({})).run();
  assert.deepEqual(problems.filter((p) => p.severity === 'critical'), []);
});

let expected = 0n;

test('dry run finds the liquidation without a deployed executor and sends nothing', async () => {
  await setFeed(FEEDS.xETH, (a) => (a * 78n) / 100n);
  const artifact = join(here, '..', 'contracts', 'out', 'LiquidationExecutor.sol', 'LiquidationExecutor.json');
  const bytecode: Hex = JSON.parse(readFileSync(artifact, 'utf8')).bytecode.object;
  const debt = await debtOf(alice, xETH);
  const block = await client.getBlockNumber({ cacheTime: 0 });

  const without = await bot(variant({ deployment: { ...config.deployment, executor: undefined } }), bytecode).run();
  const withExecutor = await bot(variant({})).run();
  assert.equal(without.length, 1);
  assert.equal(without[0]!.position.account.toLowerCase(), alice);
  assert.equal(without[0]!.grossProfit, withExecutor[0]!.grossProfit);
  assert.ok(without[0]!.grossProfit > without[0]!.gasCost);
  expected = withExecutor[0]!.grossProfit;

  assert.equal(await client.getBlockNumber({ cacheTime: 0 }), block);
  assert.equal(await debtOf(alice, xETH), debt);
});

const monitorConfig = () => variant({});
let watching: Monitor;
const monitor = (c: Config) =>
  new Monitor(
    client as any,
    c,
    new PositionBook(client as any, c.deployment, c.logRange, join(c.stateDir, 'monitor'), 0n),
    alerts(),
    { maxUtilization: 0.9, unhealthySeconds: 0, liquidatorSilentSeconds: 300, minOperatorGas: 0n },
    0n,
  );

test('monitor reports the ignored position and the price gap', async () => {
  watching = monitor(monitorConfig());
  received.length = 0;
  await watching.run();
  assert.ok(received.some((m) => m.startsWith('[CRITICAL] xETH position of')), received.join('\n'));
  assert.ok(received.some((m) => m.startsWith('[CRITICAL] xETH: Chainlink and TWAP differ')));
  received.length = 0;
  await watching.run();
  assert.deepEqual(received, [], 'the same problems must not be sent twice');
});

test('a profit limit above the simulated profit keeps the bot still', async () => {
  assert.deepEqual(await bot(variant({ minProfit: 1_000_000 })).run(), []);
});

test('live mode liquidates, pays the treasury and the monitor sees it', async () => {
  const c = variant({ dryRun: false, privateKey: ANVIL_KEY });
  const treasury: Address = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
  const balance = () => client.readContract({ address: USDG, abi: tokenAbi, functionName: 'balanceOf', args: [treasury] });
  const before = await balance();
  const live = bot(c);
  await live.check();
  await live.run();
  assert.equal(await debtOf(alice, xETH), 0n);
  const profit = (await balance()) - before;
  assert.ok(profit > 0n && Number(profit) > Number(expected) * 0.99, `${profit} against ${expected}`);
  assert.deepEqual(await live.run(), []);

  received.length = 0;
  await watching.run();
  assert.ok(received.some((m) => m.includes('Resolved: xETH position')), received.join('\n'));
  assert.ok(received.some((m) => m.startsWith('[INFO] Liquidated xETH')));
});

test('a wrong key is refused at start', async () => {
  await assert.rejects(bot(variant({ dryRun: false, privateKey: `0x${'11'.repeat(32)}` })).check(), /not the operator/);
});

test('sequencer outage stops the bot and is reported', async () => {
  await setFeed(FEEDS.WOKB, (a) => a / 4n);
  const snapshot = await client.snapshot();
  await setFeed(SEQUENCER_FEED, () => 1n);
  assert.deepEqual(await bot(variant({})).run(), []);
  received.length = 0;
  await watching.run();
  assert.ok(received.some((m) => m.startsWith('[CRITICAL] Sequencer reported down')), received.join('\n'));
  await client.revert({ id: snapshot });
});

test('bad debt and a pause are reported as critical', async () => {
  await bot(variant({ dryRun: false, privateKey: ANVIL_KEY })).run();
  assert.equal(await debtOf(bob, XLAYER_GAS_ASSET), 0n);
  await as('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', config.deployment.pool, actionsAbi, 'pause', []);
  received.length = 0;
  await monitor(monitorConfig()).run();
  assert.ok(received.some((m) => /^\[CRITICAL\] BadDebtRealized WOKB: loss .* suppliers lost/.test(m)), received.join('\n'));
  assert.ok(received.some((m) => m.startsWith('[CRITICAL] Paused')));
  assert.ok(received.some((m) => m.startsWith('[WARNING] The pool is paused')));
});

for (const name of ['liquidator', 'monitor']) {
  test(`the ${name} process starts in dry run, works, hides its secrets and stops cleanly`, async () => {
    const child = spawn('node', [`src/${name}-main.ts`], {
      cwd: here,
      env: {
        PATH: process.env.PATH,
        KEEPER_RPC_URL: RPC,
        KEEPER_DEPLOYMENT: deploymentFile,
        STATE_DIR: join(dir, 'process-state'),
        POLL_SECONDS: '1',
        KEEPER_PRIVATE_KEY: ANVIL_KEY,
        ...(name === 'monitor' ? { DRY_RUN: 'false' } : {}),
      },
    });
    let output = '';
    child.stdout.on('data', (d) => (output += d));
    child.stderr.on('data', (d) => (output += d));
    const wanted = name === 'liquidator' ? '"message":"Round"' : 'The pool is paused';
    for (let i = 0; i < 100 && !output.includes(wanted); ++i) await new Promise((r) => setTimeout(r, 200));
    child.kill('SIGTERM');
    const code = await new Promise((resolve) => child.once('exit', resolve));
    assert.ok(output.includes(wanted), output);
    assert.match(output, name === 'liquidator' ? /dry-run mode/ : /Monitor started/);
    assert.ok(output.includes('stopped'), output);
    assert.equal(code, 0);
    assert.ok(!output.includes(ANVIL_KEY) && !output.includes(RPC));
  });
}
