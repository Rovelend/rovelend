// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { Test } from "forge-std/Test.sol";
import { IERC20Metadata } from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import { InterestRateModel } from "../src/InterestRateModel.sol";
import { LendingPool } from "../src/LendingPool.sol";
import { MockERC20 } from "../src/mocks/MockERC20.sol";
import { MockOracle } from "../src/mocks/MockOracle.sol";

/// @dev One market: 50 % LTV, 62 % threshold, 8 % bonus, 1 whole collateral token = 1 USDG at the start.
abstract contract PoolBase is Test {
    uint256 internal constant WAD = 1e18;

    MockERC20 internal usdg;
    MockERC20 internal coll;
    MockOracle internal oracle;
    InterestRateModel internal model;
    LendingPool internal pool;

    address internal lender = makeAddr("lender");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal liquidator = makeAddr("liquidator");
    address internal guardian = makeAddr("guardian");
    address internal revenue = makeAddr("revenue");

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        usdg = new MockERC20("Global Dollar", "USDG", 6);
        coll = new MockERC20("Collateral", "COLL", 18);
        oracle = new MockOracle();
        model = new InterestRateModel(0.02e18, 0.1e18, 0.8e18, 0.8e18);
        pool = _deploy(address(usdg));
        pool.configureMarket(address(coll), 5_000, 6_200, 800, 1_000_000e6, 10_000_000e18, true);
        oracle.setPrice(address(coll), 1e18);

        address[4] memory users = [lender, alice, bob, liquidator];
        for (uint256 i; i < users.length; ++i) {
            usdg.mint(users[i], 1_000_000e6);
            coll.mint(users[i], 1_000_000e18);
            vm.startPrank(users[i]);
            usdg.approve(address(pool), type(uint256).max);
            coll.approve(address(pool), type(uint256).max);
            vm.stopPrank();
        }
    }

    function _deploy(address stable) internal returns (LendingPool) {
        return new LendingPool(
            "Rovelend USDG",
            "roveUSDG",
            IERC20Metadata(stable),
            oracle,
            model,
            revenue,
            1_500,
            5_000,
            guardian,
            address(this)
        );
    }

    function _supply(uint256 amount) internal {
        vm.prank(lender);
        pool.supply(amount, lender);
    }

    function _open(address who, uint256 collateral, uint256 debt) internal {
        vm.startPrank(who);
        pool.depositCollateral(address(coll), collateral);
        if (debt > 0) pool.borrow(address(coll), debt, who);
        vm.stopPrank();
    }

    function _debt(address who) internal view returns (uint256) {
        return pool.debtOf(who, address(coll));
    }

    function _collateral(address who) internal view returns (uint256 amount) {
        (amount,) = pool.positions(who, address(coll));
    }
}
