// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Prices consumed by the lending pool. Both functions revert when no safe price is available.
/// @dev Prices are the value of one whole collateral token in whole units of the debt asset, scaled to 1e18.
interface IRiskOracle {
    /// @notice Conservative price for actions that add risk: borrowing and withdrawing collateral against debt.
    function getBorrowPrice(address asset) external view returns (uint256 price);

    /// @notice Price for liquidations. Stays available when the two sources disagree.
    function getLiquidationPrice(address asset) external view returns (uint256 price);
}
