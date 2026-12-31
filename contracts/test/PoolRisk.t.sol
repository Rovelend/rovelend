// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { IERC20Metadata } from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import { LendingPool } from "../src/LendingPool.sol";
import { MockFeeToken } from "../src/mocks/MockFeeToken.sol";
import { PoolBase } from "./PoolBase.sol";

/// @notice Caps, liquidation, bad debt, interest split and share accounting.
contract PoolRiskTest is PoolBase {
    // ------------------------------------------------------------------ caps

    function testDebtCeilingCoversWholeMarketNotOneAccount() public {
        pool.configureMarket(address(coll), 5_000, 6_200, 800, 10_000e6, 10_000_000e18, true);
        _supply(500_000e6);
        _open(alice, 50_000e18, 10_000e6);
        vm.startPrank(bob);
        pool.depositCollateral(address(coll), 50_000e18);
        vm.expectRevert(LendingPool.CapExceeded.selector);
        pool.borrow(address(coll), 1e6, bob);
        vm.stopPrank();
    }

    function testCollateralCapCoversWholeMarket() public {
        pool.configureMarket(address(coll), 5_000, 6_200, 800, 10_000e6, 100e18, true);
        _open(alice, 60e18, 0);
        vm.startPrank(bob);
        vm.expectRevert(LendingPool.CapExceeded.selector);
        pool.depositCollateral(address(coll), 41e18);
        pool.depositCollateral(address(coll), 40e18);
        vm.stopPrank();
        vm.prank(alice);
        pool.withdrawCollateral(address(coll), 60e18);
        vm.prank(bob);
        pool.depositCollateral(address(coll), 60e18);
    }

    function testBorrowLimitedByCash() public {
        _supply(1_000e6);
        vm.startPrank(alice);
        pool.depositCollateral(address(coll), 100_000e18);
        vm.expectRevert(LendingPool.InsufficientLiquidity.selector);
        pool.borrow(address(coll), 1_001e6, alice);
        vm.stopPrank();
    }

    // ------------------------------------------------------------------ close factor

    function testCloseFactorHalfForLargeSlightlyUnhealthyDebt() public {
        _supply(500_000e6);
        _open(alice, 100_000e18, 50_000e6);
        oracle.setPrice(address(coll), 0.79e18); // health factor 0.9796
        vm.prank(liquidator);
        (uint256 repaid, uint256 seized) = pool.liquidate(alice, address(coll), type(uint256).max, 0);
        assertEq(repaid, 25_000e6);
        assertEq(seized, uint256(25_000e18) * 108 / 79);
        assertGt(pool.healthFactor(alice, address(coll)), WAD);
    }

    function testFullCloseWhenDeeplyUnhealthy() public {
        _supply(500_000e6);
        _open(alice, 100_000e18, 50_000e6);
        oracle.setPrice(address(coll), 0.7e18); // health factor 0.868
        vm.prank(liquidator);
        (uint256 repaid,) = pool.liquidate(alice, address(coll), type(uint256).max, 0);
        assertEq(repaid, 50_000e6);
        assertEq(_debt(alice), 0);
        assertGt(_collateral(alice), 0);
    }

    function testFullCloseForSmallDebt() public {
        _supply(500_000e6);
        _open(alice, 2_000e18, 1_000e6);
        oracle.setPrice(address(coll), 0.79e18);
        vm.prank(liquidator);
        (uint256 repaid,) = pool.liquidate(alice, address(coll), type(uint256).max, 0);
        assertEq(repaid, 1_000e6);
    }

    function testLiquidatorSlippageLimit() public {
        _supply(500_000e6);
        _open(alice, 100_000e18, 50_000e6);
        oracle.setPrice(address(coll), 0.79e18);
        uint256 expected = uint256(10_000e18) * 108 / 79;
        vm.startPrank(liquidator);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.SlippageExceeded.selector, expected, expected + 1));
        pool.liquidate(alice, address(coll), 10_000e6, expected + 1);
        pool.liquidate(alice, address(coll), 10_000e6, expected);
        vm.stopPrank();
    }

    // ------------------------------------------------------------------ bad debt

    function testLiquidatorNeverOverpaysAndBadDebtIsWrittenOff() public {
        _supply(100_000e6);
        _open(alice, 100_000e18, 50_000e6);
        oracle.setPrice(address(coll), 0.27e18); // collateral worth 27,000

        vm.expectEmit(address(pool));
        emit LendingPool.BadDebtRealized(alice, address(coll), 25_000e6, 0, 25_000e6);
        vm.prank(liquidator);
        (uint256 repaid, uint256 seized) = pool.liquidate(alice, address(coll), type(uint256).max, 0);

        assertEq(repaid, 25_000e6); // 27,000 / 1.08
        assertEq(seized, 100_000e18);
        assertEq(_debt(alice), 0);
        assertEq(pool.totalDebtShares(), 0);
        assertEq(pool.totalAssets(), 75_000e6);
        assertApproxEqAbs(pool.convertToAssets(pool.balanceOf(lender)), 75_000e6, 1e6);
    }

    function testBadDebtIsSharedEquallyBetweenSuppliers() public {
        _supply(50_000e6);
        vm.prank(bob);
        pool.supply(50_000e6, bob);
        _open(alice, 100_000e18, 50_000e6);
        oracle.setPrice(address(coll), 0.27e18);
        vm.prank(liquidator);
        pool.liquidate(alice, address(coll), type(uint256).max, 0);

        uint256 lenderShares = pool.balanceOf(lender);
        vm.prank(lender);
        uint256 first = pool.redeem(lenderShares, lender);
        vm.prank(bob);
        uint256 last = pool.redeem(lenderShares, bob);
        // The last one out is short by the virtual unit's part of the loss, always less than one USDG.
        assertApproxEqAbs(first, 37_500e6, 0.2e6);
        assertApproxEqAbs(last, 37_500e6, 0.2e6);
        assertEq(first + last, 75_000e6);
        assertEq(pool.totalSupply(), 0);
    }

    function testSafetyReservePaysBadDebtFirst() public {
        _supply(100_000e6);
        _open(alice, 100_000e18, 50_000e6);
        vm.warp(block.timestamp + 365 days);
        pool.accrueInterest();
        uint256 reserve = pool.safetyReserve();
        assertGt(reserve, 0);
        uint256 assetsBefore = pool.totalAssets();
        uint256 debt = _debt(alice);

        oracle.setPrice(address(coll), 0.54e18); // covers 50,000 of the debt
        vm.prank(liquidator);
        (uint256 repaid,) = pool.liquidate(alice, address(coll), type(uint256).max, 0);
        assertEq(repaid, 50_000e6);
        assertEq(pool.safetyReserve(), 0);
        uint256 loss = debt - repaid;
        assertGt(loss, reserve);
        assertApproxEqAbs(assetsBefore - pool.totalAssets(), loss - reserve, 2);
    }

    function testSmallBadDebtFullyCoveredByReserve() public {
        _supply(100_000e6);
        _open(alice, 100_000e18, 50_000e6);
        _open(bob, 200e18, 100e6);
        vm.warp(block.timestamp + 365 days);
        pool.accrueInterest();
        vm.prank(alice);
        pool.repay(alice, address(coll), type(uint256).max);
        uint256 assetsBefore = pool.totalAssets();
        oracle.setPrice(address(coll), 0.3e18);
        vm.prank(liquidator);
        pool.liquidate(bob, address(coll), type(uint256).max, 0);
        assertEq(_debt(bob), 0);
        assertApproxEqAbs(pool.totalAssets(), assetsBefore, 2);
    }

    function testWorthlessCollateralCanStillBeCleared() public {
        _supply(100_000e6);
        _open(alice, 100_000e18, 50_000e6);
        oracle.setPrice(address(coll), 1); // worth less than one unit
        vm.prank(liquidator);
        (uint256 repaid, uint256 seized) = pool.liquidate(alice, address(coll), 1, 0);
        assertEq(repaid, 0);
        assertEq(seized, 100_000e18);
        assertEq(pool.totalDebt(), 0);
    }

    // ------------------------------------------------------------------ share price attacks

    function testDonationDoesNotMoveSharePrice() public {
        vm.startPrank(alice);
        pool.supply(1, alice);
        usdg.transfer(address(pool), 100_000e6);
        vm.stopPrank();
        assertEq(pool.totalAssets(), 1);
        vm.startPrank(bob);
        pool.supply(199_999e6, bob);
        uint256 out = pool.redeem(pool.balanceOf(bob), bob);
        vm.stopPrank();
        assertEq(out, 199_999e6);
    }

    function testDonationDoesNotMoveInterestRate() public {
        _supply(100_000e6);
        _open(alice, 100_000e18, 50_000e6);
        uint256 rate = pool.borrowRate();
        vm.prank(bob);
        usdg.transfer(address(pool), 500_000e6);
        assertEq(pool.borrowRate(), rate);
    }

    // ------------------------------------------------------------------ interest and revenue

    function testReserveFactorSplitsInterest() public {
        _supply(100_000e6);
        _open(alice, 200_000e18, 80_000e6); // 80 % utilization: 12 %
        assertEq(pool.borrowRate(), 0.12e18);
        assertEq(pool.supplyRate(), uint256(0.12e18) * 85 / 100 * 80 / 100);
        vm.warp(block.timestamp + 365 days);
        pool.accrueInterest();
        assertEq(_debt(alice), 89_600e6);
        assertEq(pool.claimableRevenue(), 720e6);
        assertEq(pool.safetyReserve(), 720e6);
        assertEq(pool.totalAssets(), 108_160e6);
    }

    function testAnyoneCanClaimRevenueToFixedRecipient() public {
        _supply(100_000e6);
        _open(alice, 200_000e18, 80_000e6);
        vm.warp(block.timestamp + 365 days);
        uint256 assetsBefore = pool.totalAssets();
        vm.prank(bob);
        assertEq(pool.claimRevenue(), 720e6);
        assertEq(usdg.balanceOf(revenue), 720e6);
        assertEq(pool.claimableRevenue(), 0);
        assertEq(pool.safetyReserve(), 720e6);
        assertGt(pool.totalAssets(), assetsBefore);
        vm.expectRevert(LendingPool.ZeroAmount.selector);
        pool.claimRevenue();
    }

    function testRevenueClaimLimitedByCash() public {
        _supply(100_000e6);
        _open(alice, 200_000e18, 100_000e6);
        vm.warp(block.timestamp + 365 days);
        vm.expectRevert(LendingPool.ZeroAmount.selector);
        pool.claimRevenue();
        vm.prank(alice);
        pool.repay(alice, address(coll), 100e6);
        assertEq(pool.claimRevenue(), 100e6);
        assertGt(pool.claimableRevenue(), 0);
    }

    function testFrequentAccrualDoesNotLoseInterest() public {
        _supply(10_000e6);
        _open(alice, 100e18, 1e6); // interest per second is far below one unit
        for (uint256 i; i < 1_000; ++i) {
            vm.warp(block.timestamp + 1);
            pool.accrueInterest();
        }
        uint256 expected = pool.borrowRate() * 1_000 / 365 days;
        assertApproxEqRel(pool.borrowIndex() - WAD, expected, 0.001e18);
    }

    function testReserveFactorChangeDoesNotTouchPastInterest() public {
        _supply(100_000e6);
        _open(alice, 200_000e18, 80_000e6);
        vm.warp(block.timestamp + 365 days);
        pool.setReserveFactor(0);
        assertEq(pool.safetyReserve(), 720e6);
        vm.warp(block.timestamp + 365 days);
        pool.accrueInterest();
        assertEq(pool.safetyReserve(), 720e6);
    }

    // ------------------------------------------------------------------ unsupported tokens

    function testFeeOnTransferTokensAreRejected() public {
        MockFeeToken fee = new MockFeeToken(18);
        fee.mint(alice, 100e18);
        pool.configureMarket(address(fee), 5_000, 6_200, 800, 1_000e6, 1_000e18, true);
        vm.startPrank(alice);
        fee.approve(address(pool), type(uint256).max);
        vm.expectRevert(LendingPool.TransferMismatch.selector);
        pool.depositCollateral(address(fee), 100e18);
        vm.stopPrank();

        MockFeeToken feeStable = new MockFeeToken(6);
        LendingPool other = _deploy(address(feeStable));
        feeStable.mint(alice, 100e6);
        vm.startPrank(alice);
        feeStable.approve(address(other), type(uint256).max);
        vm.expectRevert(LendingPool.TransferMismatch.selector);
        other.supply(100e6, alice);
        vm.stopPrank();
    }

    // ------------------------------------------------------------------ fuzz

    function testFuzzRoundTripNeverProfits(uint256 seed, uint256 amount, uint256 time) public {
        _supply(bound(seed, 1e6, 500_000e6));
        _open(alice, 500_000e18, pool.cash() / 2);
        vm.warp(block.timestamp + bound(time, 1, 730 days));
        amount = bound(amount, 1e3, 400_000e6);
        vm.startPrank(bob);
        uint256 shares = pool.supply(amount, bob);
        uint256 out = pool.redeem(shares, bob);
        vm.stopPrank();
        assertLe(out, amount);
        assertApproxEqAbs(out, amount, 3);
    }

    function testFuzzBorrowRepayNeverProfits(uint256 debt, uint256 time) public {
        _supply(500_000e6);
        _open(bob, 1_000_000e18, 100_000e6);
        vm.warp(block.timestamp + bound(time, 0, 730 days));
        debt = bound(debt, 1, 200_000e6);
        uint256 before = usdg.balanceOf(alice);
        _open(alice, 500_000e18, debt);
        vm.prank(alice);
        pool.repay(alice, address(coll), type(uint256).max);
        assertLe(usdg.balanceOf(alice), before);
        assertEq(_debt(alice), 0);
    }

    function testFuzzLiquidation(uint256 price, uint256 maxRepay) public {
        _supply(500_000e6);
        _open(alice, 100_000e18, 50_000e6);
        price = bound(price, 1, 0.8e18);
        maxRepay = bound(maxRepay, 1, 100_000e6);
        oracle.setPrice(address(coll), price);
        uint256 health = pool.healthFactor(alice, address(coll));
        vm.prank(liquidator);
        (uint256 repaid, uint256 seized) = pool.liquidate(alice, address(coll), maxRepay, 0);

        assertLe(repaid, maxRepay);
        assertLe(seized, 100_000e18);
        // The bonus is never exceeded unless what is left is worth less than one unit.
        uint256 seizedValue = seized * price / 1e30;
        assertLe(seizedValue, repaid * 108 / 100 + 2);
        // Taking everything never costs more than the collateral is worth.
        if (seized == 100_000e18) {
            assertLe(repaid, seizedValue);
            assertEq(_debt(alice), 0);
        } else if (health > 0.67e18 && _debt(alice) > 0) {
            // Covered positions get healthier.
            assertGe(pool.healthFactor(alice, address(coll)) + 1e12, health);
        }
    }
}
