// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { IAggregatorV3 } from "../interfaces/IAggregatorV3.sol";

/// @notice Test Chainlink feed. Also used as the sequencer uptime feed.
contract MockAggregator is IAggregatorV3 {
    uint8 public immutable decimals;
    uint80 public roundId = 1;
    uint80 public answeredInRound = 1;
    int256 public answer;
    uint256 public startedAt;
    uint256 public updatedAt;

    constructor(uint8 decimals_, int256 answer_) {
        decimals = decimals_;
        set(answer_, block.timestamp);
    }

    function set(int256 answer_, uint256 timestamp) public {
        answer = answer_;
        startedAt = timestamp;
        updatedAt = timestamp;
    }

    function setRounds(uint80 roundId_, uint80 answeredInRound_) external {
        roundId = roundId_;
        answeredInRound = answeredInRound_;
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        return (roundId, answer, startedAt, updatedAt, answeredInRound);
    }
}
