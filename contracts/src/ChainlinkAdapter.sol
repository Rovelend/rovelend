// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { IAggregatorV3 } from "./interfaces/IAggregatorV3.sol";
import { IPriceOracle } from "./interfaces/IPriceOracle.sol";

/// @title Chainlink adapter
/// @notice Exposes one Chainlink USD feed as an 18-decimal price for one asset. Has no owner and no settings.
/// @dev Staleness limits depend on the action, so they are enforced by the consumer.
contract ChainlinkAdapter is IPriceOracle {
    error InvalidConfig();
    error UnknownAsset(address asset);
    error InvalidAnswer(int256 answer);
    error IncompleteRound();

    address public immutable asset;
    IAggregatorV3 public immutable feed;
    uint256 public immutable scale;

    constructor(address asset_, IAggregatorV3 feed_) {
        if (asset_ == address(0) || address(feed_) == address(0)) revert InvalidConfig();
        uint8 feedDecimals = feed_.decimals();
        if (feedDecimals > 18) revert InvalidConfig();
        asset = asset_;
        feed = feed_;
        scale = 10 ** (18 - feedDecimals);
    }

    /// @inheritdoc IPriceOracle
    function getPrice(address asset_) external view returns (uint256 price, uint256 updatedAt) {
        if (asset_ != asset) revert UnknownAsset(asset_);
        uint80 roundId;
        int256 answer;
        uint80 answeredInRound;
        (roundId, answer,, updatedAt, answeredInRound) = feed.latestRoundData();
        if (answer <= 0) revert InvalidAnswer(answer);
        // answeredInRound is deprecated by Chainlink; the consumer's staleness limit is the check that matters.
        if (updatedAt == 0 || updatedAt > block.timestamp || answeredInRound < roundId) revert IncompleteRound();
        price = uint256(answer) * scale;
    }
}
