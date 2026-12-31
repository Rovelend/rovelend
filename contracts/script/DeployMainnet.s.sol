// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { Ownable2Step } from "@openzeppelin/contracts/access/Ownable2Step.sol";
import { TimelockController } from "@openzeppelin/contracts/governance/TimelockController.sol";
import { IERC20Metadata } from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import { Script } from "forge-std/Script.sol";
import { console2 } from "forge-std/console2.sol";
import { LiquidationExecutor } from "../src/LiquidationExecutor.sol";
import { QuantumAccountFactory } from "../src/QuantumAccountFactory.sol";
import { QuantumAdmin } from "../src/QuantumAdmin.sol";
import { ProtocolDeployment } from "./ProtocolDeployment.sol";
import { XLayer } from "./XLayer.sol";

/// @notice Deploys the protocol to X Layer with launch limits and hands every right to a 48 hour timelock.
/// @dev The deployer keeps nothing, unless it is also one of the roles below. Without --broadcast this only simulates.
///      ROVE_ADMIN    wallet of the two-key administrator, which proposes timelock operations and receives liquidation
///                    profit. It can do nothing until this wallet links an ML-DSA-65 key with register().
///      ROVE_GUARDIAN may pause and lower limits at once
///      ROVE_OPERATOR hot key of the liquidation bot; may be left out
contract DeployMainnet is Script, ProtocolDeployment {
    error WrongChain();
    error WrongToken(address token);
    error MissingAddress();
    error HandoverIncomplete();

    struct Roles {
        address deployer;
        address admin;
        address guardian;
        address operator;
    }

    function run() external {
        if (block.chainid != 196) revert WrongChain();
        Roles memory r;
        address adminWallet = vm.envAddress("ROVE_ADMIN");
        r.guardian = vm.envAddress("ROVE_GUARDIAN");
        r.operator = vm.envOr("ROVE_OPERATOR", address(0));

        XLayer.Market[] memory m = XLayer.launchMarkets();
        _checkTokens(m);
        uint256 startBlock = block.number;

        vm.startBroadcast();
        (, r.deployer,) = vm.readCallers();
        r.admin = address(new QuantumAdmin(adminWallet));
        (Deployment memory d, TimelockController timelock, LiquidationExecutor executor) = _deployAndHandOver(r, m);
        address factory = address(new QuantumAccountFactory(d.pool));
        vm.stopBroadcast();

        _check(r, d, timelock);
        vm.serializeAddress("o", "quantumAdmin", r.admin);
        vm.serializeAddress("o", "accountFactory", factory);
        _write(d, timelock, executor, m, startBlock);
        console2.log("NEXT: link the ML-DSA-65 key to the administrator. Until then nobody can change parameters.");
    }

    function _deployAndHandOver(Roles memory r, XLayer.Market[] memory m)
        internal
        returns (Deployment memory d, TimelockController timelock, LiquidationExecutor executor)
    {
        if (r.admin == address(0) || r.guardian == address(0)) revert MissingAddress();
        d = _deployXLayer(r.deployer, r.guardian, m);
        d.pool.setSupplyCap(XLayer.LAUNCH_SUPPLY_CAP);
        executor = new LiquidationExecutor(d.pool, r.admin, r.operator);

        // The timelock starts without a delay so that it can accept ownership now; the same batch sets the 48 hours.
        address[] memory proposers = new address[](2);
        (proposers[0], proposers[1]) = (r.admin, r.deployer);
        address[] memory executors = new address[](1); // address(0): anyone may execute what is due
        timelock = new TimelockController(0, proposers, executors, r.deployer);
        address[] memory targets = new address[](4);
        (targets[0], targets[1], targets[2], targets[3]) =
        (address(d.pool), address(d.router), address(d.revenueRouter), address(timelock));
        bytes[] memory calls = new bytes[](4);
        for (uint256 i; i < 3; ++i) {
            Ownable2Step(targets[i]).transferOwnership(address(timelock));
            calls[i] = abi.encodeCall(Ownable2Step.acceptOwnership, ());
        }
        calls[3] = abi.encodeCall(TimelockController.updateDelay, (XLayer.TIMELOCK_DELAY));
        timelock.scheduleBatch(targets, new uint256[](4), calls, 0, 0, 0);
        timelock.executeBatch(targets, new uint256[](4), calls, 0, 0);

        if (r.deployer != r.admin) {
            timelock.renounceRole(timelock.PROPOSER_ROLE(), r.deployer);
            timelock.renounceRole(timelock.CANCELLER_ROLE(), r.deployer);
        }
        timelock.renounceRole(timelock.DEFAULT_ADMIN_ROLE(), r.deployer);
    }

    function _check(Roles memory r, Deployment memory d, TimelockController timelock) internal view {
        address owner = address(timelock);
        bool ok = d.pool.owner() == owner && d.router.owner() == owner && d.revenueRouter.owner() == owner
            && timelock.getMinDelay() == XLayer.TIMELOCK_DELAY && timelock.hasRole(timelock.PROPOSER_ROLE(), r.admin)
            && !timelock.hasRole(timelock.DEFAULT_ADMIN_ROLE(), r.deployer)
            && (r.deployer == r.admin || !timelock.hasRole(timelock.PROPOSER_ROLE(), r.deployer))
            && d.pool.supplyCap() == XLayer.LAUNCH_SUPPLY_CAP && d.pool.guardian() == r.guardian;
        if (!ok) revert HandoverIncomplete();
    }

    function _checkTokens(XLayer.Market[] memory m) internal view {
        if (IERC20Metadata(XLayer.USDG).decimals() != 6) revert WrongToken(XLayer.USDG);
        for (uint256 i; i < m.length; ++i) {
            if (IERC20Metadata(m[i].asset).decimals() != m[i].decimals) revert WrongToken(m[i].asset);
        }
    }

    function _write(
        Deployment memory d,
        TimelockController timelock,
        LiquidationExecutor executor,
        XLayer.Market[] memory m,
        uint256 startBlock
    ) internal {
        string[] memory names = new string[](m.length);
        for (uint256 i; i < m.length; ++i) {
            names[i] = m[i].symbol;
        }
        string memory o = "o";
        vm.serializeAddress(o, "pool", address(d.pool));
        vm.serializeAddress(o, "router", address(d.router));
        vm.serializeAddress(o, "revenueRouter", address(d.revenueRouter));
        vm.serializeAddress(o, "timelock", address(timelock));
        vm.serializeAddress(o, "executor", address(executor));
        vm.serializeString(o, "symbols", names);
        vm.serializeUint(o, "chainId", block.chainid);
        vm.writeJson(vm.serializeUint(o, "startBlock", startBlock), "../keeper/deployments/xlayer-raw.json");
    }
}
