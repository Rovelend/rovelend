// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { encodeAbiParameters, encodeEventTopics, type Log } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { adminAbi } from '../src/abi.ts';
import { Alerts, webhook, type Alert } from '../src/alerts.ts';
import { check, deviationBps, isEquityWeekend, type MarketSnapshot, type Snapshot } from '../src/checks.ts';
import { ConfigError, loadConfig, parseDeployment } from '../src/config.ts';
import { repayCandidates } from '../src/liquidator.ts';
import { hide, reason, redact } from '../src/log.ts';
import { describeEvents } from '../src/monitor.ts';
import { split } from '../src/scanner.ts';
import { createWallet } from '../src/wallet.ts';
import { XLAYER_GAS_ASSET, XLAYER_MARKETS } from '../src/xlayer.ts';

const WAD = 10n ** 18n;
const WEDNESDAY = 1_798_632_000; // 30 December 2026, 12:00 UTC
const SATURDAY = 1_798_848_000; // 2 January 2027, 00:00 UTC
const thresholds = { maxUtilization: 0.9, unhealthySeconds: 300, liquidatorSilentSeconds: 300, minOperatorGas: 100n };

const market = (over: Partial<MarketSnapshot> = {}, now = WEDNESDAY): MarketSnapshot => ({
  symbol: 'wSPYx',
  primary: { price: 700n * WAD, updatedAt: now - 60 },
  secondary: { price: 701n * WAD, updatedAt: now },
  borrowMaxStaleness: 21_600,
  liquidationMaxStaleness: 90_000,
  maxDeviationBps: 300,
  equityHours: true,
  enabled: true,
  debt: 0n,
  debtCeiling: 100n,
  ...over,
});
const snapshot = (over: Partial<Snapshot> = {}, now = WEDNESDAY): Snapshot => ({
  now,
  blockTime: now,
  sequencer: { up: true, since: now - 86_400 },
  debtAsset: { price: WAD, updatedAt: now - 60, maxStaleness: 90_000 },
  paused: false,
  utilization: WAD / 2n,
  safetyReserve: 0n,
  totalDebt: 0n,
  markets: [market({}, now)],
  unhealthy: [],
  ...over,
});
const found = (s: Snapshot) => check(s, thresholds).map((a) => `${a.severity} ${a.key}`);

test('a healthy protocol raises nothing', () => assert.deepEqual(found(snapshot()), []));

test('chain, sequencer, USDG and pool problems', () => {
  const t = WEDNESDAY;
  assert.deepEqual(found(snapshot({ now: t + 121 })), ['critical chain-lag']);
  assert.deepEqual(found(snapshot({ sequencer: undefined })), ['critical sequencer-unreadable']);
  assert.deepEqual(found(snapshot({ sequencer: { up: false, since: t - 9_999 } })), ['critical sequencer']);
  assert.deepEqual(found(snapshot({ sequencer: { up: true, since: t - 3_600 } })), ['warning sequencer']);
  assert.deepEqual(found(snapshot({ sequencer: { up: true, since: t - 3_601 } })), []);
  assert.deepEqual(found(snapshot({ debtAsset: { maxStaleness: 90_000 } })), ['critical usdg-price']);
  const usdg = (price: bigint, age: number) => ({ debtAsset: { price, updatedAt: t - age, maxStaleness: 90_000 } });
  assert.deepEqual(found(snapshot(usdg(WAD, 90_001))), ['critical usdg-price']);
  assert.deepEqual(found(snapshot(usdg((WAD * 98n) / 100n, 1))), ['critical usdg-peg']);
  assert.deepEqual(found(snapshot({ paused: true, utilization: (WAD * 9n) / 10n })), ['warning paused', 'warning utilization']);
});

test('feed age: borrowing limit, liquidation limit, weekend', () => {
  const aged = (age: number, now: number) =>
    found(snapshot({ markets: [market({ primary: { price: 700n * WAD, updatedAt: now - age } }, now)] }, now));
  assert.deepEqual(aged(21_600, WEDNESDAY), []);
  assert.deepEqual(aged(21_601, WEDNESDAY), ['warning feed:wSPYx']);
  assert.deepEqual(aged(90_001, WEDNESDAY), ['critical feed:wSPYx']);
  assert.deepEqual(aged(50_000, SATURDAY + 40_000), []);
  assert.deepEqual(aged(90_001, SATURDAY + 90_000), ['info feed:wSPYx']);
  assert.deepEqual(found(snapshot({ markets: [market({ primary: undefined })] })), ['critical feed:wSPYx']);
});

