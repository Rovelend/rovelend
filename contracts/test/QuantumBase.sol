// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { QuantumAuth } from "../src/QuantumAuth.sol";

/// @dev Stands in for X Layer's precompile, which Foundry's EVM lacks: a signature is good when it starts with
///      keccak256(public key, message). keeper/test/live/quantum.test.ts uses real signatures and the real precompile.
contract StandInVerifier {
    fallback(bytes calldata input) external returns (bytes memory) {
        if (input.length != 5_293) return abi.encode(uint256(0));
        bool good = bytes32(input[1_952:1_984]) == keccak256(abi.encodePacked(input[:1_952], input[5_261:]));
        return abi.encode(good ? uint256(1) : uint256(0));
    }
}

abstract contract QuantumBase {
    uint256 internal constant FOREVER = type(uint256).max;

    function _key(uint256 seed) internal pure returns (bytes memory k) {
        k = new bytes(1_952);
        assembly {
            mstore(add(k, 32), seed)
        }
    }

    function _sign(bytes memory k, bytes32 digest) internal pure returns (bytes memory s) {
        s = new bytes(3_309);
        bytes32 head = keccak256(abi.encodePacked(k, digest));
        assembly {
            mstore(add(s, 32), head)
        }
    }

    /// @dev Built here, not read from the contract, because an account does not exist before its first signature.
    function _registration(address target, address owner, bytes memory k, uint256 delay)
        internal
        view
        returns (bytes memory)
    {
        bytes32 action = keccak256(abi.encode(keccak256("Register(uint256 recoveryDelay)"), delay));
        return _sign(
            k,
            keccak256(
                abi.encode(
                    keccak256("Rovelend Quantum v1"), block.chainid, target, owner, keccak256(k), uint256(0), action
                )
            )
        );
    }

    function _signAction(QuantumAuth target, bytes memory k, bytes32 action) internal view returns (bytes memory) {
        return _sign(k, target.digestOf(keccak256(k), action));
    }
}
