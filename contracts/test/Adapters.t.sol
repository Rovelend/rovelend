// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { Test } from "forge-std/Test.sol";
import { ChainlinkAdapter } from "../src/ChainlinkAdapter.sol";
import { UniV3TwapAdapter } from "../src/UniV3TwapAdapter.sol";
import { MockAggregator } from "../src/mocks/MockAggregator.sol";
import { MockERC20 } from "../src/mocks/MockERC20.sol";
import { MockOracle } from "../src/mocks/MockOracle.sol";
import { MockV3Pool } from "../src/mocks/MockV3Pool.sol";

contract AdaptersTest is Test {
    MockERC20 internal eth = new MockERC20("E", "E", 18);
    MockERC20 internal sol = new MockERC20("S", "S", 9);
    MockERC20 internal usd = new MockERC20("U", "U", 6);
    MockOracle internal stable = new MockOracle();
    MockAggregator internal feed;
    ChainlinkAdapter internal adapter;

    function setUp() public {
        vm.warp(1_800_000_000);
        feed = new MockAggregator(8, 1_600e8);
        adapter = new ChainlinkAdapter(address(eth), feed);
        stable.setPrice(address(usd), 1e18);
    }

    // ------------------------------------------------------------------ Chainlink

    function testChainlinkScalesTo18Decimals() public {
        (uint256 price, uint256 at) = adapter.getPrice(address(eth));
        assertEq(price, 1_600e18);
        assertEq(at, block.timestamp);
        MockAggregator feed18 = new MockAggregator(18, 5e18);
        (price,) = new ChainlinkAdapter(address(eth), feed18).getPrice(address(eth));
        assertEq(price, 5e18);
    }

    function testChainlinkRejectsBadAnswers() public {
        feed.set(0, block.timestamp);
        vm.expectRevert(abi.encodeWithSelector(ChainlinkAdapter.InvalidAnswer.selector, int256(0)));
        adapter.getPrice(address(eth));
        feed.set(-1, block.timestamp);
        vm.expectRevert(abi.encodeWithSelector(ChainlinkAdapter.InvalidAnswer.selector, int256(-1)));
        adapter.getPrice(address(eth));
    }

    function testChainlinkRejectsIncompleteRounds() public {
        feed.set(1e8, 0);
        vm.expectRevert(ChainlinkAdapter.IncompleteRound.selector);
        adapter.getPrice(address(eth));
        feed.set(1e8, block.timestamp + 1);
        vm.expectRevert(ChainlinkAdapter.IncompleteRound.selector);
        adapter.getPrice(address(eth));
        feed.set(1e8, block.timestamp);
        feed.setRounds(5, 4);
        vm.expectRevert(ChainlinkAdapter.IncompleteRound.selector);
        adapter.getPrice(address(eth));
    }

    function testChainlinkRejectsOtherAssetsAndBadConfig() public {
        vm.expectRevert(abi.encodeWithSelector(ChainlinkAdapter.UnknownAsset.selector, address(sol)));
        adapter.getPrice(address(sol));
        MockAggregator feed19 = new MockAggregator(19, 1);
        vm.expectRevert(ChainlinkAdapter.InvalidConfig.selector);
        new ChainlinkAdapter(address(eth), feed19);
        vm.expectRevert(ChainlinkAdapter.InvalidConfig.selector);
        new ChainlinkAdapter(address(0), feed);
    }

    // ------------------------------------------------------------------ TWAP

    /// @dev Expected values computed independently as 1.0001^tick * 10^(asset decimals - quote decimals).
    function testTwapBothTokenOrdersAndDecimals() public {
        // 1.0001^-202560 * 1e12 = 1597.2422835939
        MockV3Pool p0 = new MockV3Pool(address(eth), address(usd), -202_560);
        assertApproxEqRel(_twap(address(eth), p0), 1_597.2422835939e18, 1e8);
        MockV3Pool p1 = new MockV3Pool(address(usd), address(eth), 202_560);
        assertApproxEqRel(_twap(address(eth), p1), 1_597.2422835939e18, 1e8);
        // 9 decimals: 1.0001^-28070 * 1e3 = 60.3943537509
        MockV3Pool p2 = new MockV3Pool(address(sol), address(usd), -28_070);
        assertApproxEqRel(_twap(address(sol), p2), 60.3943537509e18, 1e9);
        // tick 0 with equal decimals is exactly one
        MockERC20 usd2 = new MockERC20("V", "V", 6);
        assertEq(_twap(address(usd2), new MockV3Pool(address(usd2), address(usd), 0)), 1e18);
    }

    function testTwapUsesStablecoinPrice() public {
        MockV3Pool p = new MockV3Pool(address(eth), address(usd), -202_560);
        uint256 atPeg = _twap(address(eth), p);
        stable.setPrice(address(usd), 0.9e18);
        assertApproxEqRel(_twap(address(eth), p), atPeg * 9 / 10, 1e6);
    }

    function testTwapRoundsNegativeTicksDown() public {
        MockV3Pool p = new MockV3Pool(address(eth), address(usd), -202_560);
        uint256 exact = _twap(address(eth), p);
        p.set(-202_560, -1);
        uint256 rounded = _twap(address(eth), p);
        p.set(-202_561, 0);
        assertLt(rounded, exact);
        assertEq(rounded, _twap(address(eth), p));
    }

    function testTwapRejectsStaleStablecoinFeed() public {
        UniV3TwapAdapter a = _adapter(address(eth), new MockV3Pool(address(eth), address(usd), -202_560));
        uint256 at = block.timestamp;
        vm.warp(at + 25 hours + 1);
        vm.expectRevert(abi.encodeWithSelector(UniV3TwapAdapter.StaleQuote.selector, at));
        a.getPrice(address(eth));
    }

    function testTwapConfigIsValidated() public {
        MockV3Pool p = new MockV3Pool(address(eth), address(usd), 0);
        vm.expectRevert(UniV3TwapAdapter.InvalidConfig.selector);
        new UniV3TwapAdapter(address(sol), p, stable, 25 hours, 30 minutes);
        vm.expectRevert(UniV3TwapAdapter.InvalidConfig.selector);
        new UniV3TwapAdapter(address(eth), p, stable, 25 hours, 1 minutes);
        UniV3TwapAdapter a = _adapter(address(eth), p);
        vm.expectRevert(abi.encodeWithSelector(UniV3TwapAdapter.UnknownAsset.selector, address(sol)));
        a.getPrice(address(sol));
    }

    function _adapter(address asset, MockV3Pool p) internal returns (UniV3TwapAdapter) {
        return new UniV3TwapAdapter(asset, p, stable, 25 hours, 30 minutes);
    }

    function _twap(address asset, MockV3Pool p) internal returns (uint256 price) {
        (price,) = _adapter(asset, p).getPrice(asset);
    }
}
