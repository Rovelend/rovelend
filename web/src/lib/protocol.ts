// SPDX-License-Identifier: MIT
'use client';

import { useQuery } from '@tanstack/react-query';
import { erc20Abi, parseAbi, type Address, type Hex } from 'viem';
import { useConnection, usePublicClient } from 'wagmi';
import { accountAbi, factoryAbi, poolAbi, routerAbi } from './abi';
import { FACTORY, LIVE, MARKETS, POOL, ROUTER, USDG, chain, type Market } from './config';

const feedAbi = parseAbi(['function latestRoundData() view returns (uint80, int256 answer, uint256, uint256 updatedAt, uint80)']);
const REFRESH = 15_000;

export interface MarketState extends Market {
  /** Chainlink price, scaled to 1e18. */
  price?: bigint;
  /** Price the pool lends against. Undefined while borrowing is not possible. */
  borrowPrice?: bigint;
  debt?: bigint;
  enabled: boolean;
}

export interface PoolState {
  totalAssets: bigint;
  totalDebt: bigint;
  cash: bigint;
  utilization: bigint;
  borrowRate: bigint;
  supplyRate: bigint;
  paused: boolean;
  supplyCap: bigint;
}

export interface Protocol {
  pool?: PoolState;
  markets: MarketState[];
}

const initial: Protocol = { markets: MARKETS.map((m) => ({ ...m, enabled: true })) };

export function useProtocol() {
  const client = usePublicClient({ chainId: chain.id })!;
  const query = useQuery({
    queryKey: ['protocol'],
    refetchInterval: REFRESH,
    queryFn: async (): Promise<Protocol> => {
      const feeds = await client.multicall({
        contracts: MARKETS.map((m) => ({ address: m.feed, abi: feedAbi, functionName: 'latestRoundData' as const })),
      });
      const price = (i: number) => {
        const answer = feeds[i]?.result?.[1];
        return answer && answer > 0n ? answer * 10n ** 10n : undefined;
      };
      if (!LIVE) return { markets: MARKETS.map((m, i) => ({ ...m, price: price(i), enabled: true })) };

      const pool = { address: POOL!, abi: poolAbi } as const;
      const [values, configs, debts, borrowPrices] = await Promise.all([
        client.multicall({
          allowFailure: false,
          contracts: [
            { ...pool, functionName: 'totalAssets' },
            { ...pool, functionName: 'totalDebt' },
            { ...pool, functionName: 'cash' },
            { ...pool, functionName: 'utilization' },
            { ...pool, functionName: 'borrowRate' },
            { ...pool, functionName: 'supplyRate' },
            { ...pool, functionName: 'paused' },
            { ...pool, functionName: 'supplyCap' },
          ],
        }),
        client.multicall({ allowFailure: false, contracts: MARKETS.map((m) => ({ ...pool, functionName: 'markets' as const, args: [m.asset] as const })) }),
        client.multicall({ allowFailure: false, contracts: MARKETS.map((m) => ({ ...pool, functionName: 'marketDebt' as const, args: [m.asset] as const })) }),
        client.multicall({ contracts: MARKETS.map((m) => ({ address: ROUTER!, abi: routerAbi, functionName: 'getBorrowPrice' as const, args: [m.asset] as const })) }),
      ]);
      const [totalAssets, totalDebt, cash, utilization, borrowRate, supplyRate, paused, supplyCap] = values;
      return {
        pool: { totalAssets, totalDebt, cash, utilization, borrowRate, supplyRate, paused, supplyCap },
        markets: MARKETS.map((m, i) => {
          const c = configs[i]!;
          return {
            ...m,
            price: price(i),
            borrowPrice: borrowPrices[i]?.result,
            debt: debts[i],
            ltvBps: c[0], thresholdBps: c[1], bonusBps: c[2], enabled: c[4] && c[5], debtCeiling: c[6], collateralCap: c[7],
          };
        }),
      };
    },
  });
  return { ...(query.data ?? initial), failed: query.isError };
}

export interface Position {
  collateral: bigint;
  debt: bigint;
  health?: bigint;
  /** Balance of the collateral token in the connected wallet. */
  wallet: bigint;
}

export interface TwoKeys {
  keyHash: Hex;
  nonce: bigint;
  recoveryDelay: bigint;
  pendingKeyHash: Hex;
  readyAt: bigint;
}

export interface Me {
  /** Address of the wallet's two-key account. Known before the account exists. */
  account: Address;
  /** Undefined until the account is created. */
  keys?: TwoKeys;
  /** OKB in the wallet. */
  okb: bigint;
  /** USDG in the wallet. */
  usdg: bigint;
  shares: bigint;
  supplied: bigint;
  positions: Position[];
}

/** The connected wallet, its two-key account, and what the account holds in the pool. */
export function useMe() {
  const { address: wallet, chainId } = useConnection();
  const client = usePublicClient({ chainId: chain.id })!;
  return useQuery({
    queryKey: ['me', wallet],
    enabled: LIVE && Boolean(wallet) && chainId === chain.id,
    refetchInterval: REFRESH,
    queryFn: async (): Promise<Me> => {
      const pool = { address: POOL!, abi: poolAbi } as const;
      const user = wallet!;
      const account = await client.readContract({ address: FACTORY!, abi: factoryAbi, functionName: 'accountOf', args: [user] });
      const two = { address: account, abi: accountAbi } as const;
      const [code, okb, [usdg, shares], positions, debts, healths, wallets] = await Promise.all([
        client.getCode({ address: account }),
        client.getBalance({ address: user }),
        client.multicall({ allowFailure: false, contracts: [
          { address: USDG.address, abi: erc20Abi, functionName: 'balanceOf', args: [user] },
          { ...pool, functionName: 'balanceOf', args: [account] },
        ] }),
        client.multicall({ allowFailure: false, contracts: MARKETS.map((m) => ({ ...pool, functionName: 'positions' as const, args: [account, m.asset] as const })) }),
        client.multicall({ allowFailure: false, contracts: MARKETS.map((m) => ({ ...pool, functionName: 'debtOf' as const, args: [account, m.asset] as const })) }),
        client.multicall({ contracts: MARKETS.map((m) => ({ ...pool, functionName: 'healthFactor' as const, args: [account, m.asset] as const })) }),
        client.multicall({ allowFailure: false, contracts: MARKETS.map((m) => ({ address: m.asset, abi: erc20Abi, functionName: 'balanceOf' as const, args: [user] as const })) }),
      ]);
      const exists = Boolean(code && code !== '0x');
      const [supplied, keys] = await Promise.all([
        client.readContract({ ...pool, functionName: 'convertToAssets', args: [shares] }),
        exists ? client.multicall({ allowFailure: false, contracts: [
          { ...two, functionName: 'keyHash' }, { ...two, functionName: 'nonce' }, { ...two, functionName: 'recoveryDelay' },
          { ...two, functionName: 'pendingKeyHash' }, { ...two, functionName: 'recoveryReadyAt' },
        ] }) : undefined,
      ]);
      return {
        account, okb, usdg, shares, supplied,
        keys: keys && { keyHash: keys[0], nonce: keys[1], recoveryDelay: keys[2], pendingKeyHash: keys[3], readyAt: keys[4] },
        positions: MARKETS.map((_, i) => ({
          collateral: positions[i]![0], debt: debts[i]!, health: debts[i]! > 0n ? healths[i]?.result : undefined, wallet: wallets[i]!,
        })),
      };
    },
  });
}
