// SPDX-License-Identifier: MIT
import { readFileSync } from 'node:fs';
import { getAddress, isHex, type Address, type Hex } from 'viem';

export interface Market {
  symbol: string;
  asset: Address;
  /** Uniswap V3 pools to sell the collateral through; the last one pays out the stablecoin. */
  route: Address[];
  /** Pool that lends the stablecoin. Must not be part of the route. */
  flashPool: Address;
  /** Chainlink feed with the issuer's reserves, where one exists. */
  reserveFeed?: Address;
}

export interface Deployment {
  chainId: number;
  startBlock: bigint;
  pool: Address;
  router: Address;
  revenueRouter?: Address;
  timelock?: Address;
  executor?: Address;
  quantumAdmin?: Address;
  /** Market whose price values gas: the wrapped native token. */
  gasAsset: Address;
  markets: Market[];
}

export interface Config {
  deployment: Deployment;
  rpcUrl: string;
  dryRun: boolean;
  privateKey?: Hex;
  logRange: bigint;
  pollSeconds: number;
  /** Whole stablecoins, after gas. */
  minProfit: number;
  stateDir: string;
  webhookUrl?: string;
  alertRepeatSeconds: number;
  maxUtilization: number;
  /** Called after every good round of the monitor. An outside service can then tell when the whole server is gone. */
  pingUrl?: string;
  /** The bot runs next to the monitor, so a missing sign of life is a problem from the start. */
  expectLiquidator: boolean;
  /** OKB the operator should keep for gas. */
  minOperatorGas: number;
}

type Env = Record<string, string | undefined>;

export class ConfigError extends Error {}

const text = (env: Env, name: string) => env[name]?.trim() || undefined;

function number(env: Env, name: string, fallback: number, min: number, max: number): number {
  const raw = text(env, name);
  const value = raw === undefined ? fallback : Number(raw);
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new ConfigError(`${name} must be a number from ${min} to ${max}`);
  }
  return value;
}

export function parseDeployment(input: unknown): Deployment {
  const d = input as Record<string, any>;
  const address = (value: unknown, name: string): Address => {
    try {
      return getAddress(String(value));
    } catch {
      throw new ConfigError(`deployment: ${name} is not an address`);
    }
  };
  const optional = (name: string) => (d[name] ? address(d[name], name) : undefined);
  if (!Array.isArray(d?.markets) || d.markets.length === 0) throw new ConfigError('deployment: no markets');
  if (!Number.isInteger(d.chainId) || !Number.isInteger(d.startBlock)) {
    throw new ConfigError('deployment: chainId and startBlock must be integers');
  }
  const markets = d.markets.map((m: Record<string, any>): Market => {
    const market: Market = {
      symbol: String(m.symbol),
      asset: address(m.asset, `${m.symbol} asset`),
      route: (m.route ?? []).map((p: unknown) => address(p, `${m.symbol} route`)),
      flashPool: address(m.flashPool, `${m.symbol} flashPool`),
      ...(m.reserveFeed ? { reserveFeed: address(m.reserveFeed, `${m.symbol} reserveFeed`) } : {}),
    };
    if (market.route.length === 0) throw new ConfigError(`deployment: ${m.symbol} has no route`);
    if (market.route.includes(market.flashPool)) {
      throw new ConfigError(`deployment: ${m.symbol} cannot borrow from a pool it trades in`);
    }
    return market;
  });
  const gasAsset = address(d.gasAsset, 'gasAsset');
  if (!markets.some((m: Market) => m.asset === gasAsset)) throw new ConfigError('deployment: gasAsset is not a market');
  return {
    chainId: d.chainId,
    startBlock: BigInt(d.startBlock),
    pool: address(d.pool, 'pool'),
    router: address(d.router, 'router'),
    revenueRouter: optional('revenueRouter'),
    timelock: optional('timelock'),
    executor: optional('executor'),
    quantumAdmin: optional('quantumAdmin'),
    gasAsset,
    markets,
  };
}

export function loadConfig(env: Env = process.env): Config {
  const rpcUrl = text(env, 'KEEPER_RPC_URL');
  const file = text(env, 'KEEPER_DEPLOYMENT');
  if (!rpcUrl || !file) throw new ConfigError('KEEPER_RPC_URL and KEEPER_DEPLOYMENT are required');
  const deployment = parseDeployment(JSON.parse(readFileSync(file, 'utf8')));

  // Anything but the exact word "false" keeps the bot from sending.
  const dryRun = text(env, 'DRY_RUN') !== 'false';
  let privateKey: Hex | undefined;
  if (!dryRun) {
    const key = text(env, 'KEEPER_PRIVATE_KEY');
    // The value is never repeated in the message.
    if (!key || !isHex(key) || key.length !== 66) throw new ConfigError('KEEPER_PRIVATE_KEY is missing or malformed');
    privateKey = key;
    if (!deployment.executor) throw new ConfigError('live mode needs an executor in the deployment file');
    if (deployment.chainId === 196 && text(env, 'ALLOW_MAINNET') !== 'true') {
      throw new ConfigError('live mode on X Layer mainnet needs ALLOW_MAINNET=true, after an independent audit');
    }
  }
  return {
    deployment,
    rpcUrl,
    dryRun,
    privateKey,
    logRange: BigInt(Math.floor(number(env, 'LOG_RANGE', 100, 1, 100_000))),
    pollSeconds: number(env, 'POLL_SECONDS', 10, 1, 3_600),
    minProfit: number(env, 'MIN_PROFIT_USDG', 1, 0, 1_000_000),
    stateDir: text(env, 'STATE_DIR') ?? 'state',
    webhookUrl: text(env, 'ALERT_WEBHOOK_URL'),
    alertRepeatSeconds: number(env, 'ALERT_REPEAT_SECONDS', 21_600, 60, 604_800),
    maxUtilization: number(env, 'MAX_UTILIZATION', 0.9, 0.01, 1),
    pingUrl: text(env, 'PING_URL'),
    expectLiquidator: text(env, 'EXPECT_LIQUIDATOR') === 'true',
    minOperatorGas: number(env, 'MIN_OPERATOR_OKB', 0.002, 0, 1_000),
  };
}
