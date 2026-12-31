// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";
import { TimelockController } from "@openzeppelin/contracts/governance/TimelockController.sol";
import { Pausable } from "@openzeppelin/contracts/utils/Pausable.sol";
import { InterestRateModel } from "../src/InterestRateModel.sol";
import { LendingPool } from "../src/LendingPool.sol";
import { IRiskOracle } from "../src/interfaces/IRiskOracle.sol";
import { MockOracle } from "../src/mocks/MockOracle.sol";
import { PoolBase } from "./PoolBase.sol";

/// @notice What stays open when paused, disabled or without prices, and who may change what.
contract PoolAccessTest is PoolBase {
    function setUp() public override {
        super.setUp();
        _supply(500_000e6);
        _open(alice, 100_000e18, 40_000e6);
        _open(bob, 1_000e18, 0);
    }

    // ------------------------------------------------------------------ pause

    function testPauseBlocksOnlyNewRisk() public {
        vm.prank(guardian);
        pool.pause();

        vm.prank(lender);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        pool.supply(1e6, lender);
        vm.startPrank(alice);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        pool.depositCollateral(address(coll), 1e18);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        pool.borrow(address(coll), 1e6, alice);
        vm.stopPrank();

        _assertEveryExitWorks();
    }

    function testDisabledMarketKeepsExitsAndSupplyOpen() public {
        vm.prank(guardian);
        pool.disableMarket(address(coll));

        vm.startPrank(alice);
        vm.expectRevert(LendingPool.MarketDisabled.selector);
        pool.depositCollateral(address(coll), 1e18);
        vm.expectRevert(LendingPool.MarketDisabled.selector);
        pool.borrow(address(coll), 1e6, alice);
        vm.stopPrank();
        _supply(1e6);

        _assertEveryExitWorks();
    }

    function _assertEveryExitWorks() internal {
        vm.prank(lender);
        pool.withdraw(1_000e6, lender);
        vm.prank(lender);
        pool.redeem(1_000e6, lender);
        vm.startPrank(alice);
        pool.repay(alice, address(coll), 1_000e6);
        pool.withdrawCollateral(address(coll), 1e18); // with debt
        vm.stopPrank();
        vm.prank(bob);
        pool.withdrawCollateral(address(coll), 1_000e18); // without debt
        oracle.setPrice(address(coll), 0.5e18);
        vm.prank(liquidator);
        pool.liquidate(alice, address(coll), 1_000e6, 0);
    }

    // ------------------------------------------------------------------ oracle outage

    function testWithoutPricesOnlyPriceFreeActionsWork() public {
        oracle.setDown(true, true);
        vm.startPrank(alice);
        vm.expectRevert(MockOracle.BorrowPriceUnavailable.selector);
        pool.borrow(address(coll), 1e6, alice);
        vm.expectRevert(MockOracle.BorrowPriceUnavailable.selector);
        pool.withdrawCollateral(address(coll), 1e18);
        pool.repay(alice, address(coll), 1_000e6);
        pool.depositCollateral(address(coll), 1e18);
        vm.stopPrank();
        vm.prank(liquidator);
        vm.expectRevert(MockOracle.LiquidationPriceUnavailable.selector);
        pool.liquidate(alice, address(coll), 1e6, 0);

        vm.prank(bob);
        pool.withdrawCollateral(address(coll), 1_000e18);
        vm.prank(lender);
        pool.withdraw(1_000e6, lender);
        _supply(1_000e6);

        vm.startPrank(alice);
        pool.repay(alice, address(coll), type(uint256).max);
        pool.withdrawCollateral(address(coll), 100_001e18);
        vm.stopPrank();
    }

    function testLiquidationWorksWhileBorrowPriceIsUnavailable() public {
        oracle.setPrice(address(coll), 0.5e18);
        oracle.setDown(true, false);
        vm.prank(liquidator);
        (uint256 repaid,) = pool.liquidate(alice, address(coll), type(uint256).max, 0);
        assertEq(repaid, 40_000e6);
    }

    // ------------------------------------------------------------------ roles

    function testOwnerOnlyFunctions() public {
        address[2] memory callers = [bob, guardian];
        for (uint256 i; i < callers.length; ++i) {
            address c = callers[i];
            bytes memory denied = abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, c);
            vm.startPrank(c);
            vm.expectRevert(denied);
            pool.configureMarket(address(coll), 5_000, 6_200, 800, 1, 1, true);
            vm.expectRevert(denied);
            pool.setOracle(oracle);
            vm.expectRevert(denied);
            pool.setRateModel(model);
            vm.expectRevert(denied);
            pool.setReserveFactor(0);
            vm.expectRevert(denied);
            pool.setGuardian(c);
            vm.expectRevert(denied);
            pool.unpause();
            vm.expectRevert(denied);
            pool.transferOwnership(c);
            vm.stopPrank();
        }
    }

    function testGuardianFunctionsClosedToOthers() public {
        vm.startPrank(bob);
        vm.expectRevert(LendingPool.NotGuardian.selector);
        pool.pause();
        vm.expectRevert(LendingPool.NotGuardian.selector);
        pool.disableMarket(address(coll));
        vm.expectRevert(LendingPool.NotGuardian.selector);
        pool.lowerCaps(address(coll), 0, 0);
        vm.stopPrank();
    }

    function testGuardianCanOnlyLowerCaps() public {
        vm.startPrank(guardian);
        vm.expectRevert(LendingPool.InvalidConfig.selector);
        pool.lowerCaps(address(coll), 1_000_001e6, 0);
        vm.expectRevert(LendingPool.InvalidConfig.selector);
        pool.lowerCaps(address(coll), 0, 10_000_001e18);
        pool.lowerCaps(address(coll), 0, 0);
        vm.expectRevert(LendingPool.MarketNotListed.selector);
        pool.lowerCaps(address(1), 0, 0);
        vm.expectRevert(LendingPool.MarketNotListed.selector);
        pool.disableMarket(address(1));
        vm.stopPrank();
        vm.prank(alice);
        vm.expectRevert(LendingPool.CapExceeded.selector);
        pool.borrow(address(coll), 1e6, alice);
    }

    function testOwnershipCannotBeRenounced() public {
        vm.expectRevert(LendingPool.RenounceDisabled.selector);
        pool.renounceOwnership();
    }

    function testParameterChangesEmitOldAndNewValues() public {
        vm.expectEmit(address(pool));
        emit LendingPool.ReserveFactorSet(1_500, 2_000);
        pool.setReserveFactor(2_000);
        MockOracle next = new MockOracle();
        vm.expectEmit(address(pool));
        emit LendingPool.OracleSet(address(oracle), address(next));
        pool.setOracle(next);
        InterestRateModel nextModel = new InterestRateModel(0, 0.1e18, 1e18, 0.9e18);
        vm.expectEmit(address(pool));
        emit LendingPool.RateModelSet(address(model), address(nextModel));
        pool.setRateModel(nextModel);
        vm.expectEmit(address(pool));
        emit LendingPool.GuardianSet(guardian, bob);
        pool.setGuardian(bob);
        vm.expectEmit(address(pool));
        emit LendingPool.CapsLowered(address(coll), 1_000_000e6, 5, 10_000_000e18, 6);
        pool.lowerCaps(address(coll), 5, 6);
        LendingPool.MarketConfig memory old =
            LendingPool.MarketConfig(5_000, 6_200, 800, 18, true, true, 5, 6, 40_000e6, 101_000e18);
        LendingPool.MarketConfig memory now_ =
            LendingPool.MarketConfig(4_000, 5_000, 900, 18, true, false, 7, 8, 40_000e6, 101_000e18);
        vm.expectEmit(address(pool));
        emit LendingPool.MarketConfigured(address(coll), old, now_);
        pool.configureMarket(address(coll), 4_000, 5_000, 900, 7, 8, false);
    }

    function testInvalidParametersRejected() public {
        vm.expectRevert(LendingPool.InvalidConfig.selector);
        pool.setReserveFactor(2_501);
        vm.expectRevert(LendingPool.InvalidConfig.selector);
        pool.setOracle(IRiskOracle(address(0)));
        InterestRateModel wild = new InterestRateModel(0, 1e18, 10e18, 0.8e18);
        vm.expectRevert(LendingPool.InvalidConfig.selector);
        pool.setRateModel(wild);
        _badMarket(address(usdg), 5_000, 6_200, 800, 1, 1);
        _badMarket(address(pool), 5_000, 6_200, 800, 1, 1);
        _badMarket(address(0), 5_000, 6_200, 800, 1, 1);
        _badMarket(address(coll), 0, 6_200, 800, 1, 1);
        _badMarket(address(coll), 6_200, 6_200, 800, 1, 1);
        _badMarket(address(coll), 5_000, 6_200, 2_001, 1, 1);
        _badMarket(address(coll), 5_000, 8_800, 800, 1, 1); // 88 % * 1.08 > 95 %
        _badMarket(address(coll), 5_000, 6_200, 800, 0, 1);
        _badMarket(address(coll), 5_000, 6_200, 800, 1, 0);
    }

    function _badMarket(address a, uint16 ltv, uint16 lt, uint16 bonus, uint128 debtCap, uint128 collCap) internal {
        vm.expectRevert(LendingPool.InvalidConfig.selector);
        pool.configureMarket(a, ltv, lt, bonus, debtCap, collCap, true);
    }

    function testSupplyCap() public {
        uint256 cap = pool.totalAssets() + 1_000e6;
        vm.prank(guardian);
        pool.lowerSupplyCap(cap);
        usdg.mint(lender, 2_000e6);
        vm.startPrank(lender);
        usdg.approve(address(pool), 2_000e6);
        vm.expectRevert(LendingPool.CapExceeded.selector);
        pool.supply(1_000e6 + 1, lender);
        vm.expectRevert(LendingPool.CapExceeded.selector);
        pool.supply(type(uint256).max, lender);
        pool.supply(1_000e6, lender);
        vm.expectRevert(LendingPool.CapExceeded.selector);
        pool.supply(1, lender);
        // Leaving is never limited, and makes room again.
        pool.withdraw(500e6, lender);
        pool.supply(500e6, lender);
        vm.expectRevert(LendingPool.NotGuardian.selector);
        pool.lowerSupplyCap(0);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, lender));
        pool.setSupplyCap(0);
        vm.stopPrank();

        vm.prank(guardian);
        vm.expectRevert(LendingPool.InvalidConfig.selector);
        pool.lowerSupplyCap(cap + 1);
        pool.setSupplyCap(0);
        vm.prank(lender);
        pool.withdraw(1e6, lender);
        pool.setSupplyCap(cap + 1);
        assertEq(pool.supplyCap(), cap + 1);
    }

    function testTimelockDelaysOwnerActions() public {
        address multisig = makeAddr("multisig");
        address[] memory proposers = new address[](1);
        proposers[0] = multisig;
        address[] memory executors = new address[](1); // address(0): anyone may execute
        TimelockController timelock = new TimelockController(48 hours, proposers, executors, address(0));

        pool.transferOwnership(address(timelock));
        bytes memory accept = abi.encodeCall(pool.acceptOwnership, ());
        bytes memory change = abi.encodeCall(pool.setReserveFactor, (2_000));
        vm.startPrank(multisig);
        timelock.schedule(address(pool), 0, accept, 0, 0, 48 hours);
        vm.expectRevert();
        timelock.schedule(address(pool), 0, change, 0, 0, 47 hours);
        timelock.schedule(address(pool), 0, change, 0, 0, 48 hours);
        vm.stopPrank();

        vm.warp(block.timestamp + 48 hours - 1);
        vm.expectRevert();
        timelock.execute(address(pool), 0, accept, 0, 0);
        vm.warp(block.timestamp + 1);
        timelock.execute(address(pool), 0, accept, 0, 0);
        assertEq(pool.owner(), address(timelock));
        timelock.execute(address(pool), 0, change, 0, 0);
        assertEq(pool.reserveFactorBps(), 2_000);

        // The former owner has nothing left, and the guardian still acts at once.
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, address(this)));
        pool.setReserveFactor(0);
        vm.prank(guardian);
        pool.pause();
        assertTrue(pool.paused());
    }
}
