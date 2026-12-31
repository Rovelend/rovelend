// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { Script } from "forge-std/Script.sol";
import { LiquidationExecutor } from "../src/LiquidationExecutor.sol";
import { MockAggregator } from "../src/mocks/MockAggregator.sol";
import { ProtocolDeployment } from "./ProtocolDeployment.sol";
import { XLayer } from "./XLayer.sol";

/// @notice Deploys everything to a local anvil fork of X Layer for the keeper's end-to-end test.
/// @dev Refuses to run on a real network. The deployer is also guardian, operator and treasury.
contract DeployFork is Script, ProtocolDeployment {
    error LocalForkOnly();

    function run(string calldata path) external {
        if (block.chainid != 31337) revert LocalForkOnly();
        uint256 startBlock = block.number;
        vm.startBroadcast();
        (, address deployer,) = vm.readCallers();
        Deployment memory d = _deployXLayer(deployer, deployer);
        LiquidationExecutor executor = new LiquidationExecutor(d.pool, deployer, deployer);
        MockAggregator mockFeed = new MockAggregator(8, 1e8);
        vm.stopBroadcast();

        XLayer.Market[] memory m = XLayer.markets();
        string[] memory names = new string[](m.length);
        address[] memory assets = new address[](m.length);
        for (uint256 i; i < m.length; ++i) {
            names[i] = m[i].symbol;
            assets[i] = m[i].asset;
        }
        string memory o = "o";
        vm.serializeAddress(o, "pool", address(d.pool));
        vm.serializeAddress(o, "router", address(d.router));
        vm.serializeAddress(o, "revenueRouter", address(d.revenueRouter));
        vm.serializeAddress(o, "executor", address(executor));
        vm.serializeAddress(o, "mockFeed", address(mockFeed));
        vm.serializeString(o, "symbols", names);
        vm.serializeAddress(o, "assets", assets);
        vm.writeJson(vm.serializeUint(o, "startBlock", startBlock), path);
    }
}
