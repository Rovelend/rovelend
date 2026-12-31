// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { IERC20Metadata } from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import { Math } from "@openzeppelin/contracts/utils/math/Math.sol";
import { TickMath } from "@uniswap/v4-core/src/libraries/TickMath.sol";
import { IPriceOracle } from "./interfaces/IPriceOracle.sol";
import { IUniswapV3PoolMinimal } from "./interfaces/IUniswapV3PoolMinimal.sol";

/// @title Uniswap V3 TWAP adapter
/// @notice USD price of one asset from the time-weighted tick of a pool against a stablecoin.
/// @dev Meant as the secondary source only: the router can use it to lower a price or to stop an action, never to raise
///      a price. Has no owner and no settings.
contract UniV3TwapAdapter is IPriceOracle {
    error InvalidConfig();
    error UnknownAsset(address asset);
    error StaleQuote(uint256 updatedAt);

    uint256 private constant WAD = 1e18;

    address public immutable asset;
    IUniswapV3PoolMinimal public immutable pool;
    address public immutable quoteAsset;
    /// @notice USD price source of the stablecoin the pool is quoted in.
    IPriceOracle public immutable quoteOracle;
    uint32 public immutable quoteMaxStaleness;
    uint32 public immutable window;
    bool public immutable assetIsToken0;
    /// @dev Raw asset amount whose raw quote amount is the price of one whole asset scaled to 1e18.
    uint256 private immutable _baseAmount;

    constructor(
        address asset_,
        IUniswapV3PoolMinimal pool_,
        IPriceOracle quoteOracle_,
        uint32 quoteMaxStaleness_,
        uint32 window_
    ) {
        if (window_ < 10 minutes || quoteMaxStaleness_ == 0 || address(quoteOracle_) == address(0)) {
            revert InvalidConfig();
        }
        address token0 = pool_.token0();
        address token1 = pool_.token1();
        if (asset_ != token0 && asset_ != token1) revert InvalidConfig();
        address quoteAsset_ = asset_ == token0 ? token1 : token0;
        uint8 assetDecimals = IERC20Metadata(asset_).decimals();
        uint8 quoteDecimals = IERC20Metadata(quoteAsset_).decimals();
        if (assetDecimals > 18 || quoteDecimals > 18) revert InvalidConfig();

        asset = asset_;
        pool = pool_;
        quoteAsset = quoteAsset_;
        quoteOracle = quoteOracle_;
        quoteMaxStaleness = quoteMaxStaleness_;
        window = window_;
        assetIsToken0 = asset_ == token0;
        _baseAmount = 10 ** (uint256(assetDecimals) + 18 - quoteDecimals);
    }

    /// @inheritdoc IPriceOracle
    /// @dev The average ends now, so the observation time is the current block. The stablecoin feed is checked here
    ///      because its heartbeat has nothing to do with the staleness limit of the asset.
    function getPrice(address asset_) external view returns (uint256 price, uint256 updatedAt) {
        if (asset_ != asset) revert UnknownAsset(asset_);
        (uint256 quotePrice, uint256 quoteUpdatedAt) = quoteOracle.getPrice(quoteAsset);
        if (quoteUpdatedAt > block.timestamp || block.timestamp - quoteUpdatedAt > quoteMaxStaleness) {
            revert StaleQuote(quoteUpdatedAt);
        }
        price = Math.mulDiv(_quoteAtTick(_meanTick()), quotePrice, WAD);
        updatedAt = block.timestamp;
    }

    function _meanTick() private view returns (int24 tick) {
        uint32[] memory secondsAgos = new uint32[](2);
        secondsAgos[0] = window;
        (int56[] memory cumulatives,) = pool.observe(secondsAgos);
        int56 delta = cumulatives[1] - cumulatives[0];
        int56 span = int56(uint56(window));
        tick = int24(delta / span);
        // Round towards negative infinity, as Uniswap's own oracle library does.
        if (delta < 0 && delta % span != 0) tick--;
    }

    function _quoteAtTick(int24 tick) private view returns (uint256) {
        uint256 sqrtPriceX96 = TickMath.getSqrtPriceAtTick(tick);
        uint256 ratioX128 = Math.mulDiv(sqrtPriceX96, sqrtPriceX96, 1 << 64);
        return
            assetIsToken0
                ? Math.mulDiv(ratioX128, _baseAmount, 1 << 128)
                : Math.mulDiv(1 << 128, _baseAmount, ratioX128);
    }
}
