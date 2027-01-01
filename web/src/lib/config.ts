// SPDX-License-Identifier: MIT
import { defineChain, getAddress, type Address } from 'viem';

export interface Market {
  id: string;
  symbol: string;
  name: string;
  asset: Address;
  decimals: number;
  feed: Address;
  equity: boolean;
  /** Proposed parameters, shown until a pool is deployed. After that the values come from the chain. */
  ltvBps: number;
  thresholdBps: number;
  bonusBps: number;
  debtCeiling: bigint;
  collateralCap: bigint;
}

const optional = (value: string | undefined): Address | undefined => (value?.trim() ? getAddress(value.trim()) : undefined);

// Next.js replaces these names while building, so each one has to be written out.
export const POOL = optional(process.env.NEXT_PUBLIC_POOL);
export const ROUTER = optional(process.env.NEXT_PUBLIC_ROUTER);
/** Makes the two-key accounts. */
export const FACTORY = optional(process.env.NEXT_PUBLIC_FACTORY);
export const RPC_URL = process.env.NEXT_PUBLIC_RPC_URL || 'https://rpc.xlayer.tech';
export const LIVE = Boolean(POOL && ROUTER && FACTORY);

const chainId = Number(process.env.NEXT_PUBLIC_CHAIN_ID || 196);
const isTestnet = chainId === 1952;

export const chain = defineChain({
  id: chainId,
  name: chainId === 196 ? 'X Layer' : isTestnet ? 'X Layer Testnet' : `X Layer fork ${chainId}`,
  nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
  blockExplorers: {
    default: { name: 'OKX Explorer', url: `https://www.okx.com/web3/explorer/xlayer${isTestnet ? '-test' : ''}` },
  },
  contracts: { multicall3: { address: '0xcA11bde05977b3631167028862bE2a173976CA11' } },
  testnet: chainId !== 196,
});

export const explorer = (kind: 'address' | 'tx', value: string) => `${chain.blockExplorers.default.url}/${kind}/${value}`;

/** The ROVELEND token on X Layer mainnet. The protocol does not use it. */
export const TOKEN: Address = '0x27C83Eb365Cda80226066D9d7C2DF1C9e2DE9884';

export const USDG = { address: '0x4ae46a509F6b1D9056937BA4500cb143933D2dc8' as Address, decimals: 6, symbol: 'USDG' };
/** The wrapped form of OKB, which pays for gas. */
export const WOKB: Address = '0xe538905cf8410324e03A5A23C1c177a474D59b2b';
/** OKB that is never offered for wrapping, so that gas stays paid. */
export const GAS_RESERVE = 10n ** 16n;
export const RESERVE_FACTOR_BPS = 1_500;

const market = (
  symbol: string, name: string, asset: Address, decimals: number, feed: Address, equity: boolean,
  ltvBps: number, thresholdBps: number, bonusBps: number, ceiling: bigint, cap: bigint,
): Market => ({
  id: symbol.toLowerCase(), symbol, name, asset, decimals, feed, equity, ltvBps, thresholdBps, bonusBps,
  debtCeiling: ceiling * 10n ** 6n, collateralCap: cap * 10n ** BigInt(decimals),
});

/** The same list as contracts/script/XLayer.sol; a test compares the two. */
export const ALL_MARKETS: Market[] = [
  market('WOKB', 'Wrapped OKB', '0xe538905cf8410324e03A5A23C1c177a474D59b2b', 18, '0x4Ff345b18a2bF894F8627F41501FBf30d5C5e7BE', false, 5_000, 6_200, 800, 150_000n, 3_500n),
  market('xETH', 'OKX Wrapped ETH', '0xE7B000003A45145decf8a28FC755aD5eC5EA025A', 18, '0x8b85b50535551F8E8cDAF78dA235b5Cf1005907b', false, 6_000, 7_000, 600, 200_000n, 220n),
  market('xSOL', 'OKX Wrapped SOL', '0x505000008DE8748DBd4422ff4687a4FC9bEba15b', 9, '0xF959E1B5cA535C28aD24F7f672Bf1A93900810cF', false, 5_500, 6_600, 750, 150_000n, 4_800n),
  market('wSPYx', 'S&P 500 xStock', '0xE7E553Cd128F0011777323A0b44a7b96EA1CB540', 18, '0xFf1Ad069D1500970e5f0e5375b011C24EA819950', true, 4_500, 5_800, 700, 150_000n, 460n),
  market('wQQQx', 'Nasdaq 100 xStock', '0x4C1AE29c159838fC1b224636E28E086EB69101f7', 18, '0x70149e006a03dF3739B8C37E4d80145Dea4c09F6', true, 4_500, 5_800, 700, 150_000n, 500n),
  market('wNVDAx', 'NVIDIA xStock', '0xa8ddb5Cd96b5222AFe198316E9A57CAA642850D5', 18, '0x761FE3B4C1043862bB0c53F5fAAe19F159F6b303', true, 4_000, 5_300, 900, 75_000n, 1_450n),
  market('wTSLAx', 'Tesla xStock', '0xc3FdBe3A68EE5dE461D30415a8165cf9Aefe1171', 18, '0xf35fE36ad2A24e8197A048135b3d1787b5665AB9', true, 3_500, 4_800, 1_000, 75_000n, 580n),
];

// The launch deployment has these three. Others need an own deployment and NEXT_PUBLIC_MARKETS.
const LAUNCH = 'WOKB,xETH,xSOL';
const chosen = (process.env.NEXT_PUBLIC_MARKETS || LAUNCH).split(',').map((s) => s.trim());
export const MARKETS = ALL_MARKETS.filter((m) => chosen.includes(m.symbol));