test('deviation, TWAP, ceiling and reserves', () => {
  const twap = (price: bigint) => found(snapshot({ markets: [market({ secondary: { price, updatedAt: WEDNESDAY } })] }));
  assert.deepEqual(twap(714n * WAD), []);
  assert.deepEqual(twap(715n * WAD), ['warning deviation:wSPYx']);
  assert.deepEqual(twap(722n * WAD), ['critical deviation:wSPYx']);
  assert.deepEqual(found(snapshot({ markets: [market({ secondary: undefined })] })), ['warning twap:wSPYx']);
  assert.deepEqual(found(snapshot({ markets: [market({ debt: 90n })] })), ['info ceiling:wSPYx']);
  const reserves = (backing: bigint) => found(snapshot({ markets: [market({ reserves: { backing, supply: 100_000n } })] }));
  assert.deepEqual(reserves(99_900n), []);
  assert.deepEqual(reserves(99_899n), ['critical reserves:wSPYx']);
  assert.equal(deviationBps(0n, 1n), Infinity);
});

test('ignored liquidations and a silent bot', () => {
  const p = { account: '0xabc', symbol: 'xETH', debt: 1n };
  assert.deepEqual(found(snapshot({ unhealthy: [{ ...p, since: WEDNESDAY - 299 }] })), []);
  assert.deepEqual(found(snapshot({ unhealthy: [{ ...p, since: WEDNESDAY - 300 }] })), ['critical unhealthy:0xabc:xETH']);
  assert.deepEqual(found(snapshot({ liquidatorAt: WEDNESDAY - 301 })), ['critical liquidator-silent']);
});

test('gas money of the operator', () => {
  assert.deepEqual(found(snapshot({ operatorGas: 100n })), []);
  assert.deepEqual(found(snapshot({ operatorGas: 99n })), ['critical operator-gas']);
});

test('changes of the administrator key and of the operator are reported', () => {
  const hash = `0x${'11'.repeat(32)}` as const;
  const event = (topics: unknown, data: `0x${string}`, logIndex: number) => ({ address: `0x${'22'.repeat(20)}`, topics, data, logIndex, transactionHash: hash }) as Log;
  const recovery = encodeEventTopics({ abi: adminAbi, eventName: 'RecoveryRequested', args: { newKeyHash: hash } });
  const operator = encodeEventTopics({ abi: adminAbi, eventName: 'OperatorSet', args: { previousOperator: `0x${'00'.repeat(20)}`, newOperator: `0x${'33'.repeat(20)}` } });
  const alerts = describeEvents([event(recovery, encodeAbiParameters([{ type: 'uint256' }], [5n]), 0), event(operator, '0x', 1)], new Map());
  assert.deepEqual(alerts.map((a) => [a.severity, a.message.split(':')[0]]), [['critical', 'RecoveryRequested'], ['critical', 'OperatorSet']]);
});

test('webhook bodies for Slack, Discord and Telegram', async (t) => {
  const seen: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    seen.push([String(url), JSON.parse(String(init.body))]);
    return new Response('ok');
  });
  await webhook('https://hooks.example/a?b=1')('hi');
  await webhook('https://api.telegram.org/botT/sendMessage?chat_id=-5')('hi');
  assert.deepEqual(seen, [
    ['https://hooks.example/a?b=1', { text: 'hi', content: 'hi' }],
    ['https://api.telegram.org/botT/sendMessage', { chat_id: '-5', text: 'hi' }],
  ]);
});

test('the bot wallet goes into a private file and is never replaced', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'keeper-')), '.env');
  writeFileSync(file, 'DRY_RUN=true\nKEEPER_PRIVATE_KEY=\nPOLL_SECONDS=10\n');
  const address = createWallet(file);
  const text = readFileSync(file, 'utf8');
  const key = /^KEEPER_PRIVATE_KEY=(0x[0-9a-f]{64})$/m.exec(text)![1] as `0x${string}`;
  assert.equal(privateKeyToAccount(key).address, address);
  assert.ok(text.startsWith('DRY_RUN=true\n') && text.endsWith('\nPOLL_SECONDS=10\n'));
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.throws(() => createWallet(file), /already/);
  assert.equal(readFileSync(file, 'utf8'), text);
});

test('weekend window matches the contract', () => {
  const expected: [number, boolean][] = [[-1, false], [0, true], [86_400, true], [176_399, true], [176_400, false]];
  for (const [offset, closed] of expected) assert.equal(isEquityWeekend(SATURDAY + offset), closed, `${offset}`);
});

test('alerts are sent once, repeated, upgraded, retried and resolved', async () => {
  let now = 0;
  let broken = false;
  const sent: string[] = [];
  const alerts = new Alerts(
    async (text) => {
      if (broken) throw new Error('down');
      sent.push(text);
    },
    100,
    () => now,
  );
  const warning: Alert = { key: 'a', severity: 'warning', message: 'm' };
  await alerts.update([warning]);
  await alerts.update([warning]);
  assert.deepEqual(sent.splice(0), ['[WARNING] m']);
  now = 100_000;
  await alerts.update([warning]);
  assert.deepEqual(sent.splice(0), ['[WARNING] m']);
  await alerts.update([{ ...warning, severity: 'critical' }]);
  assert.deepEqual(sent.splice(0), ['[CRITICAL] m']);
  broken = true;
  await alerts.update([{ ...warning, key: 'b' }]);
  broken = false;
  await alerts.update([{ ...warning, key: 'b' }]);
  assert.deepEqual(sent.splice(0).sort(), ['[INFO] Resolved: m', '[WARNING] m']);
  await alerts.update([]);
  assert.deepEqual(sent.splice(0), ['[INFO] Resolved: m']);
});

