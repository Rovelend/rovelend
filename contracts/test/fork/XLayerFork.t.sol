// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { Test, console2 } from "forge-std/Test.sol";
import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { IERC20Metadata } from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import { ProtocolDeployment } from "../../script/ProtocolDeployment.sol";
import { XLayer } from "../../script/XLayer.sol";
import { LendingPool } from "../../src/LendingPool.sol";
import { LiquidationExecutor } from "../../src/LiquidationExecutor.sol";
import { OracleRouter } from "../../src/OracleRouter.sol";
import { RevenueRouter } from "../../src/RevenueRouter.sol";
import { IAggregatorV3 } from "../../src/interfaces/IAggregatorV3.sol";
import { IUniswapV3PoolActions } from "../../src/interfaces/IUniswapV3PoolActions.sol";
import { IPriceOracle } from "../../src/interfaces/IPriceOracle.sol";

interface IPadFactory {
    struct LaunchParams {
        string name;
        string symbol;
        string metadataURI;
        address quote;
        uint24 feePpm;
        uint24 padFeePpm;
        uint256 target;
        address payout;
        uint256 openingBuy;
        uint256 minOpeningTokens;
        bytes32 salt;
        uint16 guardSeconds;
        uint16 holderBps;
        bool unlistedPair;
        bytes payoutData;
    }

    function launch(LaunchParams calldata p) external payable returns (address token);
    function predictToken(address, bytes32, string calldata, string calldata, address, uint16)
        external
        view
        returns (address);
    function quotes(address) external view returns (bool enabled, bool listed, uint8 decimals, uint256 target);
}

interface IBuybackBurn {
    function step() external returns (uint256 spent, uint256 burned);
}

