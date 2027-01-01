// SPDX-License-Identifier: MIT
import type { Alert } from './alerts.ts';

/** What the monitor knows after one round. Times are unix seconds, prices and ratios are scaled to 1e18. */
export interface Snapshot {
  now: number;
  blockTime: number;
  sequencer?: { up: boolean; since: number };
  /** Price of the debt asset itself. */
  debtAsset: { price?: bigint; updatedAt?: number; maxStaleness: number };
  paused: boolean;
  utilization: bigint;
  safetyReserve: bigint;
  totalDebt: bigint;
  markets: MarketSnapshot[];
  /** Positions with a health factor below one, with the time each was first seen like that. */
  unhealthy: { account: string; symbol: string; debt: bigint; since: number }[];
  /** Time of the liquidator's last finished round, if its state directory is shared. */
  liquidatorAt?: number;
  /** Gas money of the executor's operator, in wei. Missing while no operator is named. */
  operatorGas?: bigint;
}

export interface MarketSnapshot {
  symbol: string;
  primary?: { price: bigint; updatedAt: number };
  secondary?: { price: bigint; updatedAt: number };
  borrowMaxStaleness: number;
  liquidationMaxStaleness: number;
  maxDeviationBps: number;
  equityHours: boolean;
  enabled: boolean;
  debt: bigint;
  debtCeiling: bigint;
  reserves?: { backing: bigint; supply: bigint };
}

export interface Thresholds {
  maxUtilization: number;
  unhealthySeconds: number;
  liquidatorSilentSeconds: number;
  /** In wei. */
  minOperatorGas: bigint;
}

const WAD = 10n ** 18n;
const SEQUENCER_GRACE_SECONDS = 3_600;
const BLOCK_LAG_SECONDS = 120;

/** Saturday 00:00 to Monday 01:00 UTC, the same window as OracleRouter.isEquityWeekend. */
export function isEquityWeekend(time: number): boolean {
  const day = (Math.floor(time / 86_400) + 4) % 7;
  return day === 6 || day === 0 || (day === 1 && time % 86_400 < 3_600);
}

/** Difference of two prices in basis points of the lower one, as the router measures it. */
export function deviationBps(a: bigint, b: bigint): number {
  const [low, high] = a < b ? [a, b] : [b, a];
  return low === 0n ? Infinity : Number(((high - low) * 10_000n) / low);
}

const percent = (wad: bigint) => `${(Number((wad * 10_000n) / WAD) / 100).toFixed(1)} %`;
const hours = (seconds: number) => `${(seconds / 3_600).toFixed(1)} h`;
const usd = (amount: bigint) => `${(Number(amount) / 1e6).toLocaleString('en-US', { maximumFractionDigits: 2 })} USDG`;

/** All problems in a snapshot. Pure, so that every rule can be tested without a chain. */
export function check(s: Snapshot, t: Thresholds): Alert[] {
  const alerts: Alert[] = [];
  const add = (severity: Alert['severity'], key: string, message: string) => alerts.push({ key, severity, message });

  if (s.now - s.blockTime > BLOCK_LAG_SECONDS) {
    add('critical', 'chain-lag', 'No new block for more than two minutes: the RPC or the chain is stuck');
  }
  if (!s.sequencer) add('critical', 'sequencer-unreadable', 'The sequencer uptime feed cannot be read');
  else if (!s.sequencer.up) add('critical', 'sequencer', 'Sequencer reported down: borrowing and liquidations are stopped');
  else if (s.blockTime - s.sequencer.since <= SEQUENCER_GRACE_SECONDS) {
    add('warning', 'sequencer', 'Sequencer just came back: borrowing and liquidations wait for one hour');
  }

  const { price, updatedAt, maxStaleness } = s.debtAsset;
  if (price === undefined || updatedAt === undefined || s.blockTime - updatedAt > maxStaleness) {
    add('critical', 'usdg-price', 'No fresh USDG price: borrowing and liquidations are stopped in every market');
  } else if (deviationBps(price, WAD) >= 100) {
    add('critical', 'usdg-peg', `USDG is off its peg: ${(Number(price) / 1e18).toFixed(4)} USD`);
  }

  if (s.paused) add('warning', 'paused', 'The pool is paused');
  if (Number(s.utilization) / 1e18 >= t.maxUtilization) {
    add('warning', 'utilization', `Utilization is ${percent(s.utilization)}: suppliers may not be able to withdraw`);
  }
  for (const m of s.markets) checkMarket(m, s.blockTime, add);

  for (const p of s.unhealthy) {
    if (s.blockTime - p.since >= t.unhealthySeconds) {
      add('critical', `unhealthy:${p.account}:${p.symbol}`, `${p.symbol} position of ${p.account} (${usd(p.debt)}) can be liquidated and nobody has done it`);
    }
  }
  if (s.liquidatorAt !== undefined && s.now - s.liquidatorAt > t.liquidatorSilentSeconds) {
    add('critical', 'liquidator-silent', 'The liquidation bot has not finished a round recently');
  }
  if (s.operatorGas !== undefined && s.operatorGas < t.minOperatorGas) {
    add('critical', 'operator-gas', `The liquidation bot is running out of gas money: ${(Number(s.operatorGas) / 1e18).toFixed(5)} OKB left`);
  }
  return alerts;
}

function checkMarket(
  m: MarketSnapshot,
  time: number,
  add: (severity: Alert['severity'], key: string, message: string) => void,
): void {
  const closed = m.equityHours && isEquityWeekend(time);
  if (!m.primary) add('critical', `feed:${m.symbol}`, `${m.symbol}: the Chainlink price cannot be read`);
  else {
    const age = time - m.primary.updatedAt;
    if (age > m.liquidationMaxStaleness) {
      // Expected at weekends, but still worth knowing: nothing can be liquidated until the market opens.
      if (closed) add('info', `feed:${m.symbol}`, `${m.symbol}: market closed, liquidations stopped until it opens`);
      else add('critical', `feed:${m.symbol}`, `${m.symbol}: price is ${hours(age)} old, liquidations are stopped`);
    } else if (age > m.borrowMaxStaleness && !closed) {
      add('warning', `feed:${m.symbol}`, `${m.symbol}: price is ${hours(age)} old, borrowing is stopped (holiday or feed problem)`);
    }
  }

  if (!m.secondary) add('warning', `twap:${m.symbol}`, `${m.symbol}: the TWAP cannot be read, borrowing is stopped`);
  else if (m.primary && !closed) {
    const bps = deviationBps(m.primary.price, m.secondary.price);
    const text = `${m.symbol}: Chainlink and TWAP differ by ${(bps / 100).toFixed(2)} % (limit ${m.maxDeviationBps / 100} %)`;
    if (bps > m.maxDeviationBps) add('critical', `deviation:${m.symbol}`, `${text}, borrowing is stopped`);
    else if (bps * 10 >= m.maxDeviationBps * 7) add('warning', `deviation:${m.symbol}`, text);
  }

  if (m.enabled && m.debt * 10n >= m.debtCeiling * 9n) {
    add('info', `ceiling:${m.symbol}`, `${m.symbol}: debt has reached 90 % of its ceiling`);
  }
  // A tenth of a percent is allowed for the time between two updates of the reserve feed.
  if (m.reserves && m.reserves.backing * 1_000n < m.reserves.supply * 999n) {
    add('critical', `reserves:${m.symbol}`, `${m.symbol}: reported reserves are below the token supply`);
  }
}
