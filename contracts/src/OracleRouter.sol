// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";
import { Ownable2Step } from "@openzeppelin/contracts/access/Ownable2Step.sol";
import { Math } from "@openzeppelin/contracts/utils/math/Math.sol";
import { IAggregatorV3 } from "./interfaces/IAggregatorV3.sol";
import { IPriceOracle } from "./interfaces/IPriceOracle.sol";
import { IRiskOracle } from "./interfaces/IRiskOracle.sol";

/// @title Oracle router
/// @notice Turns two USD sources per collateral into the prices the pool may act on.
/// @dev Based on earlier MIT code, see LICENSE. Two levels of strictness:
///      - Borrow price: both sources must be fresh and agree; the lower one is used.
///      - Liquidation price: the primary source alone. A time-weighted secondary lags in a crash, so requiring agreement
///        would stop liquidations exactly when lenders need them.
contract OracleRouter is IRiskOracle, Ownable2Step {
    error InvalidConfig();
    error InvalidPrice(address asset);
    error AssetNotConfigured(address asset);
    error StalePrice(address asset, uint256 updatedAt);
    error ExcessiveDeviation(address asset, uint256 primaryPrice, uint256 secondaryPrice);
    error SequencerDown();
    error SequencerGracePeriod(uint256 upSince);
    error MarketClosed(address asset);
    error RenounceDisabled();

    struct OracleConfig {
        IPriceOracle primary;
        IPriceOracle secondary;
        uint32 borrowMaxStaleness;
        uint32 liquidationMaxStaleness;
        uint16 maxDeviationBps;
        /// @dev True for feeds that follow US equity hours and do not publish at weekends.
        bool equityHours;
    }

    uint256 private constant WAD = 1e18;
    uint256 private constant BPS = 10_000;
    uint256 public constant SEQUENCER_GRACE_PERIOD = 1 hours;
    uint16 public constant MAX_DEVIATION_BPS = 2_000;
    uint32 public constant MAX_STALENESS = 2 days;

    IAggregatorV3 public immutable sequencerUptimeFeed;
    address public immutable debtAsset;

    IPriceOracle public debtAssetOracle;
    uint32 public debtAssetMaxStaleness;
    mapping(address asset => OracleConfig) public configs;

    event OracleConfigured(
        address indexed asset,
        address indexed primary,
        address indexed secondary,
        uint32 borrowMaxStaleness,
        uint32 liquidationMaxStaleness,
        uint16 maxDeviationBps,
        bool equityHours
    );
    event DebtAssetOracleConfigured(address indexed previousOracle, address indexed newOracle, uint32 maxStaleness);

    constructor(
        address initialOwner,
        IAggregatorV3 sequencerUptimeFeed_,
        address debtAsset_,
        IPriceOracle debtAssetOracle_,
        uint32 debtAssetMaxStaleness_
    ) Ownable(initialOwner) {
        if (address(sequencerUptimeFeed_) == address(0) || debtAsset_ == address(0)) {
            revert InvalidConfig();
        }
        sequencerUptimeFeed = sequencerUptimeFeed_;
        debtAsset = debtAsset_;
        _configureDebtAsset(debtAssetOracle_, debtAssetMaxStaleness_);
    }

    // ------------------------------------------------------------------ administration

    function configure(address asset, OracleConfig calldata config) external onlyOwner {
        if (
            asset == address(0) || address(config.primary) == address(0) || address(config.secondary) == address(0)
                || config.primary == config.secondary || config.borrowMaxStaleness == 0
                || config.borrowMaxStaleness > config.liquidationMaxStaleness
                || config.liquidationMaxStaleness > MAX_STALENESS || config.maxDeviationBps == 0
                || config.maxDeviationBps > MAX_DEVIATION_BPS
        ) revert InvalidConfig();
        configs[asset] = config;
        emit OracleConfigured(
            asset,
            address(config.primary),
            address(config.secondary),
            config.borrowMaxStaleness,
            config.liquidationMaxStaleness,
            config.maxDeviationBps,
            config.equityHours
        );
    }

    function configureDebtAsset(IPriceOracle newOracle, uint32 maxStaleness) external onlyOwner {
        _configureDebtAsset(newOracle, maxStaleness);
    }

    /// @dev Without an owner a broken feed could never be replaced.
    function renounceOwnership() public pure override {
        revert RenounceDisabled();
    }

    function _configureDebtAsset(IPriceOracle newOracle, uint32 maxStaleness) private {
        if (address(newOracle) == address(0) || maxStaleness == 0 || maxStaleness > MAX_STALENESS) {
            revert InvalidConfig();
        }
        emit DebtAssetOracleConfigured(address(debtAssetOracle), address(newOracle), maxStaleness);
        debtAssetOracle = newOracle;
        debtAssetMaxStaleness = maxStaleness;
    }

    // ------------------------------------------------------------------ prices

    /// @inheritdoc IRiskOracle
    function getBorrowPrice(address asset) external view returns (uint256) {
        _requireSequencerUp();
        OracleConfig memory config = _configOf(asset);
        if (config.equityHours && isEquityWeekend(block.timestamp)) revert MarketClosed(asset);

        uint256 primaryPrice = _read(config.primary, asset, config.borrowMaxStaleness);
        uint256 secondaryPrice = _read(config.secondary, asset, config.borrowMaxStaleness);
        (uint256 low, uint256 high) =
            primaryPrice < secondaryPrice ? (primaryPrice, secondaryPrice) : (secondaryPrice, primaryPrice);
        if ((high - low) * BPS > low * config.maxDeviationBps) {
            revert ExcessiveDeviation(asset, primaryPrice, secondaryPrice);
        }
        return _inDebtAsset(asset, low);
    }

    /// @inheritdoc IRiskOracle
    function getLiquidationPrice(address asset) external view returns (uint256) {
        _requireSequencerUp();
        OracleConfig memory config = _configOf(asset);
        return _inDebtAsset(asset, _read(config.primary, asset, config.liquidationMaxStaleness));
    }

    /// @notice True from Saturday 00:00 to Monday 01:00 UTC. Covers the weekly close of US equities (Friday 20:00 to
    ///         Sunday 20:00 New York time) in both summer and winter time. Holidays are left to the staleness limit.
    function isEquityWeekend(uint256 timestamp) public pure returns (bool) {
        uint256 day = (timestamp / 1 days + 4) % 7; // 0 = Sunday; 1 January 1970 was a Thursday
        return day == 6 || day == 0 || (day == 1 && timestamp % 1 days < 1 hours);
    }

    // ------------------------------------------------------------------ inside

    function _configOf(address asset) private view returns (OracleConfig memory config) {
        config = configs[asset];
        if (address(config.primary) == address(0)) revert AssetNotConfigured(asset);
    }

    function _read(IPriceOracle source, address asset, uint256 maxStaleness) private view returns (uint256 price) {
        uint256 updatedAt;
        (price, updatedAt) = source.getPrice(asset);
        if (price == 0) revert InvalidPrice(asset);
        if (updatedAt > block.timestamp || block.timestamp - updatedAt > maxStaleness) {
            revert StalePrice(asset, updatedAt);
        }
    }

    /// @dev Debt is never valued below one dollar per unit: a debt asset above its peg counts in full, one below does not
    ///      make borrowers look healthier.
    function _inDebtAsset(address asset, uint256 usdPrice) private view returns (uint256 price) {
        uint256 debtPrice = _read(debtAssetOracle, debtAsset, debtAssetMaxStaleness);
        price = debtPrice > WAD ? Math.mulDiv(usdPrice, WAD, debtPrice) : usdPrice;
        if (price == 0) revert InvalidPrice(asset);
    }

    function _requireSequencerUp() private view {
        (, int256 answer, uint256 startedAt,,) = sequencerUptimeFeed.latestRoundData();
        // 0 means up. startedAt is when the status last changed; zero means the round is not initialised.
        if (answer != 0 || startedAt == 0 || startedAt > block.timestamp) revert SequencerDown();
        if (block.timestamp - startedAt <= SEQUENCER_GRACE_PERIOD) revert SequencerGracePeriod(startedAt);
    }
}
