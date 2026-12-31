// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ALL_MARKETS, USDG } from '../src/lib/config.ts';
import { WAD, borrowRoom, healthOf, parseAmount, rateAt, riskOf, valueOf, withdrawable } from '../src/lib/math.ts';

test('markets match the deployment library', () => {
  const source = readFileSync(new URL('../../contracts/script/XLayer.sol', import.meta.url), 'utf8');
  assert.ok(source.includes(USDG.address));
  const found = [...source.matchAll(/= Market\(([^;]+)\);/g)].map((x) => x[1]!.split(',').map((v) => v.trim().replaceAll('_', '')));
  assert.equal(found.length, ALL_MARKETS.length);
  const units = (v: string) => BigInt(v.split('e')[0]!) * 10n ** BigInt(v.split('e')[1]!);
  found.forEach((f, i) => {
    const m = ALL_MARKETS[i]!;
    assert.deepEqual(
      [m.symbol, m.asset, m.decimals, m.feed, m.equity, m.ltvBps, m.thresholdBps, m.bonusBps, m.debtCeiling, m.collateralCap],
      [f[0]!.replaceAll('"', ''), f[1], Number(f[2]), f[3], f[5] === 'true', Number(f[7]), Number(f[8]), Number(f[9]), units(f[10]!), units(f[11]!)],
    );
  });
});

test('amounts are parsed exactly or refused', () => {
  assert.equal(parseAmount('1.5', 6), 1_500_000n);
  assert.equal(parseAmount('.5', 6), 500_000n);
  assert.equal(parseAmount('123456789.123456', 6), 123_456_789_123_456n);
  for (const bad of ['', '.', '-1', '1e5', '0x1', '1,5', '1.1234567', 'abc']) assert.equal(parseAmount(bad, 6), undefined, bad);
});

test('position math', () => {
  const value = valueOf(2n * WAD, 18, 1_500n * WAD);
  assert.equal(value, 3_000_000_000n);
  assert.equal(healthOf(value, 7_000, 1_050_000_000n), 2n * WAD);
  assert.equal(healthOf(value, 7_000, 0n), undefined);
  assert.equal(borrowRoom(value, 6_000, 1_000_000_000n), 800_000_000n);
  assert.equal(borrowRoom(value, 6_000, 2_000_000_000n), 0n);
  assert.equal(withdrawable(2n * WAD, 18, 0n, 6_000, 1n), 0n);
  assert.equal(withdrawable(5n, 18, 0n, 6_000, 0n), 5n);
  const out = withdrawable(2n * WAD, 18, 1_500n * WAD, 6_000, 900_000_000n);
  // What stays behind still covers the debt at the LTV limit, and little more than needed is kept.
  assert.ok((valueOf(2n * WAD - out, 18, 1_500n * WAD) * 6_000n) / 10_000n >= 900_000_000n);
  assert.ok(out > (99n * WAD) / 100n);
  assert.deepEqual([undefined, 2n * WAD, WAD, 0n].map((h) => riskOf(h)), [0, 0.5, 1, 1]);
  assert.deepEqual([0, 0.8, 1].map((u) => Math.round(rateAt(u) * 100)), [2, 12, 92]);
});
