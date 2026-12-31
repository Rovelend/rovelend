// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { SafeERC20 } from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import { TickMath } from "@uniswap/v4-core/src/libraries/TickMath.sol";
import { LendingPool } from "./LendingPool.sol";
import { IUniswapV3PoolActions } from "./interfaces/IUniswapV3PoolActions.sol";

/// @title Liquidation executor
/// @notice Liquidates one position in one transaction: borrows the stablecoin from a Uniswap V3 pool, liquidates, sells the
///         collateral, pays the loan back and sends the profit to a fixed treasury. Reverts unless the profit is enough.
/// @dev A tool for the keeper, not part of the protocol: the lending pool gives it no special rights. It keeps no money
///      between calls, so a stolen operator key can waste gas but cannot take funds.
contract LiquidationExecutor {
    using SafeERC20 for IERC20;

    error NotOperator();
    error NotTreasury();
    error InvalidConfig();
    error InvalidRoute();
    error UnexpectedCallback();
    error InsufficientProfit(uint256 profit, uint256 minimum);

    struct Order {
        address account;
        address asset;
        /// @dev Also the amount borrowed, so it must be available in the flash pool.
        uint256 maxRepay;
        uint256 minProfit;
        /// @dev Must hold the stablecoin and must not be part of the route: a pool is locked while it lends.
        IUniswapV3PoolActions flashPool;
        /// @dev Pools to sell the collateral through, in order. The last one must pay out the stablecoin.
        IUniswapV3PoolActions[] route;
    }

    LendingPool public immutable lendingPool;
    IERC20 public immutable stableAsset;
    address public immutable treasury;
    address public operator;

    /// @dev Pool whose callback is expected now, zero between calls.
    address private _activePool;

    event LiquidationExecuted(
        address indexed account, address indexed asset, uint256 repaid, uint256 seized, uint256 profit
    );
    event OperatorSet(address indexed previousOperator, address indexed newOperator);

    constructor(LendingPool lendingPool_, address treasury_, address operator_) {
        if (address(lendingPool_) == address(0) || treasury_ == address(0)) revert InvalidConfig();
        lendingPool = lendingPool_;
        stableAsset = lendingPool_.stableAsset();
        treasury = treasury_;
        operator = operator_;
        emit OperatorSet(address(0), operator_);
    }

    /// @notice Replaces the keeper key. Zero switches the executor off.
    function setOperator(address newOperator) external {
        if (msg.sender != treasury) revert NotTreasury();
        emit OperatorSet(operator, newOperator);
        operator = newOperator;
    }

    /// @notice Sends any token left here to the treasury. Anyone can call.
    function sweep(IERC20 token) external {
        if (_activePool != address(0)) revert UnexpectedCallback();
        token.safeTransfer(treasury, token.balanceOf(address(this)));
    }

    function execute(Order calldata order) external returns (uint256 profit) {
        if (msg.sender != operator) revert NotOperator();
        if (_activePool != address(0)) revert UnexpectedCallback();
        uint256 balanceBefore = stableAsset.balanceOf(address(this));

        bool stableIsToken0 = order.flashPool.token0() == address(stableAsset);
        if (!stableIsToken0 && order.flashPool.token1() != address(stableAsset)) revert InvalidRoute();
        _activePool = address(order.flashPool);
        order.flashPool
            .flash(
                address(this),
                stableIsToken0 ? order.maxRepay : 0,
                stableIsToken0 ? 0 : order.maxRepay,
                abi.encode(order, stableIsToken0)
            );
        _activePool = address(0);

        uint256 balanceAfter = stableAsset.balanceOf(address(this));
        profit = balanceAfter > balanceBefore ? balanceAfter - balanceBefore : 0;
        if (profit < order.minProfit) revert InsufficientProfit(profit, order.minProfit);
        if (balanceAfter > 0) stableAsset.safeTransfer(treasury, balanceAfter);
    }

    function uniswapV3FlashCallback(uint256 fee0, uint256 fee1, bytes calldata data) external {
        if (msg.sender != _activePool) revert UnexpectedCallback();
        (Order memory order, bool stableIsToken0) = abi.decode(data, (Order, bool));
        uint256 balanceBefore = stableAsset.balanceOf(address(this)) - order.maxRepay;

        stableAsset.forceApprove(address(lendingPool), order.maxRepay);
        (uint256 repaid, uint256 seized) = lendingPool.liquidate(order.account, order.asset, order.maxRepay, 0);
        stableAsset.forceApprove(address(lendingPool), 0);
        _sell(order.asset, seized, order.route);

        uint256 owed = order.maxRepay + (stableIsToken0 ? fee0 : fee1);
        uint256 available = stableAsset.balanceOf(address(this)) - balanceBefore;
        if (available < owed + order.minProfit) {
            revert InsufficientProfit(available > owed ? available - owed : 0, order.minProfit);
        }
        stableAsset.safeTransfer(address(order.flashPool), owed);
        emit LiquidationExecuted(order.account, order.asset, repaid, seized, available - owed);
    }

    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata data) external {
        if (msg.sender != _activePool) revert UnexpectedCallback();
        uint256 amount = uint256(amount0Delta > 0 ? amount0Delta : amount1Delta);
        IERC20(abi.decode(data, (address))).safeTransfer(msg.sender, amount);
    }

    /// @dev No price limit per swap: the profit check covers the whole route, or nothing happens at all.
    function _sell(address tokenIn, uint256 amountIn, IUniswapV3PoolActions[] memory route) private {
        address flashPool = _activePool;
        for (uint256 i; i < route.length && amountIn > 0; ++i) {
            if (address(route[i]) == flashPool) revert InvalidRoute();
            _activePool = address(route[i]);
            (tokenIn, amountIn) = _swap(route[i], tokenIn, amountIn);
        }
        _activePool = flashPool;
        if (tokenIn != address(stableAsset) && amountIn > 0) revert InvalidRoute();
    }

    function _swap(IUniswapV3PoolActions pool, address tokenIn, uint256 amountIn)
        private
        returns (address tokenOut, uint256 amountOut)
    {
        bool zeroForOne = tokenIn == pool.token0();
        tokenOut = zeroForOne ? pool.token1() : pool.token0();
        if (!zeroForOne && tokenIn != pool.token1()) revert InvalidRoute();
        uint160 limit = zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        (int256 amount0, int256 amount1) =
            pool.swap(address(this), zeroForOne, int256(amountIn), limit, abi.encode(tokenIn));
        amountOut = uint256(-(zeroForOne ? amount1 : amount0));
    }
}
