// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { Test } from "forge-std/Test.sol";
import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";
import { RevenueRouter } from "../src/RevenueRouter.sol";
import { IXenoBuyback, IXenoHook } from "../src/interfaces/IXenoBuyback.sol";
import { MockERC20 } from "../src/mocks/MockERC20.sol";

contract FakeHook is IXenoHook {
    mapping(address => address) public quoteOf;

    function set(address token, address quote) external {
        quoteOf[token] = quote;
    }

    function launchOf(address token) external view returns (Launch memory l) {
        l.quote = quoteOf[token];
    }
}

contract FakeModule is IXenoBuyback {
    address public immutable token;
    IXenoHook public immutable hook;

    constructor(address token_, IXenoHook hook_) {
        token = token_;
        hook = hook_;
    }
}

contract RevenueRouterTest is Test {
    MockERC20 internal usdg = new MockERC20("U", "U", 6);
    FakeHook internal hook = new FakeHook();
    RevenueRouter internal router = new RevenueRouter(usdg, hook, address(this));
    address internal token = makeAddr("token");
    FakeModule internal module = new FakeModule(token, hook);

    function testHoldsRevenueUntilTargetIsSetThenForwards() public {
        usdg.mint(address(router), 100e6);
        vm.expectRevert(RevenueRouter.TargetNotSet.selector);
        router.forward();
        hook.set(token, address(usdg));
        router.setTarget(address(module), token);
        vm.prank(makeAddr("anyone"));
        assertEq(router.forward(), 100e6);
        assertEq(usdg.balanceOf(address(module)), 100e6);
        assertEq(router.totalForwarded(), 100e6);
        vm.expectRevert(RevenueRouter.NothingToForward.selector);
        router.forward();
    }

    function testTargetCanBeSetOnlyOnceAndOnlyByOwner() public {
        hook.set(token, address(usdg));
        address bob = makeAddr("bob");
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, bob));
        router.setTarget(address(module), token);
        router.setTarget(address(module), token);
        vm.expectRevert(RevenueRouter.TargetAlreadySet.selector);
        router.setTarget(address(module), token);
    }

    function testOwnershipCannotBeRenounced() public {
        vm.expectRevert(RevenueRouter.RenounceDisabled.selector);
        router.renounceOwnership();
    }

    function testWrongTargetsRejected() public {
        _rejected(makeAddr("wallet"), token);
        _rejected(address(module), makeAddr("other token"));
        _rejected(address(module), token); // pair is not the revenue asset
        FakeHook otherHook = new FakeHook();
        otherHook.set(token, address(usdg));
        _rejected(address(new FakeModule(token, otherHook)), token);
    }

    function _rejected(address target, address token_) internal {
        vm.expectRevert(RevenueRouter.InvalidTarget.selector);
        router.setTarget(target, token_);
    }
}
