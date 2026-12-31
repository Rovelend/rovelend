// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @dev Test only. Placed at an account's address in a read-only call, so that several steps run as that account.
contract QuantumDriver {
    struct Call {
        address target;
        bytes data;
    }

    struct Result {
        bool ok;
        bytes data;
        uint256 gasUsed;
    }

    function run(Call[] calldata calls) external returns (Result[] memory results) {
        results = new Result[](calls.length);
        for (uint256 i; i < calls.length; ++i) {
            uint256 before = gasleft();
            (results[i].ok, results[i].data) = calls[i].target.call(calls[i].data);
            results[i].gasUsed = before - gasleft();
        }
    }
}
