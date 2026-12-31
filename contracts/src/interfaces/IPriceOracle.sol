// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IPriceOracle {
    /// @return price USD value for one whole token, scaled to 1e18.
    /// @return updatedAt timestamp of the observation used.
    function getPrice(address asset) external view returns (uint256 price, uint256 updatedAt);
}

