// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { TimelockController } from "@openzeppelin/contracts/governance/TimelockController.sol";
import { PoolBase } from "./PoolBase.sol";
import { QuantumBase, StandInVerifier } from "./QuantumBase.sol";
import { LendingPool } from "../src/LendingPool.sol";
import { QuantumAdmin } from "../src/QuantumAdmin.sol";
import { QuantumAuth } from "../src/QuantumAuth.sol";

contract QuantumAdminTest is PoolBase, QuantumBase {
    QuantumAdmin internal admin;
    TimelockController internal timelock;
    bytes internal key = _key(1);
    bytes internal none = new bytes(3_309);
    bytes internal lower = abi.encodeCall(LendingPool.setSupplyCap, (5e6));

    function setUp() public override {
        super.setUp();
        vm.etch(0x786C617965720000000000000000000000000100, address(new StandInVerifier()).code);
        admin = new QuantumAdmin(alice);
        address[] memory proposers = new address[](1);
        proposers[0] = address(admin);
        timelock = new TimelockController(48 hours, proposers, new address[](1), address(0));
        pool.transferOwnership(address(timelock));
        vm.prank(address(timelock));
        pool.acceptOwnership();
    }

    function _register() internal {
        bytes memory s = _registration(address(admin), alice, key, 0);
        vm.prank(alice);
        admin.register(0, key, s);
    }

    function _schedule() internal view returns (bytes memory) {
        return abi.encodeCall(TimelockController.schedule, (address(pool), 0, lower, 0, 0, 48 hours));
    }

    function _action(address target, bytes memory data) internal view returns (bytes32) {
        return keccak256(abi.encode(admin.EXECUTE_TYPEHASH(), target, keccak256(data), FOREVER));
    }

    function testParameterChangeNeedsBothKeysAndTheDelay() public {
        _register();
        bytes memory data = _schedule();
        bytes memory s = _signAction(admin, key, _action(address(timelock), data));
        vm.expectRevert(QuantumAuth.NotOwner.selector);
        admin.execute(address(timelock), data, FOREVER, key, s);
        vm.startPrank(alice);
        vm.expectRevert(QuantumAuth.InvalidSignature.selector);
        admin.execute(address(timelock), data, FOREVER, key, none);
        vm.expectRevert(QuantumAuth.InvalidSignature.selector);
        admin.execute(address(timelock), bytes.concat(data, hex"00"), FOREVER, key, s);
        vm.expectRevert(QuantumAuth.InvalidSignature.selector);
        admin.execute(address(pool), data, FOREVER, key, s);
        vm.expectRevert(); // the wallet has no role of its own
        timelock.schedule(address(pool), 0, lower, 0, 0, 48 hours);
        admin.execute(address(timelock), data, FOREVER, key, s);
        vm.expectRevert(QuantumAuth.InvalidSignature.selector);
        admin.execute(address(timelock), data, FOREVER, key, s);
        vm.stopPrank();

        vm.expectRevert();
        timelock.execute(address(pool), 0, lower, 0, 0);
        vm.warp(block.timestamp + 48 hours);
        timelock.execute(address(pool), 0, lower, 0, 0);
        assertEq(pool.supplyCap(), 5e6);
    }

    function testRegistersOnceAndOnlyForTheOwner() public {
        bytes memory s = _registration(address(admin), alice, key, 0);
        vm.expectRevert(QuantumAuth.NotOwner.selector);
        admin.register(0, key, s);
        vm.prank(alice);
        vm.expectRevert(QuantumAuth.NotRegistered.selector);
        admin.execute(address(timelock), "", FOREVER, key, none);
        _register();
        vm.prank(alice);
        vm.expectRevert(QuantumAuth.AlreadyRegistered.selector);
        admin.register(0, key, s);
        vm.expectRevert(QuantumAdmin.InvalidOwner.selector);
        new QuantumAdmin(address(0));
    }

    function testPassesErrorsOnAndRefusesEmptyTargets() public {
        _register();
        bytes memory data = abi.encodeCall(LendingPool.setSupplyCap, (1));
        bytes memory s = _signAction(admin, key, _action(address(pool), data));
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSignature("OwnableUnauthorizedAccount(address)", address(admin)));
        admin.execute(address(pool), data, FOREVER, key, s);
        vm.expectRevert(QuantumAdmin.InvalidTarget.selector);
        admin.execute(bob, data, FOREVER, key, s);
        vm.expectRevert(QuantumAdmin.InvalidTarget.selector);
        admin.execute(address(admin), data, FOREVER, key, s);
        vm.stopPrank();
    }

    function testMovesTreasuryFunds() public {
        _register();
        usdg.mint(address(admin), 9e6);
        bytes memory data = abi.encodeCall(usdg.transfer, (bob, 9e6));
        bytes memory s = _signAction(admin, key, _action(address(usdg), data));
        uint256 before = usdg.balanceOf(bob);
        vm.prank(alice);
        admin.execute(address(usdg), data, FOREVER, key, s);
        assertEq(usdg.balanceOf(bob) - before, 9e6);
    }
}
