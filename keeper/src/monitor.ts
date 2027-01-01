// SPDX-License-Identifier: MIT
import { join } from 'node:path';
import { formatUnits, parseEventLogs, zeroAddress, type Address, type Log, type PublicClient } from 'viem';
import { adapterAbi, adminAbi, erc20Abi, executorAbi, feedAbi, governanceAbi, poolAbi, routerAbi } from './abi.ts';
import type { Alert, Alerts, Severity } from './alerts.ts';
import { check, type MarketSnapshot, type Snapshot, type Thresholds } from './checks.ts';
import type { Config, Market } from './config.ts';
import { WAD, type PositionBook } from './positions.ts';
import { scan } from './scanner.ts';
import { JsonFile } from './state.ts';

/** Events that are always reported. Everything not listed here is ignored. */
const EVENTS: Record<string, Severity> = {
  BadDebtRealized: 'critical',
  Liquidated: 'info',
  Paused: 'critical',
  Unpaused: 'warning',
  MarketConfigured: 'warning',
  MarketEnabledSet: 'warning',
  CapsLowered: 'warning',
  SupplyCapSet: 'warning',
  OracleSet: 'critical',
  RateModelSet: 'warning',
  ReserveFactorSet: 'warning',
  GuardianSet: 'critical',
  OracleConfigured: 'warning',
  DebtAssetOracleConfigured: 'critical',
  OwnershipTransferStarted: 'critical',
  OwnershipTransferred: 'critical',
  TargetSet: 'critical',
  CallScheduled: 'critical',
  CallExecuted: 'warning',
  Cancelled: 'warning',
  MinDelayChange: 'critical',
  KeyRegistered: 'critical',
  KeyReplaced: 'critical',
  RecoveryRequested: 'critical',
  RecoveryCancelled: 'warning',
  Executed: 'critical',
  OperatorSet: 'critical',
};

const allEvents = [...poolAbi, ...routerAbi, ...governanceAbi, ...adminAbi].filter((item) => item.type === 'event');
const REMEMBERED_EVENTS = 2_000;

/** Turns logs into messages. */
export function describeEvents(logs: Log[], symbols: Map<string, string>): Alert[] {
  return parseEventLogs({ abi: allEvents, logs }).flatMap((event) => {
    const severity = EVENTS[event.eventName];
    if (!severity) return [];
    const args = event.args as unknown as Record<string, unknown>;
    const name = symbols.get(String(args.asset)) ?? '';
    let detail: string;
    if (event.eventName === 'BadDebtRealized') {
      detail = `loss ${usd(args.loss)}, reserve paid ${usd(args.fromReserve)}, suppliers lost ${usd(args.fromSuppliers)}`;
    } else if (event.eventName === 'Liquidated') {
      detail = `${String(args.account)} repaid ${usd(args.repaid)}`;
    } else {
      detail = JSON.stringify(args, (_, v) => (typeof v === 'bigint' ? v.toString() : v)).slice(0, 600);
    }
    return [
      {
        key: `event:${event.transactionHash}:${event.logIndex}`,
        severity,
        message: `${[event.eventName, name].filter(Boolean).join(' ')}: ${detail} (tx ${event.transactionHash})`,
      },
    ];
  });
}

const usd = (amount: unknown) => `${formatUnits(amount as bigint, 6)} USDG`;

interface Saved {
  pool: Address;
  cursor: string;
  reported: string[];
}

export class Monitor {
  readonly #client: PublicClient;
  readonly #config: Config;
  readonly #book: PositionBook;
  readonly #alerts: Alerts;
  readonly #thresholds: Thresholds;
  readonly #margin: bigint | undefined;
  readonly #file: JsonFile<Saved>;
  readonly #heartbeat: JsonFile<{ at: number }>;
  readonly #unhealthySince = new Map<string, number>();
  readonly #reported: Set<string>;
  readonly #startedAt = Date.now();
  #cursor: bigint;

  constructor(client: PublicClient, config: Config, book: PositionBook, alerts: Alerts, thresholds: Thresholds, margin?: bigint) {
    this.#client = client;
    this.#config = config;
    this.#book = book;
    this.#alerts = alerts;
    this.#thresholds = thresholds;
    this.#margin = margin;
    this.#file = new JsonFile(join(config.stateDir, `events-${config.deployment.chainId}.json`));
    this.#heartbeat = new JsonFile(join(config.stateDir, 'liquidator-heartbeat.json'));
    const saved = this.#file.read();
    const known = saved?.pool === config.deployment.pool ? saved : undefined;
    this.#cursor = known ? BigInt(known.cursor) : config.deployment.startBlock;
    this.#reported = new Set(known?.reported);
  }

