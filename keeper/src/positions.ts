// SPDX-License-Identifier: MIT
import { join } from 'node:path';
import { decodeFunctionResult, encodeFunctionData, parseAbi, parseEventLogs, type Address, type PublicClient } from 'viem';
import { poolAbi } from './abi.ts';
import { MULTICALL3 } from './chain.ts';
import type { Deployment } from './config.ts';
import { scan } from './scanner.ts';
import { JsonFile } from './state.ts';

export const WAD = 10n ** 18n;

export interface Position {
  account: Address;
  asset: Address;
  debt: bigint;
  /** Undefined when the router has no price, for example while the sequencer is down. */
  health?: bigint;
  collateralValue?: bigint;
}

interface Saved {
  pool: Address;
  cursor: string;
  /** "account:asset" to the block of its last borrow. */
  borrowers: Record<string, string>;
}

const multicallAbi = parseAbi([
  'struct Call3 { address target; bool allowFailure; bytes callData; }',
  'struct Result { bool success; bytes returnData; }',
  'function aggregate3(Call3[] calls) payable returns (Result[])',
]);

/** A closed position is forgotten only this long after its last borrow, so that a lagging RPC node cannot hide it. */
const FORGET_AFTER_BLOCKS = 1_000n;
const POSITIONS_PER_CALL = 100;

/** Everybody who has borrowed, found from events, with their state read from the pool. */
export class PositionBook {
  readonly #client: PublicClient;
  readonly #deployment: Deployment;
  readonly #logRange: bigint;
  readonly #margin: bigint | undefined;
  readonly #file: JsonFile<Saved>;
  readonly #borrowers = new Map<string, bigint>();
  #cursor: bigint;

  constructor(client: PublicClient, deployment: Deployment, logRange: bigint, stateDir: string, margin?: bigint) {
    this.#client = client;
    this.#deployment = deployment;
    this.#logRange = logRange;
    this.#margin = margin;
    this.#file = new JsonFile(join(stateDir, `positions-${deployment.chainId}.json`));
    this.#cursor = deployment.startBlock;
    const saved = this.#file.read();
    // A file from another deployment is ignored.
    if (saved?.pool === deployment.pool) {
      this.#cursor = BigInt(saved.cursor);
      for (const [key, block] of Object.entries(saved.borrowers)) this.#borrowers.set(key, BigInt(block));
    }
  }

  get size(): number {
    return this.#borrowers.size;
  }

  async refresh(): Promise<Position[]> {
    this.#cursor = await scan(
      this.#client,
      {
        addresses: [this.#deployment.pool],
        cursor: this.#cursor,
        startBlock: this.#deployment.startBlock,
        size: this.#logRange,
        margin: this.#margin,
      },
      (logs, reached) => {
        for (const { args, blockNumber } of parseEventLogs({ abi: poolAbi, logs, eventName: 'Borrowed' })) {
          this.#borrowers.set(`${args.account}:${args.asset}`, blockNumber);
        }
        if (reached > this.#cursor) this.#cursor = reached;
        this.#save();
      },
    );
    const open: Position[] = [];
    const keys = [...this.#borrowers.keys()];
    for (let i = 0; i < keys.length; i += POSITIONS_PER_CALL) {
      open.push(...(await this.#read(keys.slice(i, i + POSITIONS_PER_CALL))));
    }
    this.#save();
    return open;
  }

  /** Accrues interest inside the simulated call first: the pool's views use the last stored index. */
  async #read(keys: string[]): Promise<Position[]> {
    const { pool } = this.#deployment;
    const pairs = keys.map((key) => key.split(':') as [Address, Address]);
    const views = ['debtOf', 'healthFactor', 'collateralValue'] as const;
    const calls = [
      { target: pool, allowFailure: false, callData: encodeFunctionData({ abi: poolAbi, functionName: 'accrueInterest' }) },
      ...pairs.flatMap((args) =>
        views.map((functionName) => ({
          target: pool,
          allowFailure: functionName !== 'debtOf',
          callData: encodeFunctionData({ abi: poolAbi, functionName, args }),
        })),
      ),
    ];
    const { result } = await this.#client.simulateContract({
      address: MULTICALL3,
      abi: multicallAbi,
      functionName: 'aggregate3',
      args: [calls],
    });
    const value = (index: number, functionName: (typeof views)[number]) => {
      const r = result[index]!;
      return r.success ? decodeFunctionResult({ abi: poolAbi, functionName, data: r.returnData }) : undefined;
    };
    const open: Position[] = [];
    pairs.forEach(([account, asset], i) => {
      const debt = value(1 + i * 3, 'debtOf')!;
      if (debt === 0n) {
        const key = keys[i]!;
        if (this.#cursor - this.#borrowers.get(key)! > FORGET_AFTER_BLOCKS) this.#borrowers.delete(key);
        return;
      }
      open.push({
        account,
        asset,
        debt,
        health: value(2 + i * 3, 'healthFactor'),
        collateralValue: value(3 + i * 3, 'collateralValue'),
      });
    });
    return open;
  }

  #save(): void {
    this.#file.write({
      pool: this.#deployment.pool,
      cursor: this.#cursor.toString(),
      borrowers: Object.fromEntries([...this.#borrowers].map(([k, v]) => [k, v.toString()])),
    });
  }
}
