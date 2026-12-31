// SPDX-License-Identifier: MIT
import type { Address, Log, PublicClient } from 'viem';

export interface Range {
  from: bigint;
  to: bigint;
}

/** Splits an inclusive block range into parts of at most `size` blocks. */
export function split(from: bigint, to: bigint, size: bigint): Range[] {
  const ranges: Range[] = [];
  for (let start = from; start <= to; start += size) {
    const end = start + size - 1n;
    ranges.push({ from: start, to: end < to ? end : to });
  }
  return ranges;
}

/** Blocks left out at the head, because another RPC node may not have them yet and would answer with an empty list. */
const HEAD_MARGIN = 3n;
/** Blocks read again each time, for the same reason and for short reorganisations. */
const OVERLAP = 50n;
const PARALLEL = 5;

/**
 * Reads all logs of some contracts in order. `onLogs` gets each part together with the block it reaches, so progress can be
 * saved during a long first scan. Overlapping parts repeat logs: the receiver must tolerate that.
 * Returns the last block read.
 */
export async function scan(
  client: PublicClient,
  options: { addresses: Address[]; cursor: bigint; startBlock: bigint; size: bigint; margin?: bigint },
  onLogs: (logs: Log[], reached: bigint) => void | Promise<void>,
): Promise<bigint> {
  const { addresses, cursor, startBlock, size } = options;
  const head = (await client.getBlockNumber({ cacheTime: 0 })) - (options.margin ?? HEAD_MARGIN);
  const resume = cursor - OVERLAP;
  const ranges = split(resume > startBlock ? resume : startBlock, head, size);
  for (let i = 0; i < ranges.length; i += PARALLEL) {
    const batch = ranges.slice(i, i + PARALLEL);
    const parts = await Promise.all(
      batch.map((r) => client.getLogs({ address: addresses, fromBlock: r.from, toBlock: r.to })),
    );
    await onLogs(parts.flat(), batch.at(-1)!.to);
  }
  return head > cursor ? head : cursor;
}