  async run(): Promise<Alert[]> {
    const problems = check(await this.snapshot(), this.#thresholds);
    await this.#alerts.update(problems);
    // After the state checks, so that a slow first scan of old blocks does not delay them.
    await this.#reportEvents();
    return problems;
  }

  async #reportEvents(): Promise<void> {
    const { pool, router, revenueRouter, timelock, quantumAdmin, executor, startBlock, markets } = this.#config.deployment;
    const symbols = new Map(markets.map((m) => [m.asset as string, m.symbol]));
    const addresses = [pool, router, revenueRouter, timelock, quantumAdmin, executor].filter((a) => a !== undefined);
    await scan(
      this.#client,
      { addresses, cursor: this.#cursor, startBlock, size: this.#config.logRange, margin: this.#margin },
      async (logs, reached) => {
        for (const alert of describeEvents(logs, symbols)) {
          if (this.#reported.has(alert.key)) continue;
          // Thrown before the cursor moves: an event that could not be delivered is read again next round.
          if (!(await this.#alerts.once(alert))) throw new Error('an event could not be reported');
          this.#reported.add(alert.key);
        }
        if (reached > this.#cursor) this.#cursor = reached;
        const recent = [...this.#reported].slice(-REMEMBERED_EVENTS);
        this.#file.write({ pool, cursor: this.#cursor.toString(), reported: recent });
      },
    );
  }

  async snapshot(): Promise<Snapshot> {
    const { pool, router, markets } = this.#config.deployment;
    const at = { address: router, abi: routerAbi } as const;
    const read = { address: pool, abi: poolAbi } as const;
    const [block, core, positions] = await Promise.all([
      this.#client.getBlock({ blockTag: 'latest' }),
      this.#client.multicall({
        allowFailure: false,
        contracts: [
          { ...at, functionName: 'sequencerUptimeFeed' },
          { ...at, functionName: 'debtAsset' },
          { ...at, functionName: 'debtAssetOracle' },
          { ...at, functionName: 'debtAssetMaxStaleness' },
          { ...read, functionName: 'paused' },
          { ...read, functionName: 'utilization' },
          { ...read, functionName: 'safetyReserve' },
          { ...read, functionName: 'totalDebt' },
        ],
      }),
      this.#book.refresh(),
    ]);
    const [sequencerFeed, debtAsset, debtAssetOracle, maxStaleness, paused, utilization, safetyReserve, totalDebt] = core;
    const blockTime = Number(block.timestamp);
    const [sequencer, debtPrice] = await this.#client.multicall({
      contracts: [
        { address: sequencerFeed, abi: feedAbi, functionName: 'latestRoundData' },
        { address: debtAssetOracle, abi: adapterAbi, functionName: 'getPrice', args: [debtAsset] },
      ],
    });

    const symbolOf = new Map(markets.map((m) => [m.asset as string, m.symbol]));
    const unhealthy = positions.filter((p) => p.health !== undefined && p.health < WAD);
    const keys = new Set(unhealthy.map((p) => `${p.account}:${p.asset}`));
    for (const key of this.#unhealthySince.keys()) if (!keys.has(key)) this.#unhealthySince.delete(key);

    return {
      now: Math.floor(Date.now() / 1_000),
      blockTime,
      sequencer: sequencer.result && { up: sequencer.result[1] === 0n && sequencer.result[2] > 0n, since: Number(sequencer.result[2]) },
      debtAsset: { price: debtPrice.result?.[0], updatedAt: debtPrice.result && Number(debtPrice.result[1]), maxStaleness },
      paused,
      utilization,
      safetyReserve,
      totalDebt,
      markets: await Promise.all(markets.map((m) => this.#market(m))),
      unhealthy: unhealthy.map((p) => {
        const key = `${p.account}:${p.asset}`;
        const since = this.#unhealthySince.get(key) ?? blockTime;
        this.#unhealthySince.set(key, since);
        return { account: p.account, symbol: symbolOf.get(p.asset) ?? p.asset, debt: p.debt, since };
      }),
      liquidatorAt: seconds(this.#heartbeat.read()?.at ?? (this.#config.expectLiquidator ? this.#startedAt : undefined)),
      operatorGas: await this.#operatorGas(),
    };
  }

  async #operatorGas(): Promise<bigint | undefined> {
    const { executor } = this.#config.deployment;
    if (!executor) return undefined;
    const operator = await this.#client.readContract({ address: executor, abi: executorAbi, functionName: 'operator' });
    return operator === zeroAddress ? undefined : this.#client.getBalance({ address: operator });
  }

  async #market(m: Market): Promise<MarketSnapshot> {
    const { pool, router } = this.#config.deployment;
    const [config, state, debt] = await this.#client.multicall({
      allowFailure: false,
      contracts: [
        { address: router, abi: routerAbi, functionName: 'configs', args: [m.asset] },
        { address: pool, abi: poolAbi, functionName: 'markets', args: [m.asset] },
        { address: pool, abi: poolAbi, functionName: 'marketDebt', args: [m.asset] },
      ],
    });
    const [primarySource, secondarySource, borrowMaxStaleness, liquidationMaxStaleness, maxDeviationBps, equityHours] = config;
    const [primary, secondary, supply] = await this.#client.multicall({
      contracts: [
        { address: primarySource, abi: adapterAbi, functionName: 'getPrice', args: [m.asset] },
        { address: secondarySource, abi: adapterAbi, functionName: 'getPrice', args: [m.asset] },
        { address: m.asset, abi: erc20Abi, functionName: 'totalSupply' },
      ],
    });
    const price = (r: typeof primary) => r.result && { price: r.result[0], updatedAt: Number(r.result[1]) };
    let reserves: MarketSnapshot['reserves'];
    if (m.reserveFeed) {
      // Unreadable reserves count as none, so that a broken feed raises the alarm too.
      const round = await this.#client
        .readContract({ address: m.reserveFeed, abi: feedAbi, functionName: 'latestRoundData' })
        .catch(() => undefined);
      reserves = { backing: round?.[1] ?? 0n, supply: supply.result ?? 0n };
    }
    return {
      symbol: m.symbol,
      primary: price(primary),
      secondary: price(secondary),
      borrowMaxStaleness,
      liquidationMaxStaleness,
      maxDeviationBps,
      equityHours,
      enabled: state[5],
      debt,
      debtCeiling: state[6],
      reserves,
    };
  }
}

const seconds = (ms: number | undefined) => (ms === undefined ? undefined : Math.floor(ms / 1_000));
