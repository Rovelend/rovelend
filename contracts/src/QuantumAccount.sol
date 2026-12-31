// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { SafeERC20 } from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import { Math } from "@openzeppelin/contracts/utils/math/Math.sol";
import { ReentrancyGuard } from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import { LendingPool } from "./LendingPool.sol";
import { QuantumAuth } from "./QuantumAuth.sol";

/// @title Two-key lending account
/// @notice Holds one user's deposit, collateral and debt in the lending pool. Money comes in with the wallet alone, so
///         that a position can be saved quickly. Money goes out only with the wallet and the ML-DSA-65 key together.
/// @dev A minimal clone made by QuantumAccountFactory. No upgrade, no admin. Liquidation in the pool works as usual.
contract QuantumAccount is QuantumAuth, ReentrancyGuard {
    using SafeERC20 for IERC20;

    bytes32 public constant WITHDRAW_TYPEHASH =
        keccak256("Withdraw(uint256 shares,uint256 minAssets,address receiver,uint256 deadline)");
    bytes32 public constant BORROW_TYPEHASH =
        keccak256("Borrow(address asset,uint256 amount,address receiver,uint256 deadline)");
    bytes32 public constant WITHDRAW_COLLATERAL_TYPEHASH =
        keccak256("WithdrawCollateral(address asset,uint256 amount,address receiver,uint256 deadline)");
    bytes32 public constant SWEEP_TYPEHASH = keccak256("Sweep(address token,address receiver,uint256 deadline)");

    LendingPool public immutable pool;
    IERC20 public immutable stable;
    address public immutable factory;

    event Supplied(uint256 assets, uint256 shares);
    event Withdrawn(address indexed receiver, uint256 assets, uint256 shares);
    event CollateralDeposited(address indexed asset, uint256 amount);
    event CollateralWithdrawn(address indexed asset, address indexed receiver, uint256 amount);
    event Borrowed(address indexed asset, address indexed receiver, uint256 amount);
    event Repaid(address indexed asset, uint256 amount);
    event Swept(address indexed token, address indexed receiver, uint256 amount);

    error NotFactory();
    error AlreadyInitialized();
    error InvalidReceiver();
    error ZeroAmount();
    error SlippageExceeded(uint256 assets, uint256 minimum);

    /// @dev Runs once for the implementation; clones read the immutables from its code.
    constructor(LendingPool pool_) {
        pool = pool_;
        stable = IERC20(address(pool_.stableAsset()));
        factory = msg.sender;
    }

    function initialize(address owner_, uint256 delay, bytes calldata publicKey, bytes calldata signature) external {
        if (msg.sender != factory) revert NotFactory();
        if (owner != address(0)) revert AlreadyInitialized();
        owner = owner_;
        _registerKey(delay, publicKey, signature);
    }

    // ------------------------------------------------------------------ in: the wallet alone

    function supply(uint256 assets) external onlyOwner nonReentrant returns (uint256 shares) {
        _pull(stable, assets);
        shares = pool.supply(assets, address(this));
        emit Supplied(assets, shares);
    }

    function depositCollateral(address asset, uint256 amount) external onlyOwner nonReentrant {
        _pull(IERC20(asset), amount);
        pool.depositCollateral(asset, amount);
        emit CollateralDeposited(asset, amount);
    }

    /// @notice Repays up to `amount`, never more than the debt. Pass type(uint256).max to repay everything.
    function repay(address asset, uint256 amount) external onlyOwner nonReentrant returns (uint256 repaid) {
        pool.accrueInterest();
        repaid = Math.min(amount, pool.debtOf(address(this), asset));
        if (repaid == 0) revert ZeroAmount();
        _pull(stable, repaid);
        repaid = pool.repay(address(this), asset, repaid);
        emit Repaid(asset, repaid);
    }

    // ------------------------------------------------------------------ out: the wallet and the key

    /// @notice Redeems pool shares and pays the receiver named in the signature.
    function withdraw(
        uint256 shares,
        uint256 minAssets,
        address receiver,
        uint256 deadline,
        bytes calldata publicKey,
        bytes calldata signature
    ) external onlyOwner nonReentrant returns (uint256 assets) {
        _checkReceiver(receiver);
        bytes32 action = keccak256(abi.encode(WITHDRAW_TYPEHASH, shares, minAssets, receiver, deadline));
        _authorize(action, deadline, publicKey, signature);
        assets = pool.redeem(shares, receiver);
        if (assets < minAssets) revert SlippageExceeded(assets, minAssets);
        emit Withdrawn(receiver, assets, shares);
    }

    function borrow(
        address asset,
        uint256 amount,
        address receiver,
        uint256 deadline,
        bytes calldata publicKey,
        bytes calldata signature
    ) external onlyOwner nonReentrant {
        _checkReceiver(receiver);
        bytes32 action = keccak256(abi.encode(BORROW_TYPEHASH, asset, amount, receiver, deadline));
        _authorize(action, deadline, publicKey, signature);
        pool.borrow(asset, amount, receiver);
        emit Borrowed(asset, receiver, amount);
    }

    function withdrawCollateral(
        address asset,
        uint256 amount,
        address receiver,
        uint256 deadline,
        bytes calldata publicKey,
        bytes calldata signature
    ) external onlyOwner nonReentrant {
        _checkReceiver(receiver);
        bytes32 action = keccak256(abi.encode(WITHDRAW_COLLATERAL_TYPEHASH, asset, amount, receiver, deadline));
        _authorize(action, deadline, publicKey, signature);
        pool.withdrawCollateral(asset, amount);
        IERC20(asset).safeTransfer(receiver, amount);
        emit CollateralWithdrawn(asset, receiver, amount);
    }

    /// @notice Sends out the whole balance of a token that was sent here directly. Works for pool shares too.
    function sweep(IERC20 token, address receiver, uint256 deadline, bytes calldata publicKey, bytes calldata signature)
        external
        onlyOwner
        nonReentrant
        returns (uint256 amount)
    {
        _checkReceiver(receiver);
        _authorize(keccak256(abi.encode(SWEEP_TYPEHASH, token, receiver, deadline)), deadline, publicKey, signature);
        amount = token.balanceOf(address(this));
        if (amount == 0) revert ZeroAmount();
        token.safeTransfer(receiver, amount);
        emit Swept(address(token), receiver, amount);
    }

    // ------------------------------------------------------------------ internal

    function _pull(IERC20 token, uint256 amount) private {
        if (amount == 0) revert ZeroAmount();
        token.safeTransferFrom(msg.sender, address(this), amount);
        token.forceApprove(address(pool), amount);
    }

    function _checkReceiver(address receiver) private view {
        if (receiver == address(0) || receiver == address(this) || receiver == address(pool)) revert InvalidReceiver();
    }
}
