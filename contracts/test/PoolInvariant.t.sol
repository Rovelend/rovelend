// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { Test } from "forge-std/Test.sol";
import { LendingPool } from "../src/LendingPool.sol";
import { MockERC20 } from "../src/mocks/MockERC20.sol";
import { MockOracle } from "../src/mocks/MockOracle.sol";
import { PoolBase } from "./PoolBase.sol";

/// @dev Random actions by four users in two markets. Inputs are bounded so that every call should succeed.
contract Handler is Test {
    LendingPool internal immutable pool;
    MockERC20 internal immutable usdg;
    MockOracle internal immutable oracle;
    MockERC20[2] internal colls;
    address[4] public users;

    uint256 public liquidations;
    uint256 public badDebts;
    uint256 public borrows;

    constructor(LendingPool pool_, MockERC20 usdg_, MockOracle oracle_, MockERC20 a, MockERC20 b) {
        pool = pool_;
        usdg = usdg_;
        oracle = oracle_;
        colls = [a, b];
        for (uint256 i; i < 4; ++i) {
            users[i] = address(uint160(0x1000 + i));
            usdg.mint(users[i], 1e15);
            a.mint(users[i], 1e27);
            b.mint(users[i], 1e18);
            vm.startPrank(users[i]);
            usdg.approve(address(pool), type(uint256).max);
            a.approve(address(pool), type(uint256).max);
            b.approve(address(pool), type(uint256).max);
            vm.stopPrank();
        }
    }

    /// @dev Only bad debt may lower the share price.
    modifier sharePriceNeverFalls() {
        pool.accrueInterest();
        (uint256 a0, uint256 s0) = (pool.totalAssets() + 1e6, pool.totalSupply() + 1e6);
        _;
        assertGe((pool.totalAssets() + 1e6) * s0, a0 * (pool.totalSupply() + 1e6), "share price fell");
    }

    function supply(uint256 u, uint256 amount) external sharePriceNeverFalls {
        vm.prank(_user(u));
        pool.supply(bound(amount, 1e4, 1e11), _user(u));
    }

    function redeem(uint256 u, uint256 shares) external sharePriceNeverFalls {
        address user = _user(u);
        shares = bound(shares, 0, pool.balanceOf(user));
        uint256 assets = pool.convertToAssets(shares);
        if (assets == 0 || assets > pool.cash()) return;
        vm.prank(user);
        pool.redeem(shares, user);
    }

    function withdraw(uint256 u, uint256 amount) external sharePriceNeverFalls {
        address user = _user(u);
        uint256 max = pool.convertToAssets(pool.balanceOf(user));
        if (max > pool.cash()) max = pool.cash();
        if (max < 2) return;
        vm.prank(user);
        pool.withdraw(bound(amount, 1, max - 1), user);
    }

    function deposit(uint256 u, uint256 m, uint256 amount) external sharePriceNeverFalls {
        uint256 unit = 10 ** colls[m % 2].decimals();
        vm.prank(_user(u));
        pool.depositCollateral(address(colls[m % 2]), bound(amount, 1, 100_000 * unit));
    }

    function borrow(uint256 u, uint256 m, uint256 amount) external sharePriceNeverFalls {
        address asset = address(colls[m % 2]);
        address user = _user(u);
        uint256 limit = pool.collateralValue(user, asset) / 2;
        uint256 debt = pool.debtOf(user, asset);
        // One debt share is worth borrowIndex / 1e18 units, and both shares and debt round up.
        uint256 rounding = pool.borrowIndex() / 1e18 + 2;
        if (limit <= debt + rounding || pool.cash() == 0) return;
        uint256 max = limit - debt - rounding;
        if (max > pool.cash()) max = pool.cash();
        vm.prank(user);
        pool.borrow(asset, bound(amount, 1, max), user);
        borrows++;
    }

    function repay(uint256 u, uint256 m, uint256 amount) external sharePriceNeverFalls {
        address asset = address(colls[m % 2]);
        if (pool.debtOf(_user(u), asset) == 0) return;
        vm.prank(_user(u % 4 + 1));
        pool.repay(_user(u), asset, bound(amount, 100, type(uint128).max));
    }

    function withdrawCollateral(uint256 u, uint256 m, uint256 amount) external sharePriceNeverFalls {
        address asset = address(colls[m % 2]);
        address user = _user(u);
        (uint128 collateral, uint128 debtShares) = pool.positions(user, asset);
        uint256 max = collateral;
        if (debtShares != 0) {
            uint256 value = pool.collateralValue(user, asset);
            uint256 needed = pool.debtOf(user, asset) * 2 + 4;
            if (value <= needed) return;
            max = max * (value - needed) / value;
        }
        if (max == 0) return;
        vm.prank(user);
        pool.withdrawCollateral(asset, bound(amount, 1, max));
    }

    function movePrice(uint256 m, uint256 percent) external {
        address asset = address(colls[m % 2]);
        (uint256 price,) = oracle.getPrice(asset);
        price = price * bound(percent, 40, 180) / 100;
        oracle.setPrice(asset, bound(price, 0.01e18, 100e18));
    }

    function liquidate(uint256 u, uint256 m, uint256 maxRepay) external {
        address asset = address(colls[m % 2]);
        address user = _user(u);
        pool.accrueInterest();
        if (pool.healthFactor(user, asset) >= 1e18) return;
        (uint256 a0, uint256 s0) = (pool.totalAssets() + 1e6, pool.totalSupply() + 1e6);
        uint256 loss = pool.debtOf(user, asset);
        vm.prank(_user(u % 4 + 1));
        (uint256 repaid,) = pool.liquidate(user, asset, bound(maxRepay, 100, type(uint128).max), 0);
        liquidations++;
        (uint128 collateral, uint128 debtShares) = pool.positions(user, asset);
        assertTrue(collateral != 0 || debtShares == 0, "debt without collateral");
        if (collateral == 0 && loss > repaid) badDebts++;
        else assertGe((pool.totalAssets() + 1e6) * s0, a0 * (pool.totalSupply() + 1e6), "share price fell");
    }

    function claimRevenue() external sharePriceNeverFalls {
        if (pool.claimableRevenue() == 0 || pool.cash() == 0) return;
        pool.claimRevenue();
    }

    function passTime(uint256 time) external {
        vm.warp(block.timestamp + bound(time, 1, 60 days));
        pool.accrueInterest();
    }

    function _user(uint256 u) internal view returns (address) {
        return users[u % 4];
    }
}

