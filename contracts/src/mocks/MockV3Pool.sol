// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { IUniswapV3PoolMinimal } from "../interfaces/IUniswapV3PoolMinimal.sol";

/// @notice Test pool that has always been at one tick, plus an optional remainder in the cumulative value.
contract MockV3Pool is IUniswapV3PoolMinimal {
    address public immutable token0;
    address public immutable token1;
    int24 public tick;
    int56 public extra;

    constructor(address token0_, address token1_, int24 tick_) {
        token0 = token0_;
        token1 = token1_;
        tick = tick_;
    }

    function set(int24 tick_, int56 extra_) external {
        tick = tick_;
        extra = extra_;
    }

    function observe(uint32[] calldata ago) external view returns (int56[] memory ticks, uint160[] memory seconds_) {
        ticks = new int56[](ago.length);
        seconds_ = new uint160[](ago.length);
        int56 span = int56(uint56(ago[0]));
        ticks[1] = int56(tick) * span + extra;
    }
}
