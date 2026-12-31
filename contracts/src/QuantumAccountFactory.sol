// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { Clones } from "@openzeppelin/contracts/proxy/Clones.sol";
import { LendingPool } from "./LendingPool.sol";
import { QuantumAccount } from "./QuantumAccount.sol";

/// @title Account factory
/// @notice Makes one two-key account per wallet, at an address known beforehand.
contract QuantumAccountFactory {
    address public immutable implementation;

    event AccountCreated(address indexed owner, address indexed account);

    constructor(LendingPool pool) {
        implementation = address(new QuantumAccount(pool));
    }

    /// @notice Address of a wallet's account, whether it exists yet or not. The first signature is made for it.
    function accountOf(address owner) public view returns (address) {
        return Clones.predictDeterministicAddress(implementation, bytes32(uint256(uint160(owner))));
    }

    /// @param recoveryDelay 0, or how long the wallet alone must wait to replace a lost key. With recovery on, a thief who
    ///        holds the wallet can start it too, so the owner must watch for it and cancel in time.
    function create(uint256 recoveryDelay, bytes calldata publicKey, bytes calldata signature)
        external
        returns (address account)
    {
        account = Clones.cloneDeterministic(implementation, bytes32(uint256(uint160(msg.sender))));
        QuantumAccount(account).initialize(msg.sender, recoveryDelay, publicKey, signature);
        emit AccountCreated(msg.sender, account);
    }
}