contract PoolInvariantTest is PoolBase {
    Handler internal handler;
    MockERC20 internal coll9;

    function setUp() public override {
        super.setUp();
        coll9 = new MockERC20("Nine", "NINE", 9);
        oracle.setPrice(address(coll9), 5e18);
        pool.configureMarket(address(coll), 5_000, 6_200, 800, type(uint128).max, type(uint128).max, true);
        pool.configureMarket(address(coll9), 5_000, 6_200, 800, type(uint128).max, type(uint128).max, true);
        handler = new Handler(pool, usdg, oracle, coll, coll9);
        targetContract(address(handler));
    }

    /// forge-config: default.invariant.fail-on-revert = true
    function invariant_accountingIsConsistent() public view {
        assertEq(pool.cash(), usdg.balanceOf(address(pool)), "cash");
        uint256 allDebtShares;
        address[2] memory assets = [address(coll), address(coll9)];
        for (uint256 m; m < 2; ++m) {
            uint256 debtShares;
            uint256 collateral;
            for (uint256 u; u < 4; ++u) {
                (uint128 c, uint128 d) = pool.positions(handler.users(u), assets[m]);
                collateral += c;
                debtShares += d;
            }
            (,,,,,,,, uint128 marketShares, uint128 marketCollateral) = pool.markets(assets[m]);
            assertEq(debtShares, marketShares, "market debt");
            assertEq(collateral, marketCollateral, "market collateral");
            assertEq(collateral, MockERC20(assets[m]).balanceOf(address(pool)), "collateral balance");
            allDebtShares += debtShares;
        }
        assertEq(allDebtShares, pool.totalDebtShares(), "total debt");

        uint256 claims;
        for (uint256 u; u < 4; ++u) {
            claims += pool.convertToAssets(pool.balanceOf(handler.users(u)));
        }
        // Never more than the virtual unit (one USDG) above what the pool has for suppliers.
        assertLe(claims, pool.totalAssets() + 1e6, "supplier claims");
        assertGe(pool.cash() + pool.totalDebt() + 1, pool.safetyReserve() + pool.claimableRevenue(), "reserves");
    }
}
