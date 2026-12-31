// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { IPriceOracle } from "../interfaces/IPriceOracle.sol";
import { IRiskOracle } from "../interfaces/IRiskOracle.sol";

/// @notice Test oracle. Serves both as a raw price source and as the pool's risk oracle.
contract MockOracle is IPriceOracle, IRiskOracle {
    error BorrowPriceUnavailable();
    error LiquidationPriceUnavailable();

    struct Observation {
        uint256 price;
        uint256 updatedAt;
    }

    mapping(address => Observation) public observations;
    bool public borrowDown;
    bool public liquidationDown;

    function setPrice(address asset, uint256 price) external {
        observations[asset] = Observation(price, block.timestamp);
    }

    function setObservation(address asset, uint256 price, uint256 updatedAt) external {
        observations[asset] = Observation(price, updatedAt);
    }

    function setDown(bool borrowDown_, bool liquidationDown_) external {
        borrowDown = borrowDown_;
        liquidationDown = liquidationDown_;
    }

    function getPrice(address asset) external view returns (uint256, uint256) {
        return (observations[asset].price, observations[asset].updatedAt);
    }

    function getBorrowPrice(address asset) external view returns (uint256) {
        if (borrowDown) revert BorrowPriceUnavailable();
        return observations[asset].price;
    }

    function getLiquidationPrice(address asset) external view returns (uint256) {
        if (liquidationDown) revert LiquidationPriceUnavailable();
        return observations[asset].price;
    }
}
