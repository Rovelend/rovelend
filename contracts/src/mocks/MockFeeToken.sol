// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { MockERC20 } from "./MockERC20.sol";

/// @notice Takes 1 % of every transfer between accounts.
contract MockFeeToken is MockERC20 {
    constructor(uint8 decimals_) MockERC20("Fee", "FEE", decimals_) { }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0)) {
            super._update(from, address(0xFEE), value / 100);
            value -= value / 100;
        }
        super._update(from, to, value);
    }
}
