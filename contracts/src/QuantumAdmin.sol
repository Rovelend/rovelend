// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { QuantumAuth } from "./QuantumAuth.sol";

/// @title Two-key administrator
/// @notice Holds the protocol's proposer role and treasury. Every call needs the admin wallet and its ML-DSA-65 key, and
///         parameter changes still wait in the timelock after that.
/// @dev The timelock, the guardian and X Layer itself are ordinary contracts and keys; this protects the admin only.
contract QuantumAdmin is QuantumAuth {
    bytes32 public constant EXECUTE_TYPEHASH = keccak256("Execute(address target,bytes32 dataHash,uint256 deadline)");

    event Executed(address indexed target, bytes data);

    error InvalidOwner();
    error InvalidTarget();

    constructor(address owner_) {
        if (owner_ == address(0)) revert InvalidOwner();
        owner = owner_;
    }

    /// @notice Links the key, once. Until then the contract can do nothing.
    function register(uint256 delay, bytes calldata publicKey, bytes calldata signature) external onlyOwner {
        _registerKey(delay, publicKey, signature);
    }

    function execute(
        address target,
        bytes calldata data,
        uint256 deadline,
        bytes calldata publicKey,
        bytes calldata signature
    ) external onlyOwner returns (bytes memory result) {
        if (target.code.length == 0 || target == address(this)) revert InvalidTarget();
        bytes32 action = keccak256(abi.encode(EXECUTE_TYPEHASH, target, keccak256(data), deadline));
        _authorize(action, deadline, publicKey, signature);
        bool ok;
        (ok, result) = target.call(data);
        if (!ok) {
            assembly {
                revert(add(result, 32), mload(result))
            }
        }
        emit Executed(target, data);
    }
}
