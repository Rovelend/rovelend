// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { Test } from "forge-std/Test.sol";
import { IERC20Metadata } from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import { InterestRateModel } from "../src/InterestRateModel.sol";
import { LendingPool } from "../src/LendingPool.sol";
import { MockERC20 } from "../src/mocks/MockERC20.sol";
import { MockOracle } from "../src/mocks/MockOracle.sol";

/// @notice The eight pool tests of the original code, kept with the same names and numbers.
/// @dev Only testPermissionlessPartialLiquidation uses another price: at the original 0.50 the health factor is 0.47,
///      where this pool allows the whole debt to be repaid. 1.04 keeps the case a partial liquidation.
contract LendingPoolTest is Test {
    MockERC20 internal usdg;
    MockERC20 internal virtualToken;
    MockOracle internal oracle;
    InterestRateModel internal rateModel;
    LendingPool internal pool;

    address internal lender = makeAddr("lender");
    address internal borrower = makeAddr("borrower");
    address internal liquidator = makeAddr("liquidator");

    function setUp() public {
        usdg = new MockERC20("Global Dollar", "USDG", 6);
        virtualToken = new MockERC20("Virtuals Protocol", "VIRTUAL", 18);
        oracle = new MockOracle();
        rateModel = new InterestRateModel(0.02e18, 0.1e18, 0.8e18, 0.8e18);
        pool = new LendingPool(
            "Rovelend USDG",
            "roveUSDG",
            IERC20Metadata(address(usdg)),
            oracle,
            rateModel,
            makeAddr("revenue"),
            1_500,
            5_000,
            address(0),
            address(this)
        );
        pool.configureMarket(address(virtualToken), 2_000, 2_800, 500, 500_000e6, 1_000_000e18, true);
        oracle.setPrice(address(virtualToken), 2e18);

        usdg.mint(lender, 1_000_000e6);
        usdg.mint(liquidator, 100_000e6);
        virtualToken.mint(borrower, 100_000e18);

        vm.prank(lender);
        usdg.approve(address(pool), type(uint256).max);
        vm.prank(borrower);
        virtualToken.approve(address(pool), type(uint256).max);
        vm.prank(liquidator);
        usdg.approve(address(pool), type(uint256).max);
    }

    function testSupplyMintsOneToOneSharesInitially() public {
        vm.prank(lender);
        uint256 shares = pool.supply(500_000e6, lender);
        assertEq(shares, 500_000e6);
        assertEq(pool.balanceOf(lender), 500_000e6);
        assertEq(pool.totalAssets(), 500_000e6);
        assertEq(pool.decimals(), 6);
    }

    function testBorrowAgainstCuratedCollateral() public {
        _seedPosition();
        assertEq(usdg.balanceOf(borrower), 30_000e6);
        assertApproxEqAbs(pool.debtOf(borrower, address(virtualToken)), 30_000e6, 1);
        assertGt(pool.healthFactor(borrower, address(virtualToken)), 1e18);
    }

    function testCannotBorrowAboveLtv() public {
        vm.prank(lender);
        pool.supply(500_000e6, lender);
        vm.startPrank(borrower);
        pool.depositCollateral(address(virtualToken), 100_000e18);
        vm.expectRevert(LendingPool.InsufficientCollateral.selector);
        pool.borrow(address(virtualToken), 41_000e6, borrower);
        vm.stopPrank();
    }

    function testInterestAccruesToLenderShareValue() public {
        _seedPosition();
        uint256 assetsBefore = pool.convertToAssets(500_000e6);
        vm.warp(block.timestamp + 365 days);
        pool.accrueInterest();
        assertGt(pool.convertToAssets(500_000e6), assetsBefore);
        assertGt(pool.debtOf(borrower, address(virtualToken)), 30_000e6);
    }

    function testRepayAndWithdrawCollateral() public {
        _seedPosition();
        usdg.mint(borrower, 1_000e6);
        vm.startPrank(borrower);
        usdg.approve(address(pool), type(uint256).max);
        pool.repay(borrower, address(virtualToken), type(uint256).max);
        pool.withdrawCollateral(address(virtualToken), 100_000e18);
        vm.stopPrank();
        assertEq(pool.debtOf(borrower, address(virtualToken)), 0);
        assertEq(virtualToken.balanceOf(borrower), 100_000e18);
    }

    function testPermissionlessPartialLiquidation() public {
        _seedPosition();
        oracle.setPrice(address(virtualToken), 1.04e18);
        assertLt(pool.healthFactor(borrower, address(virtualToken)), 1e18);

        vm.prank(liquidator);
        pool.liquidate(borrower, address(virtualToken), 30_000e6, 0);

        assertEq(pool.debtOf(borrower, address(virtualToken)), 15_000e6);
        assertEq(virtualToken.balanceOf(liquidator), uint256(15_000e18) * 105 / 104);
    }

    function testHealthyPositionCannotBeLiquidated() public {
        _seedPosition();
        vm.prank(liquidator);
        vm.expectRevert(LendingPool.PositionHealthy.selector);
        pool.liquidate(borrower, address(virtualToken), 1_000e6, 0);
    }

    function testFuzzSupplyWithdraw(uint96 rawAmount) public {
        uint256 amount = bound(uint256(rawAmount), 1e6, 900_000e6);
        vm.startPrank(lender);
        pool.supply(amount, lender);
        pool.withdraw(amount, lender);
        vm.stopPrank();
        assertEq(pool.balanceOf(lender), 0);
        assertEq(usdg.balanceOf(lender), 1_000_000e6);
    }

    function _seedPosition() internal {
        vm.prank(lender);
        pool.supply(500_000e6, lender);
        vm.startPrank(borrower);
        pool.depositCollateral(address(virtualToken), 100_000e18);
        pool.borrow(address(virtualToken), 30_000e6, borrower);
        vm.stopPrank();
    }
}
