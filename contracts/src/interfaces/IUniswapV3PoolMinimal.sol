// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice The parts of a Uniswap V3 pool needed to read a time-weighted average price.
interface IUniswapV3PoolMinimal {
    function token0() external view returns (address);
    function token1() external view returns (address);
    function observe(uint32[] calldata secondsAgos)
        external
        view
        returns (int56[] memory tickCumulatives, uint160[] memory secondsPerLiquidityCumulativeX128s);
}