/// @notice Runs the whole protocol against the real X Layer tokens, feeds, pools and Xeno contracts on a local fork.
/// @dev Nothing is sent to the chain. Uses the latest block, so equity checks depend on whether the market is open.
contract XLayerForkTest is Test, ProtocolDeployment {
    LendingPool internal pool;
    OracleRouter internal router;
    RevenueRouter internal revenueRouter;
    IERC20 internal usdg = IERC20(XLayer.USDG);

    address internal lender = makeAddr("lender");
    address internal borrower = makeAddr("borrower");
    address internal liquidator = makeAddr("liquidator");

    function setUp() public {
        string memory rpc = vm.envOr("XLAYER_RPC_URL", string("https://rpc.xlayer.tech"));
        uint256 forkBlock = vm.envOr("XLAYER_FORK_BLOCK", uint256(0)); // set it to reuse cached state
        forkBlock == 0 ? vm.createSelectFork(rpc) : vm.createSelectFork(rpc, forkBlock);
        assertEq(block.chainid, 196);

        Deployment memory d = _deployXLayer(address(this), address(0));
        (pool, router, revenueRouter) = (d.pool, d.router, d.revenueRouter);

        deal(XLayer.USDG, lender, 1_000_000e6);
        deal(XLayer.USDG, liquidator, 1_000_000e6);
        deal(XLayer.USDG, borrower, 100_000e6);
        address[3] memory users = [lender, borrower, liquidator];
        for (uint256 i; i < 3; ++i) {
            vm.prank(users[i]);
            usdg.approve(address(pool), type(uint256).max);
        }
        vm.prank(lender);
        pool.supply(500_000e6, lender);
    }

    /// @dev Every token matches its configured symbol and decimals, and both price sources agree.
    function testFork_tokensAndPrices() public view {
        XLayer.Market[] memory m = XLayer.markets();
        for (uint256 i; i < m.length; ++i) {
            assertEq(IERC20Metadata(m[i].asset).symbol(), m[i].symbol);
            assertEq(IERC20Metadata(m[i].asset).decimals(), m[i].decimals);
            (IPriceOracle primary, IPriceOracle secondary,,,,) = router.configs(m[i].asset);
            (uint256 a, uint256 at) = primary.getPrice(m[i].asset);
            (uint256 b,) = secondary.getPrice(m[i].asset);
            console2.log(m[i].symbol, a / 1e14, b / 1e14, block.timestamp - at);
            if (!m[i].equity || _equityOpen(at)) {
                assertApproxEqRel(a, b, uint256(m[i].maxDeviationBps) * 1e14, m[i].symbol);
                assertLe(router.getBorrowPrice(m[i].asset), a);
            }
        }
    }

    /// @dev Deposit, borrow, interest, repayment, liquidation and exit in every market.
    function testFork_fullCycleInEveryMarket() public {
        XLayer.Market[] memory m = XLayer.markets();
        for (uint256 i; i < m.length; ++i) {
            (IPriceOracle primary,,,,,) = router.configs(m[i].asset);
            (, uint256 at) = primary.getPrice(m[i].asset);
            if (m[i].equity && !_equityOpen(at)) {
                console2.log("market closed, skipped", m[i].symbol);
                continue;
            }
            uint256 snapshot = vm.snapshotState();
            _cycle(m[i]);
            vm.revertToState(snapshot);
        }
    }

    function _cycle(XLayer.Market memory m) internal {
        uint256 amount = m.collateralCap / 10;
        // Real tokens from the real pool, through the token's own transfer function.
        vm.prank(m.twapPool);
        IERC20(m.asset).transfer(borrower, amount);

        vm.startPrank(borrower);
        IERC20(m.asset).approve(address(pool), amount);
        pool.depositCollateral(m.asset, amount);
        uint256 limit = amount * router.getBorrowPrice(m.asset) / 10 ** m.decimals / 1e12 * m.ltvBps / 10_000;
        vm.expectRevert(LendingPool.InsufficientCollateral.selector);
        pool.borrow(m.asset, limit + 1e6, borrower);
        pool.borrow(m.asset, limit - 1e6, borrower);
        assertGt(pool.healthFactor(borrower, m.asset), 1e18);
        pool.repay(borrower, m.asset, limit / 10);
        vm.stopPrank();

        // The feed drops by half; the pool keeps its old average, so only liquidations go on.
        (uint80 r, int256 answer, uint256 s, uint256 u, uint80 ar) = IAggregatorV3(m.feed).latestRoundData();
        vm.mockCall(m.feed, abi.encodeCall(IAggregatorV3.latestRoundData, ()), abi.encode(r, answer / 2, s, u, ar));
        vm.prank(borrower);
        vm.expectPartialRevert(OracleRouter.ExcessiveDeviation.selector);
        pool.borrow(m.asset, 1e6, borrower);
        vm.prank(liquidator);
        (uint256 repaid, uint256 seized) = pool.liquidate(borrower, m.asset, type(uint256).max, 0);
        assertGt(repaid, 0);
        assertEq(IERC20(m.asset).balanceOf(liquidator), seized);
        assertEq(pool.debtOf(borrower, m.asset), 0);

        (uint128 left,) = pool.positions(borrower, m.asset);
        if (left > 0) {
            vm.prank(borrower);
            pool.withdrawCollateral(m.asset, left);
        }
        assertEq(IERC20(m.asset).balanceOf(address(pool)), 0);
        vm.mockCall(m.feed, abi.encodeCall(IAggregatorV3.latestRoundData, ()), abi.encode(r, answer, s, u, ar));
    }

    /// @dev The executor liquidates with borrowed money in every market and pays the profit to the treasury.
    function testFork_executorLiquidatesEveryMarketWithoutCapital() public {
        address treasury = makeAddr("treasury");
        address operator = makeAddr("operator");
        LiquidationExecutor executor = new LiquidationExecutor(pool, treasury, operator);
        XLayer.Market[] memory m = XLayer.markets();
        for (uint256 i; i < m.length; ++i) {
            (IPriceOracle primary,,,,,) = router.configs(m[i].asset);
            (, uint256 at) = primary.getPrice(m[i].asset);
            if (m[i].equity && !_equityOpen(at)) continue;
            uint256 snapshot = vm.snapshotState();
            LiquidationExecutor.Order memory order = _underwater(m[i]);

            order.minProfit = type(uint128).max;
            vm.prank(operator);
            vm.expectPartialRevert(LiquidationExecutor.InsufficientProfit.selector);
            executor.execute(order);

            order.minProfit = 1e6;
            vm.expectRevert(LiquidationExecutor.NotOperator.selector);
            executor.execute(order);

            uint256 debtBefore = pool.debtOf(borrower, m[i].asset);
            vm.prank(operator);
            uint256 profit = executor.execute(order);
            console2.log(m[i].symbol, "debt / profit (USDG 1e6)", debtBefore, profit);
            assertEq(usdg.balanceOf(treasury), profit);
            assertGe(profit, 1e6);
            assertLt(pool.debtOf(borrower, m[i].asset), debtBefore);
            assertEq(usdg.balanceOf(address(executor)), 0);
            assertEq(IERC20(m[i].asset).balanceOf(address(executor)), 0);
            assertEq(usdg.allowance(address(executor), address(pool)), 0);
            vm.clearMockedCalls();
            vm.revertToState(snapshot);
        }
    }

    function testFork_executorRejectsForeignCallbacksAndBadRoutes() public {
        address treasury = makeAddr("treasury");
        LiquidationExecutor executor = new LiquidationExecutor(pool, treasury, address(this));
        vm.expectRevert(LiquidationExecutor.UnexpectedCallback.selector);
        executor.uniswapV3FlashCallback(0, 0, "");
        vm.expectRevert(LiquidationExecutor.UnexpectedCallback.selector);
        executor.uniswapV3SwapCallback(1, 0, abi.encode(XLayer.USDG));
        vm.expectRevert(LiquidationExecutor.NotTreasury.selector);
        executor.setOperator(borrower);

        LiquidationExecutor.Order memory order = _underwater(XLayer.markets()[1]);
        IUniswapV3PoolActions[] memory good = order.route;
        order.route = new IUniswapV3PoolActions[](0);
        vm.expectRevert(LiquidationExecutor.InvalidRoute.selector);
        executor.execute(order);
        order.route = good;
        order.flashPool = good[0];
        vm.expectRevert(LiquidationExecutor.InvalidRoute.selector);
        executor.execute(order);

        deal(XLayer.USDG, address(executor), 5e6);
        executor.sweep(usdg);
        assertEq(usdg.balanceOf(treasury), 5e6);
        vm.prank(treasury);
        executor.setOperator(address(0));
        vm.expectRevert(LiquidationExecutor.NotOperator.selector);
        executor.execute(order);
    }

    /// @dev A position of a twentieth of the cap at full LTV, then a price drop to a health factor of about 0.9.
    function _underwater(XLayer.Market memory m) internal returns (LiquidationExecutor.Order memory order) {
        uint256 amount = m.collateralCap / 20;
        vm.prank(m.twapPool);
        IERC20(m.asset).transfer(borrower, amount);
        vm.startPrank(borrower);
        IERC20(m.asset).approve(address(pool), amount);
        pool.depositCollateral(m.asset, amount);
        uint256 debt = amount * router.getBorrowPrice(m.asset) / 10 ** m.decimals / 1e12 * m.ltvBps / 10_000 - 1e6;
        pool.borrow(m.asset, debt, borrower);
        vm.stopPrank();
        (uint80 r, int256 answer, uint256 s, uint256 u, uint80 ar) = IAggregatorV3(m.feed).latestRoundData();
        int256 crashed = answer * int256(uint256(m.ltvBps)) / int256(uint256(m.thresholdBps)) * 9 / 10;
        vm.mockCall(m.feed, abi.encodeCall(IAggregatorV3.latestRoundData, ()), abi.encode(r, crashed, s, u, ar));

        order.account = borrower;
        order.asset = m.asset;
        order.maxRepay = debt + 1e6;
        IUniswapV3PoolActions market = IUniswapV3PoolActions(m.twapPool);
        bool direct = market.token0() == XLayer.USDG || market.token1() == XLayer.USDG;
        order.route = new IUniswapV3PoolActions[](direct ? 1 : 2);
        order.route[0] = market;
        if (!direct) order.route[1] = IUniswapV3PoolActions(XLayer.USDG_USDC_POOL);
        // A pool cannot lend and trade at once, so two-step routes borrow from the xETH pool.
        order.flashPool = IUniswapV3PoolActions(direct ? XLayer.USDG_USDC_POOL : XLayer.markets()[1].twapPool);
    }

    /// @dev Launches a token on the real Xeno contracts with a USDG pair and the buyback module as payout, then burns with
    ///      protocol revenue and creator fees. The module is a copy of Xeno's own published code, made here because the
    ///      address of the factory that makes such copies is not in Xeno's documentation.
    function testFork_revenueBurnsTokenThroughXeno() public {
        IPadFactory factory = IPadFactory(XLayer.XENO_FACTORY);
        (bool enabled,,, uint256 target) = factory.quotes(XLayer.USDG);
        assertTrue(enabled, "USDG pair closed");
        address token = factory.predictToken(address(this), 0, "Fork Test", "FORK", XLayer.USDG, 0);

        address module = makeAddr("module");
        vm.etch(
            module,
            abi.encodePacked(
                hex"363d3d373d3d3d363d73",
                address(0x5ce34faaa0d66d4433078ED657dC02836005d4b5),
                hex"5af43d82803e903d91602b57fd5bf3",
                uint256(uint160(token))
            )
        );

        deal(XLayer.USDG, address(this), 80e6);
        usdg.approve(address(factory), 80e6);
        address launched = factory.launch(
            IPadFactory.LaunchParams(
                "Fork Test", "FORK", "", XLayer.USDG, 30_000, 10_000, target, module, 80e6, 0, 0, 0, 0, false, ""
            )
        );
        assertEq(launched, token);
        assertEq(IERC20(token).totalSupply(), 1_000_000_000e18);
        revenueRouter.setTarget(module, token);

        // Creator fees alone: 2 % of the 80 USDG opening buy.
        address dead = 0x000000000000000000000000000000000000dEaD;
        uint256 burnedBefore = IERC20(token).balanceOf(dead); // the launch itself leaves rounding dust there
        assertLt(burnedBefore, 1e18);
        (uint256 spent, uint256 burned) = IBuybackBurn(module).step();
        assertApproxEqAbs(spent, 1.6e6, 2);
        assertGt(burned, 0);
        assertEq(IERC20(token).balanceOf(dead), burnedBefore + burned);

        // Protocol revenue from real interest, sent through the router.
        XLayer.Market memory weth = XLayer.markets()[1];
        vm.prank(weth.twapPool);
        IERC20(weth.asset).transfer(borrower, 100e18);
        vm.startPrank(borrower);
        IERC20(weth.asset).approve(address(pool), 100e18);
        pool.depositCollateral(weth.asset, 100e18);
        pool.borrow(weth.asset, 80_000e6, borrower);
        vm.stopPrank();
        vm.warp(block.timestamp + 30 days);
        uint256 claimed = pool.claimRevenue();
        assertGt(claimed, 0);
        assertEq(revenueRouter.forward(), claimed);
        assertEq(usdg.balanceOf(module), claimed);

        burnedBefore = IERC20(token).balanceOf(dead);
        (spent, burned) = IBuybackBurn(module).step();
        console2.log("revenue claimed / spent in one step (USDG 1e6)", claimed, spent);
        assertGt(spent, 0);
        assertLe(spent, claimed + 1e6);
        assertEq(IERC20(token).balanceOf(dead), burnedBefore + burned);
    }

    function _equityOpen(uint256 updatedAt) internal view returns (bool) {
        return
            !router.isEquityWeekend(block.timestamp)
                && block.timestamp - updatedAt <= XLayer.EQUITY_BORROW_MAX_STALENESS;
    }
}
