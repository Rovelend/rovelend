// SPDX-License-Identifier: MIT
import { formatUnits, parseUnits } from 'viem';

export const WAD = 10n ** 18n;
const BPS = 10_000n;

/** Exact decimal input to token units, or undefined for anything that is not a plain positive number. */
export function parseAmount(text: string, decimals: number): bigint | undefined {
  const value = text.trim();
  if (!/^\d+(\.\d*)?$|^\.\d+$/.test(value)) return undefined;
  if ((value.split('.')[1]?.length ?? 0) > decimals) return undefined;
  return parseUnits(value, decimals);
}

/** Collateral units to stablecoin units (6 decimals). Prices are scaled to 1e18. */
export const valueOf = (amount: bigint, decimals: number, price: bigint) => (amount * price) / 10n ** BigInt(decimals) / 10n ** 12n;

export function healthOf(value: bigint, thresholdBps: number, debt: bigint): bigint | undefined {
  return debt === 0n ? undefined : (value * BigInt(thresholdBps) * WAD) / BPS / debt;
}

export function borrowRoom(value: bigint, ltvBps: number, debt: bigint): bigint {
  const limit = (value * BigInt(ltvBps)) / BPS;
  return limit > debt ? limit - debt : 0n;
}

/** Most collateral that can leave while the debt stays within the LTV. A small margin covers interest and price moves. */
export function withdrawable(collateral: bigint, decimals: number, price: bigint, ltvBps: number, debt: bigint): bigint {
  if (debt === 0n) return collateral;
  if (price === 0n) return 0n;
  const neededValue = (debt * BPS * 1_001n) / BigInt(ltvBps) / 1_000n + 1n;
  const needed = (neededValue * 10n ** 12n * 10n ** BigInt(decimals)) / price + 1n;
  return collateral > needed ? collateral - needed : 0n;
}

/** Yearly rate (1e18) to compounded yield. The pool compounds on every use, so this is close, not exact. */
export const apy = (rate: bigint) => Math.expm1(Number(rate) / 1e18);

export const percent = (ratio: number | undefined, digits = 2) => (ratio === undefined ? '—' : `${(ratio * 100).toFixed(digits)}%`);
export const bps = (value: number) => `${value / 100}%`;

export function amount(value: bigint | undefined, decimals: number, digits = 2): string {
  if (value === undefined) return '—';
  const number = Number(formatUnits(value, decimals));
  if (number > 0 && number < 10 ** -digits) return `<${(10 ** -digits).toFixed(digits)}`;
  return number.toLocaleString('en-US', { minimumFractionDigits: Math.min(2, digits), maximumFractionDigits: digits });
}

export const usd = (value: bigint | undefined) => (value === undefined ? '—' : `$${amount(value, 6)}`.replace('$<', '<$'));

export function health(value: bigint | undefined): string {
  if (value === undefined) return '—';
  const number = Number(value) / 1e18;
  return number > 100 ? '>100' : (Math.floor(number * 100) / 100).toFixed(2);
}

/** Where the loan sits on the way to liquidation: 0 without debt, 1 at liquidation. */
export const riskOf = (value: bigint | undefined) => (value === undefined ? 0 : Math.min(1, 1e18 / Math.max(1, Number(value))));

/** The pool's rate model in contracts/script/ProtocolDeployment.sol: yearly borrow rate at a utilization of 0 to 1. */
export const rateAt = (u: number) => 0.02 + (0.1 * Math.min(u, 0.8)) / 0.8 + (0.8 * Math.max(0, u - 0.8)) / 0.2;