test('block ranges are complete and within the limit', () => {
  assert.deepEqual(split(5n, 4n, 100n), []);
  assert.deepEqual(split(1n, 250n, 100n), [{ from: 1n, to: 100n }, { from: 101n, to: 200n }, { from: 201n, to: 250n }]);
  assert.deepEqual(split(7n, 7n, 100n), [{ from: 7n, to: 7n }]);
});

test('repayment candidates', () => {
  assert.deepEqual(repayCandidates(1_000n, 5_000n, 800), [1_001n, 500n, 250n, 100n]);
  assert.deepEqual(repayCandidates(1_000n, 540n, 800), [1_001n, 501n, 500n, 250n, 100n]);
  assert.deepEqual(repayCandidates(1n, undefined, 800), [2n]);
});

test('sending needs explicit settings', () => {
  const deployment = (over: object) => {
    const file = join(mkdtempSync(join(tmpdir(), 'keeper-')), 'd.json');
    const a = '0x0000000000000000000000000000000000000001';
    writeFileSync(file, JSON.stringify({ chainId: 1952, startBlock: 1, pool: a, router: a, executor: a, gasAsset: XLAYER_GAS_ASSET, markets: XLAYER_MARKETS, ...over }));
    return file;
  };
  const key = `0x${'ab'.repeat(32)}`;
  const env = (over: Record<string, string>, d = {}) => ({ KEEPER_RPC_URL: 'http://x', KEEPER_DEPLOYMENT: deployment(d), ...over });
  for (const value of [{}, { DRY_RUN: 'true' }, { DRY_RUN: 'no' }, { DRY_RUN: 'False' }, { DRY_RUN: '' }]) {
    const config = loadConfig(env({ ...(value as Record<string, string>), KEEPER_PRIVATE_KEY: key }));
    assert.equal(config.dryRun, true);
    assert.equal(config.privateKey, undefined);
  }
  const live = { DRY_RUN: 'false', KEEPER_PRIVATE_KEY: key };
  assert.equal(loadConfig(env(live)).dryRun, false);
  assert.throws(() => loadConfig(env({ DRY_RUN: 'false' })), ConfigError);
  assert.throws(() => loadConfig(env({ ...live, KEEPER_PRIVATE_KEY: '0xsecret' })), (e: Error) => !e.message.includes('0xsecret'));
  assert.throws(() => loadConfig(env(live, { executor: undefined })), ConfigError);
  assert.throws(() => loadConfig(env(live, { chainId: 196 })), /ALLOW_MAINNET/);
  assert.equal(loadConfig(env({ ...live, ALLOW_MAINNET: 'true' }, { chainId: 196 })).dryRun, false);
  assert.throws(() => loadConfig(env({ POLL_SECONDS: 'abc' })), ConfigError);
  assert.throws(() => loadConfig({}), ConfigError);
});

test('deployment files are validated', () => {
  const a = '0x0000000000000000000000000000000000000001';
  const good = { chainId: 196, startBlock: 1, pool: a, router: a, gasAsset: XLAYER_GAS_ASSET, markets: XLAYER_MARKETS };
  assert.equal(parseDeployment(good).markets.length, 7);
  const first = XLAYER_MARKETS[0]!;
  for (const bad of [
    { ...good, pool: 'x' },
    { ...good, markets: [] },
    { ...good, gasAsset: a },
    { ...good, markets: [{ ...first, route: [] }] },
    { ...good, markets: [{ ...first, route: [first.flashPool] }] },
  ]) assert.throws(() => parseDeployment(bad), ConfigError);
});

test('secrets never reach the output', () => {
  hide('https://rpc.example/key123');
  assert.equal(redact('failed: https://rpc.example/key123 timeout'), 'failed: [hidden] timeout');
  assert.ok(!reason(new Error('POST https://rpc.example/key123 failed')).includes('key123'));
});

test('market addresses are the ones in the deployment library', () => {
  const library = readFileSync(new URL('../../contracts/script/XLayer.sol', import.meta.url), 'utf8').toLowerCase();
  for (const m of XLAYER_MARKETS) {
    for (const a of [m.asset, m.flashPool, ...m.route]) assert.ok(library.includes(a.toLowerCase()), `${m.symbol} ${a}`);
  }
});
