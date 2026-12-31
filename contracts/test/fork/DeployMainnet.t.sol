// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";
import { TimelockController } from "@openzeppelin/contracts/governance/TimelockController.sol";
import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { Test } from "forge-std/Test.sol";
import { DeployMainnet } from "../../script/DeployMainnet.s.sol";
import { XLayer } from "../../script/XLayer.sol";
import { QuantumAdmin } from "../../src/QuantumAdmin.sol";
import { QuantumBase, StandInVerifier } from "../QuantumBase.sol";
import { LendingPool } from "../../src/LendingPool.sol";

/// @notice The mainnet script's own code against real X Layer contracts, on a local fork.
contract DeployMainnetForkTest is Test, DeployMainnet, QuantumBase {
    address internal adminWallet = makeAddr("admin");
    bytes internal key = _key(1);
    address internal guardian = makeAddr("guardian");

    function setUp() public {
        string memory url = vm.envOr("XLAYER_RPC_URL", string("https://rpc.xlayer.tech"));
        uint256 blockNumber = vm.envOr("XLAYER_FORK_BLOCK", uint256(0));
        blockNumber == 0 ? vm.createSelectFork(url) : vm.createSelectFork(url, blockNumber);
    }

    function testFork_launchDeployment() public {
        XLayer.Market[] memory m = XLayer.launchMarkets();
        _checkTokens(m);
        QuantumAdmin admin = new QuantumAdmin(adminWallet);
        vm.etch(admin.ML_DSA_65(), address(new StandInVerifier()).code);
        Roles memory r = Roles(address(this), address(admin), guardian, address(0));
        (Deployment memory d, TimelockController timelock,) = _deployAndHandOver(r, m);
        _check(r, d, timelock);

        // Nothing is left for the deployer, neither directly nor through the timelock.
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, address(this)));
        d.pool.setSupplyCap(0);
        bytes memory raise = abi.encodeCall(LendingPool.setSupplyCap, (100_000e6));
        vm.expectRevert();
        timelock.schedule(address(d.pool), 0, raise, 0, 0, 48 hours);

        // The admin needs both keys and has to wait 48 hours.
        bytes memory registration = _registration(address(admin), adminWallet, key, 0);
        vm.prank(adminWallet);
        admin.register(0, key, registration);
        _propose(admin, timelock, address(d.pool), raise, 48 hours - 1, false);
        _propose(admin, timelock, address(d.pool), raise, 48 hours, true);
        vm.expectRevert();
        timelock.execute(address(d.pool), 0, raise, 0, 0);

        address user = makeAddr("user");
        deal(XLayer.USDG, user, 60_000e6);
        vm.startPrank(user);
        IERC20(XLayer.USDG).approve(address(d.pool), type(uint256).max);
        vm.expectRevert(LendingPool.CapExceeded.selector);
        d.pool.supply(50_000e6 + 1, user);
        d.pool.supply(50_000e6, user);
        vm.stopPrank();

        for (uint256 i; i < m.length; ++i) {
            uint256 amount = m[i].collateralCap;
            vm.prank(m[i].twapPool);
            IERC20(m[i].asset).transfer(user, amount);
            vm.startPrank(user);
            IERC20(m[i].asset).approve(address(d.pool), amount);
            d.pool.depositCollateral(m[i].asset, amount);
            vm.expectRevert(LendingPool.CapExceeded.selector);
            d.pool.borrow(m[i].asset, uint256(m[i].debtCeiling) + 1e6, user);
            // Fails with InsufficientCollateral if the collateral cap is too small to reach the ceiling.
            d.pool.borrow(m[i].asset, m[i].debtCeiling, user);
            vm.stopPrank();
        }

        vm.warp(block.timestamp + 48 hours);
        timelock.execute(address(d.pool), 0, raise, 0, 0);
        assertEq(d.pool.supplyCap(), 100_000e6);
    }

    function _propose(
        QuantumAdmin admin,
        TimelockController timelock,
        address target,
        bytes memory call,
        uint256 delay,
        bool works
    ) internal {
        bytes memory data = abi.encodeCall(TimelockController.schedule, (target, 0, call, 0, 0, delay));
        bytes32 action = keccak256(abi.encode(admin.EXECUTE_TYPEHASH(), address(timelock), keccak256(data), FOREVER));
        bytes memory s = _signAction(admin, key, action);
        vm.prank(adminWallet);
        if (!works) vm.expectRevert();
        admin.execute(address(timelock), data, FOREVER, key, s);
    }
}
