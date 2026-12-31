// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice X Layer mainnet (chain id 196) addresses and proposed starting parameters.
/// @dev Feeds were checked against Chainlink's directory and tokens on chain on 31 December 2026. Confirm every token on its
///      issuer's own page before a mainnet deployment. Parameters are proposals.
library XLayer {
    address internal constant USDG = 0x4ae46a509F6b1D9056937BA4500cb143933D2dc8;
    address internal constant USDC = 0xB6CEceAB302E2E4948951eE7843FC24E92933061;
    address internal constant USDG_FEED = 0x385C6bDDE06b0E438319bF4ddBfFe51C521ABf3D;
    address internal constant USDC_FEED = 0xB8a08c178D96C315FbFB5661ABD208477391BC40;
    address internal constant SEQUENCER_FEED = 0x45c2b8C204568A03Dc7A2E32B71D67Fe97F908A9;
    address internal constant XENO_FACTORY = 0xd8661274B6b7E4c576A18CbD797F7727D73608E4;
    address internal constant XENO_HOOK = 0xe6962A9523Ae386C231B195892F0C6CD478AE8Ec;

    /// @dev Uniswap V3 pools used by the keeper. The USD₮0/USDG pool holds too few USDG to lend from.
    address internal constant USDG_USDC_POOL = 0xbB9a35F790EA6eA9763b99e885f33BCF95860d40;

    uint32 internal constant FEED_MAX_STALENESS = 25 hours;
    uint32 internal constant EQUITY_BORROW_MAX_STALENESS = 6 hours;
    uint32 internal constant TWAP_WINDOW = 30 minutes;
    uint256 internal constant TIMELOCK_DELAY = 48 hours;
    uint256 internal constant RESERVE_FACTOR_BPS = 1_500;
    uint256 internal constant BUYBACK_SHARE_BPS = 5_000;

    struct Market {
        string symbol;
        address asset;
        uint8 decimals;
        address feed;
        address twapPool;
        bool equity;
        uint16 maxDeviationBps;
        uint16 ltvBps;
        uint16 thresholdBps;
        uint16 bonusBps;
        uint128 debtCeiling;
        uint128 collateralCap;
    }

    function markets() internal pure returns (Market[] memory m) {
        m = new Market[](7);
        m[0] = Market(
            "WOKB",
            0xe538905cf8410324e03A5A23C1c177a474D59b2b,
            18,
            0x4Ff345b18a2bF894F8627F41501FBf30d5C5e7BE,
            0x5d7E3Ad08B0C52e460787677B0632Cd024Df437C,
            false,
            400,
            5_000,
            6_200,
            800,
            150_000e6,
            3_500e18
        );
        m[1] = Market(
            "xETH",
            0xE7B000003A45145decf8a28FC755aD5eC5EA025A,
            18,
            0x8b85b50535551F8E8cDAF78dA235b5Cf1005907b,
            0x6E18CEbFb9C5BBcf127b97a6daB026E941FfF6D5,
            false,
            400,
            6_000,
            7_000,
            600,
            200_000e6,
            220e18
        );
        m[2] = Market(
            "xSOL",
            0x505000008DE8748DBd4422ff4687a4FC9bEba15b,
            9,
            0xF959E1B5cA535C28aD24F7f672Bf1A93900810cF,
            0x1284d2df2bF7DaC317D219d055Bd16F8259E06Df,
            false,
            400,
            5_500,
            6_600,
            750,
            150_000e6,
            4_800e9
        );
        m[3] = Market(
            "wSPYx",
            0xE7E553Cd128F0011777323A0b44a7b96EA1CB540,
            18,
            0xFf1Ad069D1500970e5f0e5375b011C24EA819950,
            0x07c40850D14064D20eB0AfDEf9574675392f2c11,
            true,
            300,
            4_500,
            5_800,
            700,
            150_000e6,
            460e18
        );
        m[4] = Market(
            "wQQQx",
            0x4C1AE29c159838fC1b224636E28E086EB69101f7,
            18,
            0x70149e006a03dF3739B8C37E4d80145Dea4c09F6,
            0x2Bd90724ffc80ba22Ec7Af8CFd2B4b51Ff395b04,
            true,
            300,
            4_500,
            5_800,
            700,
            150_000e6,
            500e18
        );
        m[5] = Market(
            "wNVDAx",
            0xa8ddb5Cd96b5222AFe198316E9A57CAA642850D5,
            18,
            0x761FE3B4C1043862bB0c53F5fAAe19F159F6b303,
            0x2a2B11730C2b6d99a58034A869dd810D7300a7b2,
            true,
            500,
            4_000,
            5_300,
            900,
            75_000e6,
            1_450e18
        );
        m[6] = Market(
            "wTSLAx",
            0xc3FdBe3A68EE5dE461D30415a8165cf9Aefe1171,
            18,
            0xf35fE36ad2A24e8197A048135b3d1787b5665AB9,
            0x6A58944EEd3d2074E137Eb4e94b302FE4AF247a6,
            true,
            500,
            3_500,
            4_800,
            1_000,
            75_000e6,
            580e18
        );
    }

    /// @dev Limits for a launch before an audit: they bound what a bug can cost. Raising them takes the timelock's 48 hours.
    uint256 internal constant LAUNCH_SUPPLY_CAP = 50_000e6;

    /// @notice WOKB, xETH and xSOL with small limits. Tokenized stocks wait for legal advice.
    function launchMarkets() internal pure returns (Market[] memory m) {
        Market[] memory all = markets();
        m = new Market[](3);
        (m[0], m[1], m[2]) = (all[0], all[1], all[2]);
        (m[0].debtCeiling, m[0].collateralCap) = (10_000e6, 300e18);
        (m[1].debtCeiling, m[1].collateralCap) = (20_000e6, 25e18);
        (m[2].debtCeiling, m[2].collateralCap) = (10_000e6, 400e9);
    }
}
