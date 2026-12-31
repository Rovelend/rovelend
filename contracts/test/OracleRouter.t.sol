// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { Test } from "forge-std/Test.sol";
import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";
import { OracleRouter } from "../src/OracleRouter.sol";
import { IPriceOracle } from "../src/interfaces/IPriceOracle.sol";
import { MockAggregator } from "../src/mocks/MockAggregator.sol";
import { MockOracle } from "../src/mocks/MockOracle.sol";

contract OracleRouterTest is Test {
    OracleRouter internal router;
    MockOracle internal primary;
    MockOracle internal secondary;
    MockOracle internal stableOracle;
    MockAggregator internal sequencer;
    address internal asset = makeAddr("asset");
    address internal equity = makeAddr("equity");
    address internal usdg = makeAddr("usdg");

    function setUp() public {
        vm.warp(1_798_632_000); // Wednesday 30 December 2026, 12:00 UTC
        primary = new MockOracle();
        secondary = new MockOracle();
        stableOracle = new MockOracle();
        sequencer = new MockAggregator(0, 0);
        sequencer.set(0, block.timestamp - 30 days);
        router = new OracleRouter(address(this), sequencer, usdg, stableOracle, 25 hours);
        router.configure(asset, _config(25 hours, 25 hours, 1_000, false));
        router.configure(equity, _config(6 hours, 25 hours, 300, true));
        stableOracle.setPrice(usdg, 1e18);
        _set(asset, 1e18, 1e18);
        _set(equity, 700e18, 700e18);
    }

    // ------------------------------------------------------------------ kept from the original code

    function testUsesConservativePrice() public {
        _set(asset, 1.05e18, 1e18);
        assertEq(router.getBorrowPrice(asset), 1e18);
        _set(asset, 1e18, 1.05e18);
        assertEq(router.getBorrowPrice(asset), 1e18);
    }

    function testRejectsExcessiveDeviation() public {
        _set(asset, 1.2e18, 1e18);
        vm.expectRevert(
            abi.encodeWithSelector(OracleRouter.ExcessiveDeviation.selector, asset, uint256(1.2e18), uint256(1e18))
        );
        router.getBorrowPrice(asset);
    }

    function testRejectsStaleObservation() public {
        uint256 observedAt = block.timestamp;
        vm.warp(observedAt + 25 hours);
        stableOracle.setPrice(usdg, 1e18);
        router.getBorrowPrice(asset);
        vm.warp(observedAt + 25 hours + 1);
        bytes memory stale = abi.encodeWithSelector(OracleRouter.StalePrice.selector, asset, observedAt);
        vm.expectRevert(stale);
        router.getBorrowPrice(asset);
        vm.expectRevert(stale);
        router.getLiquidationPrice(asset);
    }

    // ------------------------------------------------------------------ two levels

    function testLiquidationIgnoresDeviationAndBrokenSecondary() public {
        _set(asset, 0.5e18, 1e18);
        assertEq(router.getLiquidationPrice(asset), 0.5e18);
        secondary.setObservation(asset, 0, 0);
        assertEq(router.getLiquidationPrice(asset), 0.5e18);
        vm.expectRevert(abi.encodeWithSelector(OracleRouter.InvalidPrice.selector, asset));
        router.getBorrowPrice(asset);
    }

    function testStaleSecondaryBlocksBorrowing() public {
        secondary.setObservation(asset, 1e18, block.timestamp - 25 hours - 1);
        vm.expectRevert(abi.encodeWithSelector(OracleRouter.StalePrice.selector, asset, block.timestamp - 25 hours - 1));
        router.getBorrowPrice(asset);
    }

    function testFutureTimestampRejected() public {
        primary.setObservation(asset, 1e18, block.timestamp + 1);
        vm.expectRevert(abi.encodeWithSelector(OracleRouter.StalePrice.selector, asset, block.timestamp + 1));
        router.getLiquidationPrice(asset);
    }

    function testUnknownAssetRejected() public {
        address other = makeAddr("other");
        vm.expectRevert(abi.encodeWithSelector(OracleRouter.AssetNotConfigured.selector, other));
        router.getBorrowPrice(other);
        vm.expectRevert(abi.encodeWithSelector(OracleRouter.AssetNotConfigured.selector, other));
        router.getLiquidationPrice(other);
    }

    // ------------------------------------------------------------------ equities

    function testEquityStalenessIsStricterForBorrowing() public {
        vm.warp(block.timestamp + 6 hours + 1);
        vm.expectRevert(abi.encodeWithSelector(OracleRouter.StalePrice.selector, equity, block.timestamp - 6 hours - 1));
        router.getBorrowPrice(equity);
        assertEq(router.getLiquidationPrice(equity), 700e18);
    }

    function testEquityWeekendWindow() public {
        uint256 saturday = 1_798_848_000; // Saturday 2 January 2027, 00:00 UTC
        assertFalse(router.isEquityWeekend(saturday - 1));
        assertTrue(router.isEquityWeekend(saturday));
        assertTrue(router.isEquityWeekend(saturday + 1 days));
        assertTrue(router.isEquityWeekend(saturday + 2 days + 1 hours - 1));
        assertFalse(router.isEquityWeekend(saturday + 2 days + 1 hours));

        vm.warp(saturday + 12 hours);
        stableOracle.setPrice(usdg, 1e18);
        _set(equity, 700e18, 700e18);
        _set(asset, 1e18, 1e18);
        vm.expectRevert(abi.encodeWithSelector(OracleRouter.MarketClosed.selector, equity));
        router.getBorrowPrice(equity);
        assertEq(router.getLiquidationPrice(equity), 700e18);
        assertEq(router.getBorrowPrice(asset), 1e18);
    }

    // ------------------------------------------------------------------ sequencer

    function testSequencerDownStopsAllPrices() public {
        sequencer.set(1, block.timestamp - 10 days);
        _expectBoth(abi.encodeWithSelector(OracleRouter.SequencerDown.selector));
    }

    function testSequencerUninitialisedStopsAllPrices() public {
        sequencer.set(0, 0);
        _expectBoth(abi.encodeWithSelector(OracleRouter.SequencerDown.selector));
    }

    function testSequencerGracePeriod() public {
        uint256 up = block.timestamp;
        sequencer.set(0, up);
        _expectBoth(abi.encodeWithSelector(OracleRouter.SequencerGracePeriod.selector, up));
        vm.warp(up + 1 hours);
        _expectBoth(abi.encodeWithSelector(OracleRouter.SequencerGracePeriod.selector, up));
        vm.warp(up + 1 hours + 1);
        assertEq(router.getLiquidationPrice(asset), 1e18);
        assertEq(router.getBorrowPrice(asset), 1e18);
    }

    // ------------------------------------------------------------------ debt asset

    function testDebtAssetAbovePegLowersPricesBelowPegDoesNot() public {
        stableOracle.setPrice(usdg, 1.25e18);
        assertEq(router.getLiquidationPrice(asset), 0.8e18);
        assertEq(router.getBorrowPrice(asset), 0.8e18);
        stableOracle.setPrice(usdg, 0.8e18);
        assertEq(router.getLiquidationPrice(asset), 1e18);
    }

    function testStaleDebtAssetPriceStopsAllPrices() public {
        uint256 at = block.timestamp - 25 hours - 1;
        stableOracle.setObservation(usdg, 1e18, at);
        _expectBoth(abi.encodeWithSelector(OracleRouter.StalePrice.selector, usdg, at));
    }

    // ------------------------------------------------------------------ administration

    function testConfigurationIsValidated() public {
        OracleRouter.OracleConfig memory c = _config(25 hours, 25 hours, 1_000, false);
        c.secondary = IPriceOracle(address(0));
        _rejected(c);
        c.secondary = primary;
        _rejected(c);
        _rejected(_config(0, 25 hours, 1_000, false));
        _rejected(_config(25 hours, 6 hours, 1_000, false));
        _rejected(_config(25 hours, 2 days + 1, 1_000, false));
        _rejected(_config(25 hours, 25 hours, 0, false));
        _rejected(_config(25 hours, 25 hours, 2_001, false));
        vm.expectRevert(OracleRouter.InvalidConfig.selector);
        router.configureDebtAsset(stableOracle, 0);
        vm.expectRevert(OracleRouter.RenounceDisabled.selector);
        router.renounceOwnership();
    }

    function testOnlyOwnerConfigures() public {
        address bob = makeAddr("bob");
        vm.startPrank(bob);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, bob));
        router.configure(asset, _config(25 hours, 25 hours, 1_000, false));
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, bob));
        router.configureDebtAsset(stableOracle, 1 hours);
        vm.stopPrank();
    }

    function testFuzzBorrowPriceNeverAboveEitherSource(uint256 a, uint256 b, uint256 stable) public {
        a = bound(a, 1e6, 1e24);
        b = bound(b, a * 92 / 100, a * 109 / 100);
        _set(asset, a, b);
        stableOracle.setPrice(usdg, bound(stable, 0.5e18, 2e18));
        uint256 price = router.getBorrowPrice(asset);
        assertLe(price, a);
        assertLe(price, b);
        assertLe(price, router.getLiquidationPrice(asset));
    }

    // ------------------------------------------------------------------ helpers

    function _config(uint32 borrowAge, uint32 liquidationAge, uint16 deviation, bool hours_)
        internal
        view
        returns (OracleRouter.OracleConfig memory)
    {
        return OracleRouter.OracleConfig(primary, secondary, borrowAge, liquidationAge, deviation, hours_);
    }

    function _set(address a, uint256 first, uint256 second) internal {
        primary.setPrice(a, first);
        secondary.setPrice(a, second);
    }

    function _rejected(OracleRouter.OracleConfig memory c) internal {
        vm.expectRevert(OracleRouter.InvalidConfig.selector);
        router.configure(asset, c);
    }

    function _expectBoth(bytes memory reason) internal {
        vm.expectRevert(reason);
        router.getBorrowPrice(asset);
        vm.expectRevert(reason);
        router.getLiquidationPrice(asset);
    }
}
