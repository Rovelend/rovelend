// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { IERC20Metadata } from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import { ChainlinkAdapter } from "../src/ChainlinkAdapter.sol";
import { InterestRateModel } from "../src/InterestRateModel.sol";
import { LendingPool } from "../src/LendingPool.sol";
import { OracleRouter } from "../src/OracleRouter.sol";
import { RevenueRouter } from "../src/RevenueRouter.sol";
import { UniV3TwapAdapter } from "../src/UniV3TwapAdapter.sol";
import { IAggregatorV3 } from "../src/interfaces/IAggregatorV3.sol";
import { IUniswapV3PoolMinimal } from "../src/interfaces/IUniswapV3PoolMinimal.sol";
import { IXenoHook } from "../src/interfaces/IXenoBuyback.sol";
import { XLayer } from "./XLayer.sol";

/// @notice Deploys and configures the protocol with the X Layer parameters. Shared by fork tests and scripts.
/// @dev The caller must be initialOwner. Handing ownership to the timelock is a separate, later step.
abstract contract ProtocolDeployment {
    error UnexpectedQuote(address quote);

    struct Deployment {
        LendingPool pool;
        OracleRouter router;
        RevenueRouter revenueRouter;
    }

    function _deployXLayer(address initialOwner, address guardian) internal returns (Deployment memory) {
        return _deployXLayer(initialOwner, guardian, XLayer.markets());
    }

    function _deployXLayer(address initialOwner, address guardian, XLayer.Market[] memory m)
        internal
        returns (Deployment memory d)
    {
        ChainlinkAdapter usdgFeed = new ChainlinkAdapter(XLayer.USDG, IAggregatorV3(XLayer.USDG_FEED));
        ChainlinkAdapter usdcFeed = new ChainlinkAdapter(XLayer.USDC, IAggregatorV3(XLayer.USDC_FEED));
        d.router = new OracleRouter(
            initialOwner, IAggregatorV3(XLayer.SEQUENCER_FEED), XLayer.USDG, usdgFeed, XLayer.FEED_MAX_STALENESS
        );
        d.revenueRouter = new RevenueRouter(IERC20(XLayer.USDG), IXenoHook(XLayer.XENO_HOOK), initialOwner);
        d.pool = new LendingPool(
            "Rovelend USDG",
            "roveUSDG",
            IERC20Metadata(XLayer.USDG),
            d.router,
            new InterestRateModel(0.02e18, 0.1e18, 0.8e18, 0.8e18),
            address(d.revenueRouter),
            XLayer.RESERVE_FACTOR_BPS,
            XLayer.BUYBACK_SHARE_BPS,
            guardian,
            initialOwner
        );

        for (uint256 i; i < m.length; ++i) {
            IUniswapV3PoolMinimal v3 = IUniswapV3PoolMinimal(m[i].twapPool);
            address quote = v3.token0() == m[i].asset ? v3.token1() : v3.token0();
            if (quote != XLayer.USDG && quote != XLayer.USDC) revert UnexpectedQuote(quote);
            d.router
                .configure(
                    m[i].asset,
                    OracleRouter.OracleConfig(
                        new ChainlinkAdapter(m[i].asset, IAggregatorV3(m[i].feed)),
                        new UniV3TwapAdapter(
                            m[i].asset,
                            v3,
                            quote == XLayer.USDG ? usdgFeed : usdcFeed,
                            XLayer.FEED_MAX_STALENESS,
                            XLayer.TWAP_WINDOW
                        ),
                        m[i].equity ? XLayer.EQUITY_BORROW_MAX_STALENESS : XLayer.FEED_MAX_STALENESS,
                        XLayer.FEED_MAX_STALENESS,
                        m[i].maxDeviationBps,
                        m[i].equity
                    )
                );
            d.pool
                .configureMarket(
                    m[i].asset,
                    m[i].ltvBps,
                    m[i].thresholdBps,
                    m[i].bonusBps,
                    m[i].debtCeiling,
                    m[i].collateralCap,
                    true
                );
        }
    }
}
