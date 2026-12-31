// SPDX-License-Identifier: MIT
import {
  createWalletClient,
  encodeDeployData,
  formatUnits,
  http,
  type Address,
  type Hex,
  type PublicClient,
  type StateOverride,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { executorAbi, poolAbi, routerAbi } from './abi.ts';
import type { Alerts } from './alerts.ts';
import { chainOf } from './chain.ts';
import type { Config, Market } from './config.ts';
import { log, reason } from './log.ts';
import { PositionBook, WAD, type Position } from './positions.ts';

const STABLE_DECIMALS = 6;
/** Measured below 1.1 million on a fork; the margin covers longer swaps. */
const GAS_UNITS = 1_500_000n;
/** Stand-ins for simulations before an executor is deployed. */
const SIMULATED_EXECUTOR: Address = '0x00000000000000000000000000000000ec0cec01';
const SIMULATED_OPERATOR: Address = '0x00000000000000000000000000000000ec0cec02';

export interface Plan {
  position: Position;
  market: Market;
  maxRepay: bigint;
  /** From a simulation of the whole transaction, swaps included. */
  grossProfit: bigint;
  gasCost: bigint;
}

/**
 * Repayments worth trying. The pool cuts a request down to what it allows, but borrowed money that is not used still costs
 * the flash fee, and a large sale can move the market enough to make a smaller one better.
 */
export function repayCandidates(debt: bigint, collateralValue: bigint | undefined, bonusBps: number): bigint[] {
  // Interest keeps accruing until the transaction is mined; without a margin a full repayment would leave dust behind.
  const withMargin = (amount: bigint) => amount + amount / 10_000n + 1n;
  const candidates = [withMargin(debt), ...[50n, 25n, 10n].map((percent) => (debt * percent) / 100n)];
  if (collateralValue !== undefined) {
    // All the collateral can pay for, once the bonus is counted.
    const coverable = (collateralValue * 10_000n) / BigInt(10_000 + bonusBps);
    if (coverable < debt) candidates.push(withMargin(coverable));
  }
  return [...new Set(candidates.filter((c) => c > 0n))].sort((a, b) => (a < b ? 1 : -1));
}

export class Liquidator {
  readonly #client: PublicClient;
  readonly #config: Config;
  readonly #book: PositionBook;
  readonly #alerts: Alerts;
  readonly #executorBytecode: Hex | undefined;
  #override: StateOverride | undefined;

  constructor(client: PublicClient, config: Config, book: PositionBook, alerts: Alerts, executorBytecode?: Hex) {
    this.#client = client;
    this.#config = config;
    this.#book = book;
    this.#alerts = alerts;
    this.#executorBytecode = executorBytecode;
  }

  get #account() {
    return this.#config.privateKey ? privateKeyToAccount(this.#config.privateKey) : undefined;
  }

  /** Checks once that the key is the executor's operator, instead of failing at the first liquidation. */
  async check(): Promise<void> {
    if (this.#config.dryRun) return;
    const operator = await this.#client.readContract({
      address: this.#config.deployment.executor!,
      abi: executorAbi,
      functionName: 'operator',
    });
    if (operator !== this.#account!.address) throw new Error('KEEPER_PRIVATE_KEY is not the operator of the executor');
  }

  /** One round. Returns the profitable liquidations found, best first; in live mode they have been sent. */
  async run(): Promise<Plan[]> {
    const positions = await this.#book.refresh();
    const unhealthy = positions.filter((p) => p.health !== undefined && p.health < WAD);
    log('info', 'Round', {
      positions: positions.length,
      withoutPrice: positions.filter((p) => p.health === undefined).length,
      unhealthy: unhealthy.length,
    });
    if (unhealthy.length === 0) return [];

    const gasCost = await this.#gasCost();
    const plans: Plan[] = [];
    for (const position of unhealthy) {
      const plan = await this.#plan(position, gasCost);
      if (plan) plans.push(plan);
    }
    plans.sort((a, b) => (a.grossProfit < b.grossProfit ? 1 : -1));
    for (const plan of plans) {
      const fields = {
        account: plan.position.account,
        market: plan.market.symbol,
        debt: usd(plan.position.debt),
        maxRepay: usd(plan.maxRepay),
        profit: usd(plan.grossProfit),
        gas: usd(plan.gasCost),
      };
      if (this.#config.dryRun) log('info', 'Dry run: would liquidate', fields);
      else await this.#send(plan, fields);
    }
    return plans;
  }

  async #plan(position: Position, gasCost: bigint): Promise<Plan | undefined> {
    const market = this.#config.deployment.markets.find((m) => m.asset === position.asset);
    if (!market) {
      log('warn', 'No route for this collateral', { asset: position.asset, account: position.account });
      return undefined;
    }
    const [, , bonusBps] = await this.#client.readContract({
      address: this.#config.deployment.pool,
      abi: poolAbi,
      functionName: 'markets',
      args: [position.asset],
    });
    let best: Plan | undefined;
    let failure = '';
    const candidates = repayCandidates(position.debt, position.collateralValue, bonusBps);
    const results = await Promise.allSettled(candidates.map((c) => this.#simulate(position, market, c)));
    results.forEach((result, i) => {
      if (result.status === 'rejected') failure = reason(result.reason);
      else if (!best || result.value > best.grossProfit) {
        best = { position, market, maxRepay: candidates[i]!, grossProfit: result.value, gasCost };
      }
    });
    const needed = gasCost + this.#minProfit;
    if (!best || best.grossProfit < needed) {
      log('warn', 'Unhealthy position left alone', {
        account: position.account,
        market: market.symbol,
        debt: usd(position.debt),
        bestProfit: best ? usd(best.grossProfit) : undefined,
        needed: usd(needed),
        failure: best ? undefined : failure,
      });
      return undefined;
    }
    return best;
  }

  async #simulate(position: Position, market: Market, maxRepay: bigint): Promise<bigint> {
    const { result } = await this.#client.simulateContract({
      address: this.#config.deployment.executor ?? SIMULATED_EXECUTOR,
      abi: executorAbi,
      functionName: 'execute',
      args: [this.#order(position, market, maxRepay, 0n)],
      account: await this.#operator(),
      stateOverride: await this.#executorOverride(),
    });
    return result;
  }

  async #operator(): Promise<Address> {
    if (this.#account) return this.#account.address;
    if (!this.#config.deployment.executor) return SIMULATED_OPERATOR;
    return this.#client.readContract({
      address: this.#config.deployment.executor,
      abi: executorAbi,
      functionName: 'operator',
    });
  }

  /** Without a deployed executor its code is placed at an unused address, for the simulated call only. */
  async #executorOverride(): Promise<StateOverride | undefined> {
    if (this.#config.deployment.executor) return undefined;
    if (this.#override) return this.#override;
    if (!this.#executorBytecode) throw new Error('No executor deployed and no bytecode to simulate one; run forge build');
    const { data: code } = await this.#client.call({
      data: encodeDeployData({
        abi: executorAbi,
        bytecode: this.#executorBytecode,
        args: [this.#config.deployment.pool, SIMULATED_OPERATOR, SIMULATED_OPERATOR],
      }),
    });
    if (!code) throw new Error('The executor could not be constructed in a simulation');
    // Slot 0 is the operator, the only stored value a call needs.
    const operator = `0x${SIMULATED_OPERATOR.slice(2).toLowerCase().padStart(64, '0')}` as Hex;
    this.#override = [{ address: SIMULATED_EXECUTOR, code, stateDiff: [{ slot: `0x${'0'.repeat(64)}`, value: operator }] }];
    return this.#override;
  }

  async #send(plan: Plan, fields: Record<string, unknown>): Promise<void> {
    const { position, market, maxRepay, gasCost } = plan;
    const key = `liquidation:${position.account}:${position.asset}`;
    try {
      // Simulated again: an earlier liquidation in this round may have moved the same pools.
      const { request } = await this.#client.simulateContract({
        address: this.#config.deployment.executor!,
        abi: executorAbi,
        functionName: 'execute',
        args: [this.#order(position, market, maxRepay, gasCost + this.#minProfit)],
        account: this.#account!,
        gas: GAS_UNITS,
      });
      const wallet = createWalletClient({
        account: this.#account!,
        chain: chainOf(this.#config),
        transport: http(this.#config.rpcUrl, { timeout: 15_000 }),
      });
      const hash = await wallet.writeContract(request);
      const receipt = await this.#client.waitForTransactionReceipt({ hash, timeout: 60_000 });
      if (receipt.status !== 'success') throw new Error(`transaction ${hash} reverted`);
      log('info', 'Liquidated', { ...fields, hash, gasUsed: receipt.gasUsed });
    } catch (error) {
      await this.#alerts.once({
        key,
        severity: 'warning',
        message: `Liquidation of ${position.account} in ${market.symbol} failed: ${reason(error)}`,
      });
    }
  }

  #order(position: Position, market: Market, maxRepay: bigint, minProfit: bigint) {
    return {
      account: position.account,
      asset: position.asset,
      maxRepay,
      minProfit,
      flashPool: market.flashPool,
      route: market.route,
    };
  }

  get #minProfit(): bigint {
    return BigInt(Math.round(this.#config.minProfit * 10 ** STABLE_DECIMALS));
  }

  async #gasCost(): Promise<bigint> {
    const { router, gasAsset } = this.#config.deployment;
    const [gasPrice, nativePrice] = await Promise.all([
      this.#client.getGasPrice(),
      this.#client.readContract({ address: router, abi: routerAbi, functionName: 'getLiquidationPrice', args: [gasAsset] }),
    ]);
    return (GAS_UNITS * gasPrice * nativePrice) / WAD / 10n ** BigInt(18 - STABLE_DECIMALS) + 1n;
  }
}

const usd = (amount: bigint) => formatUnits(amount, STABLE_DECIMALS);
