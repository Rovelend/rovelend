// SPDX-License-Identifier: MIT
import type { Hex } from 'viem';
import type { Key } from './i18n';

/** A finished transaction. Kept in this browser only: X Layer's public RPC cannot search a wallet's history. */
export interface Activity {
  hash: Hex;
  label: Key;
  /** For example "5.00 USDG". */
  text?: string;
  time: number;
}

const LIMIT = 30;
const place = (address: string) => `rove-activity-${address.toLowerCase()}`;

export function readActivity(address: string): Activity[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(place(address)) ?? '[]');
    return Array.isArray(list) ? list.filter((x) => /^0x[0-9a-f]{64}$/.test(x?.hash) && typeof x.time === 'number' && typeof x.label === 'string') : [];
  } catch {
    return [];
  }
}

export function addActivity(address: string, entry: Activity): void {
  try {
    localStorage.setItem(place(address), JSON.stringify([entry, ...readActivity(address)].slice(0, LIMIT)));
  } catch {
    // Storage may be full or blocked. The list is a convenience.
  }
}
