// SPDX-License-Identifier: MIT
import type { Address } from 'viem';
import type { Market } from './config.ts';

/** Uniswap V3 pools on X Layer, checked on chain on 31 December 2026. The same as in contracts/script/XLayer.sol. */
const USDG_USDC: Address = '0xbb9a35f790Ea6ea9763b99E885F33BCf95860D40'.toLowerCase() as Address;
const XETH_USDG: Address = '0x6e18cebfb9c5bbcf127b97a6dab026e941fff6d5';

export const XLAYER_GAS_ASSET: Address = '0xe538905cf8410324e03a5a23c1c177a474d59b2b';

/**
 * Markets quoted in USDG borrow from the USDG/USDC pool (0.01 %). Markets quoted in USDC trade through that pool, so they
 * borrow from the xETH/USDG pool (0.05 %) instead.
 */
export const XLAYER_MARKETS: Market[] = [
  { symbol: 'WOKB', asset: XLAYER_GAS_ASSET, route: ['0x5d7e3ad08b0c52e460787677b0632cd024df437c'], flashPool: USDG_USDC },
  {
    symbol: 'xETH',
    asset: '0xe7b000003a45145decf8a28fc755ad5ec5ea025a',
    route: [XETH_USDG],
    flashPool: USDG_USDC,
    reserveFeed: '0x4a045c9f2420dbd652c50ce578c8e6ebc13f8b9f',
  },
  {
    symbol: 'xSOL',
    asset: '0x505000008de8748dbd4422ff4687a4fc9beba15b',
    route: ['0x1284d2df2bf7dac317d219d055bd16f8259e06df'],
    flashPool: USDG_USDC,
    reserveFeed: '0x2ecfa14107ebd99049f05878be4e1d2d180761ee',
  },
  { symbol: 'wSPYx', asset: '0xe7e553cd128f0011777323a0b44a7b96ea1cb540', route: ['0x07c40850d14064d20eb0afdef9574675392f2c11'], flashPool: USDG_USDC },
  { symbol: 'wQQQx', asset: '0x4c1ae29c159838fc1b224636e28e086eb69101f7', route: ['0x2bd90724ffc80ba22ec7af8cfd2b4b51ff395b04', USDG_USDC], flashPool: XETH_USDG },
  { symbol: 'wNVDAx', asset: '0xa8ddb5cd96b5222afe198316e9a57caa642850d5', route: ['0x2a2b11730c2b6d99a58034a869dd810d7300a7b2'], flashPool: USDG_USDC },
  { symbol: 'wTSLAx', asset: '0xc3fdbe3a68ee5de461d30415a8165cf9aefe1171', route: ['0x6a58944eed3d2074e137eb4e94b302fe4af247a6', USDG_USDC], flashPool: XETH_USDG },
];
