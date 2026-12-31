// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Immutable kinked interest model. All rates are WAD-scaled annualized values.
contract InterestRateModel {
    uint256 public constant WAD = 1e18;

    uint256 public immutable baseRate;
    uint256 public immutable slope1;
    uint256 public immutable slope2;
    uint256 public immutable optimalUtilization;

    constructor(uint256 baseRate_, uint256 slope1_, uint256 slope2_, uint256 optimalUtilization_) {
        require(optimalUtilization_ > 0 && optimalUtilization_ < WAD, "INVALID_KINK");
        baseRate = baseRate_;
        slope1 = slope1_;
        slope2 = slope2_;
        optimalUtilization = optimalUtilization_;
    }

    function borrowRate(uint256 utilization) external view returns (uint256) {
        if (utilization <= optimalUtilization) {
            return baseRate + (slope1 * utilization) / optimalUtilization;
        }
        uint256 excess = ((utilization - optimalUtilization) * WAD) / (WAD - optimalUtilization);
        return baseRate + slope1 + (slope2 * excess) / WAD;
    }
}

