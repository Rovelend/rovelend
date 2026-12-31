// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice The parts of Xeno's BuybackBurn module used here.
interface IXenoBuyback {
    function token() external view returns (address);
    function hook() external view returns (IXenoHook);
}

/// @notice The parts of Xeno's launch hook used here. Mirrors PadHook.Launch.
interface IXenoHook {
    struct Launch {
        address quote;
        uint24 feePpm;
        uint24 padFeePpm;
        int24 startTick;
        int24 targetTick;
        bool migrated;
        address payout;
        uint128 curveLiquidity;
        uint128 upperLiquidity;
        uint128 lowerLiquidity;
        uint256 creatorFees;
    }

    function launchOf(address token) external view returns (Launch memory);
}
