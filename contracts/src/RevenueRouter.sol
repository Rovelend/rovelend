// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";
import { Ownable2Step } from "@openzeppelin/contracts/access/Ownable2Step.sol";
import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { SafeERC20 } from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import { IXenoBuyback, IXenoHook } from "./interfaces/IXenoBuyback.sol";

/// @title Revenue router
/// @notice Holds the buyback part of protocol revenue until the protocol token exists, then passes it on to that token's
///         Xeno buyback module, which buys the token and sends it to a dead address.
/// @dev The owner can choose the module once and can do nothing else. Nobody can take the money out another way.
contract RevenueRouter is Ownable2Step {
    using SafeERC20 for IERC20;

    error InvalidTarget();
    error TargetAlreadySet();
    error TargetNotSet();
    error NothingToForward();
    error RenounceDisabled();

    IERC20 public immutable revenueAsset;
    /// @notice Xeno's launch hook. Modules that belong to another hook are refused.
    IXenoHook public immutable xenoHook;
    address public target;
    address public protocolToken;
    uint256 public totalForwarded;

    event TargetSet(address indexed target, address indexed protocolToken);
    event RevenueForwarded(address indexed target, uint256 amount);

    constructor(IERC20 revenueAsset_, IXenoHook xenoHook_, address initialOwner) Ownable(initialOwner) {
        if (address(revenueAsset_) == address(0) || address(xenoHook_) == address(0)) revert InvalidTarget();
        revenueAsset = revenueAsset_;
        xenoHook = xenoHook_;
    }

    /// @notice Final. The checks catch mistakes: a module of another token, or one whose pair is not the revenue asset and
    ///         which would pass the money to the token's creator instead of burning. They do not prove what code the
    ///         module runs; compare it with Xeno's published module before the timelock call.
    function setTarget(address target_, address protocolToken_) external onlyOwner {
        if (target != address(0)) revert TargetAlreadySet();
        if (target_.code.length == 0 || protocolToken_ == address(0)) revert InvalidTarget();
        IXenoBuyback module = IXenoBuyback(target_);
        if (module.hook() != xenoHook || module.token() != protocolToken_) revert InvalidTarget();
        if (xenoHook.launchOf(protocolToken_).quote != address(revenueAsset)) revert InvalidTarget();
        target = target_;
        protocolToken = protocolToken_;
        emit TargetSet(target_, protocolToken_);
    }

    /// @dev Without an owner before the target is set, the revenue would be locked here for good.
    function renounceOwnership() public pure override {
        revert RenounceDisabled();
    }

    /// @notice Sends everything held here to the buyback module. Anyone can call.
    function forward() external returns (uint256 amount) {
        if (target == address(0)) revert TargetNotSet();
        amount = revenueAsset.balanceOf(address(this));
        if (amount == 0) revert NothingToForward();
        totalForwarded += amount;
        revenueAsset.safeTransfer(target, amount);
        emit RevenueForwarded(target, amount);
    }
}
