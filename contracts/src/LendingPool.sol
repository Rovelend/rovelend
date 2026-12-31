// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";
import { Ownable2Step } from "@openzeppelin/contracts/access/Ownable2Step.sol";
import { ERC20 } from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { IERC20Metadata } from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import { SafeERC20 } from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import { Pausable } from "@openzeppelin/contracts/utils/Pausable.sol";
import { ReentrancyGuard } from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import { Math } from "@openzeppelin/contracts/utils/math/Math.sol";
import { SafeCast } from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import { InterestRateModel } from "./InterestRateModel.sol";
import { IRiskOracle } from "./interfaces/IRiskOracle.sol";

/// @title Lending pool
/// @notice Lends one stablecoin against isolated collateral positions. Suppliers hold interest-bearing ERC-20 shares.
/// @dev Based on earlier MIT code, see LICENSE. The owner is meant to be a timelock. Fee-on-transfer and rebasing tokens
///      are not supported. View functions use the last stored borrow index; call accrueInterest() first for exact values.
contract LendingPool is ERC20, Ownable2Step, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;
    using SafeCast for uint256;

    uint256 public constant WAD = 1e18;
    uint256 public constant BPS = 10_000;
    uint256 public constant YEAR = 365 days;

    /// @notice Share of a position's debt that one liquidation may repay in the ordinary case.
    uint256 public constant CLOSE_FACTOR_BPS = 5_000;
    /// @notice Below this health factor the whole debt may be repaid at once.
    uint256 public constant FULL_CLOSE_HEALTH_FACTOR = 0.95e18;
    /// @notice Debts up to this many whole units may be repaid at once, so that no uneconomic remainder is left.
    uint256 public constant FULL_CLOSE_DEBT_UNITS = 1_000;
    uint256 public constant MAX_LIQUIDATION_BONUS_BPS = 2_000;
    /// @notice Upper bound of liquidationThreshold * (1 + bonus). Keeps ordinary liquidations from creating bad debt.
    uint256 public constant MAX_THRESHOLD_WITH_BONUS_BPS = 9_500;
    uint256 public constant MAX_RESERVE_FACTOR_BPS = 2_500;
    /// @notice Highest annual borrow rate a rate model may return at any utilization (1000 %).
    uint256 public constant MAX_BORROW_RATE = 10e18;

    error ZeroAmount();
    error ZeroAddress();
    error InvalidConfig();
    error MarketNotListed();
    error MarketDisabled();
    error CapExceeded();
    error InsufficientLiquidity();
    error InsufficientCollateral();
    error PositionHealthy();
    error TransferMismatch();
    error SlippageExceeded(uint256 seized, uint256 minimum);
    error NotGuardian();
    error RenounceDisabled();

    struct MarketConfig {
        uint16 maxLtvBps;
        uint16 liquidationThresholdBps;
        uint16 liquidationBonusBps;
        uint8 assetDecimals;
        bool listed;
        bool enabled;
        uint128 debtCeiling;
        uint128 collateralCap;
        uint128 totalDebtShares;
        uint128 totalCollateral;
    }

    struct Position {
        uint128 collateral;
        uint128 debtShares;
    }

    IERC20 public immutable stableAsset;
    uint8 public immutable stableDecimals;
    /// @notice Only destination of the buyback part of protocol revenue.
    address public immutable revenueRecipient;
    /// @notice Part of protocol revenue that goes to buybacks; the rest stays here as the safety reserve. Never changes.
    uint256 public immutable buybackShareBps;
    /// @dev Virtual shares and assets, one whole unit each. They fix the first exchange rate at 1:1 and make it
    ///      unprofitable to manipulate.
    uint256 private immutable _virtualUnit;

    IRiskOracle public oracle;
    InterestRateModel public rateModel;
    address public guardian;
    uint256 public reserveFactorBps;
    /// @notice Most the suppliers' assets may reach through new deposits. Interest can go past it.
    uint256 public supplyCap = type(uint256).max;

    uint256 public borrowIndex = WAD;
    uint256 public lastAccrual;
    uint256 public totalDebtShares;
    /// @notice Stablecoins held for the pool's own accounting. Tokens sent here directly are not counted.
    uint256 public cash;
    /// @notice First-loss buffer for bad debt. No function pays it out.
    uint256 public safetyReserve;
    /// @notice Buyback part of the revenue, not sent yet.
    uint256 public claimableRevenue;

    mapping(address asset => MarketConfig) public markets;
    mapping(address account => mapping(address asset => Position)) public positions;

    event Supplied(address indexed payer, address indexed receiver, uint256 assets, uint256 shares);
    event Withdrawn(address indexed account, address indexed receiver, uint256 assets, uint256 shares);
    event CollateralDeposited(address indexed account, address indexed asset, uint256 amount);
    event CollateralWithdrawn(address indexed account, address indexed asset, uint256 amount);
    event Borrowed(
        address indexed account, address indexed asset, address indexed receiver, uint256 amount, uint256 debtShares
    );
    event Repaid(
        address indexed payer, address indexed account, address indexed asset, uint256 amount, uint256 debtShares
    );
    event Liquidated(
        address indexed liquidator,
        address indexed account,
        address indexed asset,
        uint256 repaid,
        uint256 seized,
        uint256 debtShares
    );
    event BadDebtRealized(
        address indexed account, address indexed asset, uint256 loss, uint256 fromReserve, uint256 fromSuppliers
    );
    event InterestAccrued(uint256 borrowIndex, uint256 interest, uint256 toReserve, uint256 toRevenue, uint256 rate);
    event RevenueClaimed(address indexed recipient, uint256 amount);

    event MarketConfigured(address indexed asset, MarketConfig previous, MarketConfig current);
    event MarketEnabledSet(address indexed asset, bool enabled);
    event CapsLowered(
        address indexed asset,
        uint256 previousDebtCeiling,
        uint256 debtCeiling,
        uint256 previousCollateralCap,
        uint256 collateralCap
    );
    event SupplyCapSet(uint256 previousCap, uint256 newCap);
    event OracleSet(address indexed previousOracle, address indexed newOracle);
    event RateModelSet(address indexed previousModel, address indexed newModel);
    event ReserveFactorSet(uint256 previousBps, uint256 newBps);
    event GuardianSet(address indexed previousGuardian, address indexed newGuardian);

    modifier onlyGuardianOrOwner() {
        if (msg.sender != guardian && msg.sender != owner()) revert NotGuardian();
        _;
    }

    constructor(
        string memory name_,
        string memory symbol_,
        IERC20Metadata stableAsset_,
        IRiskOracle oracle_,
        InterestRateModel rateModel_,
        address revenueRecipient_,
        uint256 reserveFactorBps_,
        uint256 buybackShareBps_,
        address guardian_,
        address initialOwner
    ) ERC20(name_, symbol_) Ownable(initialOwner) {
        if (address(stableAsset_) == address(0) || revenueRecipient_ == address(0) || buybackShareBps_ > BPS) {
            revert InvalidConfig();
        }
        uint8 decimals_ = stableAsset_.decimals();
        if (decimals_ > 18) revert InvalidConfig();
        stableAsset = IERC20(address(stableAsset_));
        stableDecimals = decimals_;
        _virtualUnit = 10 ** decimals_;
        revenueRecipient = revenueRecipient_;
        buybackShareBps = buybackShareBps_;
        lastAccrual = block.timestamp;
        _setOracle(oracle_);
        _setRateModel(rateModel_);
        _setReserveFactor(reserveFactorBps_);
        _setGuardian(guardian_);
    }

    function decimals() public view override returns (uint8) {
        return stableDecimals;
    }

    // ------------------------------------------------------------------ owner (timelock)

    /// @notice Lists a collateral or changes its parameters. Lowering a threshold can make open positions liquidatable.
    function configureMarket(
        address asset,
        uint16 maxLtvBps,
        uint16 liquidationThresholdBps,
        uint16 liquidationBonusBps,
        uint128 debtCeiling,
        uint128 collateralCap,
        bool enabled
    ) external onlyOwner {
        if (
            asset == address(0) || asset == address(stableAsset) || asset == address(this) || maxLtvBps == 0
                || maxLtvBps >= liquidationThresholdBps || liquidationBonusBps > MAX_LIQUIDATION_BONUS_BPS
                || uint256(liquidationThresholdBps) * (BPS + liquidationBonusBps) > MAX_THRESHOLD_WITH_BONUS_BPS * BPS
                || debtCeiling == 0 || collateralCap == 0
        ) revert InvalidConfig();
        MarketConfig storage market = markets[asset];
        MarketConfig memory previous = market;
        if (!previous.listed) {
            uint8 assetDecimals = IERC20Metadata(asset).decimals();
            if (assetDecimals > 18) revert InvalidConfig();
            market.assetDecimals = assetDecimals;
            market.listed = true;
        }
        market.maxLtvBps = maxLtvBps;
        market.liquidationThresholdBps = liquidationThresholdBps;
        market.liquidationBonusBps = liquidationBonusBps;
        market.debtCeiling = debtCeiling;
        market.collateralCap = collateralCap;
        market.enabled = enabled;
        emit MarketConfigured(asset, previous, market);
    }

    function setOracle(IRiskOracle newOracle) external onlyOwner {
        _setOracle(newOracle);
    }

    function setRateModel(InterestRateModel newModel) external onlyOwner {
        accrueInterest();
        _setRateModel(newModel);
    }

    function setReserveFactor(uint256 newReserveFactorBps) external onlyOwner {
        accrueInterest();
        _setReserveFactor(newReserveFactorBps);
    }

    function setSupplyCap(uint256 newCap) external onlyOwner {
        emit SupplyCapSet(supplyCap, newCap);
        supplyCap = newCap;
    }

    function setGuardian(address newGuardian) external onlyOwner {
        _setGuardian(newGuardian);
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    /// @dev Without an owner a pause could never be lifted and a broken oracle never replaced.
    function renounceOwnership() public pure override {
        revert RenounceDisabled();
    }

    // ------------------------------------------------------------------ guardian: can only reduce risk

    /// @notice Stops new supply, collateral deposits and borrowing. Every way out stays open.
    function pause() external onlyGuardianOrOwner {
        _pause();
    }

    /// @notice Stops collateral deposits and borrowing in one market.
    function disableMarket(address asset) external onlyGuardianOrOwner {
        if (!markets[asset].listed) revert MarketNotListed();
        markets[asset].enabled = false;
        emit MarketEnabledSet(asset, false);
    }

    function lowerCaps(address asset, uint128 debtCeiling, uint128 collateralCap) external onlyGuardianOrOwner {
        MarketConfig storage market = markets[asset];
        if (!market.listed) revert MarketNotListed();
        if (debtCeiling > market.debtCeiling || collateralCap > market.collateralCap) revert InvalidConfig();
        emit CapsLowered(asset, market.debtCeiling, debtCeiling, market.collateralCap, collateralCap);
        market.debtCeiling = debtCeiling;
        market.collateralCap = collateralCap;
    }

    function lowerSupplyCap(uint256 newCap) external onlyGuardianOrOwner {
        if (newCap > supplyCap) revert InvalidConfig();
        emit SupplyCapSet(supplyCap, newCap);
        supplyCap = newCap;
    }

    // ------------------------------------------------------------------ suppliers

    function supply(uint256 assets, address receiver) external nonReentrant whenNotPaused returns (uint256 shares) {
        if (assets == 0) revert ZeroAmount();
        if (receiver == address(0)) revert ZeroAddress();
        accrueInterest();
        if (assets > supplyCap || totalAssets() > supplyCap - assets) revert CapExceeded();
        shares = convertToShares(assets);
        if (shares == 0) revert ZeroAmount();
        _pullStable(assets);
        _mint(receiver, shares);
        emit Supplied(msg.sender, receiver, assets, shares);
    }

    /// @notice Withdraws an exact amount of the stablecoin. Limited by the cash in the pool.
    function withdraw(uint256 assets, address receiver) external nonReentrant returns (uint256 shares) {
        if (assets == 0) revert ZeroAmount();
        accrueInterest();
        shares = Math.mulDiv(assets, totalSupply() + _virtualUnit, totalAssets() + _virtualUnit, Math.Rounding.Ceil);
        _withdraw(assets, shares, receiver);
    }

    /// @notice Burns an exact number of shares. Use it to leave without a remainder.
    function redeem(uint256 shares, address receiver) external nonReentrant returns (uint256 assets) {
        if (shares == 0) revert ZeroAmount();
        accrueInterest();
        // After bad debt the virtual unit can put the last supplier's claim slightly above what is left.
        assets = Math.min(convertToAssets(shares), totalAssets());
        if (assets == 0) revert ZeroAmount();
        _withdraw(assets, shares, receiver);
    }

    // ------------------------------------------------------------------ borrowers

    function depositCollateral(address asset, uint256 amount) external nonReentrant whenNotPaused {
        MarketConfig storage market = markets[asset];
        if (!market.enabled) revert MarketDisabled();
        if (amount == 0) revert ZeroAmount();
        uint256 newTotal = uint256(market.totalCollateral) + amount;
        if (newTotal > market.collateralCap) revert CapExceeded();
        market.totalCollateral = newTotal.toUint128();
        positions[msg.sender][asset].collateral += amount.toUint128();
        uint256 balanceBefore = IERC20(asset).balanceOf(address(this));
        IERC20(asset).safeTransferFrom(msg.sender, address(this), amount);
        if (IERC20(asset).balanceOf(address(this)) - balanceBefore != amount) revert TransferMismatch();
        emit CollateralDeposited(msg.sender, asset, amount);
    }

    /// @notice Without debt the oracle is not read, so collateral can always leave.
    function withdrawCollateral(address asset, uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        accrueInterest();
        Position storage position = positions[msg.sender][asset];
        if (amount > position.collateral) revert InsufficientCollateral();
        position.collateral -= amount.toUint128();
        markets[asset].totalCollateral -= amount.toUint128();
        if (position.debtShares != 0) _requireWithinLtv(msg.sender, asset);
        IERC20(asset).safeTransfer(msg.sender, amount);
        emit CollateralWithdrawn(msg.sender, asset, amount);
    }

    function borrow(address asset, uint256 amount, address receiver) external nonReentrant whenNotPaused {
        MarketConfig storage market = markets[asset];
        if (!market.enabled) revert MarketDisabled();
        if (amount == 0) revert ZeroAmount();
        if (receiver == address(0)) revert ZeroAddress();
        accrueInterest();
        if (cash < amount) revert InsufficientLiquidity();
        uint256 shares = Math.mulDiv(amount, WAD, borrowIndex, Math.Rounding.Ceil);
        positions[msg.sender][asset].debtShares += shares.toUint128();
        market.totalDebtShares += shares.toUint128();
        totalDebtShares += shares;
        if (marketDebt(asset) > market.debtCeiling) revert CapExceeded();
        _requireWithinLtv(msg.sender, asset);
        _pushStable(receiver, amount);
        emit Borrowed(msg.sender, asset, receiver, amount, shares);
    }

    /// @notice Repays anyone's debt. Pass type(uint256).max to repay all of it.
    function repay(address account, address asset, uint256 amount) external nonReentrant returns (uint256 repaid) {
        if (amount == 0) revert ZeroAmount();
        accrueInterest();
        uint256 debt = debtOf(account, asset);
        repaid = Math.min(amount, debt);
        uint256 shares = repaid == debt ? positions[account][asset].debtShares : Math.mulDiv(repaid, WAD, borrowIndex);
        if (shares == 0) revert ZeroAmount();
        _reduceDebt(account, asset, shares);
        _pullStable(repaid);
        emit Repaid(msg.sender, account, asset, repaid, shares);
    }

    // ------------------------------------------------------------------ liquidation

    /// @notice Repays part of an unhealthy position in exchange for collateral worth the repayment plus the bonus. If the
    ///         collateral cannot cover that, all of it is seized and the repayment shrinks to match.
    /// @dev Debt left without collateral is written off in the same call. Collateral too small to be worth one unit can
    ///      be cleared for nothing, so that such debt never stays on the books.
    /// @param maxRepay Most the caller is willing to repay.
    /// @param minCollateralOut Reverts if less collateral than this would be received.
    function liquidate(address account, address asset, uint256 maxRepay, uint256 minCollateralOut)
        external
        nonReentrant
        returns (uint256 repaid, uint256 seized)
    {
        if (maxRepay == 0) revert ZeroAmount();
        accrueInterest();
        Position storage position = positions[account][asset];
        uint256 debt = debtOf(account, asset);
        if (debt == 0) revert PositionHealthy();

        uint256 price = oracle.getLiquidationPrice(asset);
        uint256 health = _healthFactor(account, asset, debt, price);
        if (health >= WAD) revert PositionHealthy();

        (repaid, seized) = _liquidationAmounts(asset, position.collateral, debt, price, health, maxRepay);
        if (seized < minCollateralOut) revert SlippageExceeded(seized, minCollateralOut);

        uint256 shares = repaid == debt ? position.debtShares : Math.mulDiv(repaid, WAD, borrowIndex);
        if (shares == 0 && seized < position.collateral) revert ZeroAmount();

        _reduceDebt(account, asset, shares);
        position.collateral -= seized.toUint128();
        markets[asset].totalCollateral -= seized.toUint128();
        if (position.collateral == 0 && position.debtShares != 0) _writeOff(account, asset);

        if (repaid != 0) _pullStable(repaid);
        IERC20(asset).safeTransfer(msg.sender, seized);
        emit Liquidated(msg.sender, account, asset, repaid, seized, shares);
    }

    // ------------------------------------------------------------------ interest and revenue

    function accrueInterest() public {
        uint256 elapsed = block.timestamp - lastAccrual;
        if (elapsed == 0) return;
        lastAccrual = block.timestamp;
        if (totalDebtShares == 0) return;

        uint256 debtBefore = totalDebt();
        uint256 rate = borrowRate();
        // The growth goes straight into the index: rounding it to stablecoin units first would lose the interest of small
        // debts whenever someone accrues often.
        borrowIndex += Math.mulDiv(borrowIndex, rate * elapsed, WAD * YEAR);
        uint256 interest = totalDebt() - debtBefore;
        uint256 protocolPart = Math.mulDiv(interest, reserveFactorBps, BPS);
        uint256 toRevenue = Math.mulDiv(protocolPart, buybackShareBps, BPS);
        uint256 toReserve = protocolPart - toRevenue;
        claimableRevenue += toRevenue;
        safetyReserve += toReserve;
        emit InterestAccrued(borrowIndex, interest, toReserve, toRevenue, rate);
    }

    /// @notice Sends the buyback part of the revenue to its fixed recipient. Anyone can call. Limited by the cash.
    function claimRevenue() external nonReentrant returns (uint256 amount) {
        accrueInterest();
        amount = Math.min(claimableRevenue, cash);
        if (amount == 0) revert ZeroAmount();
        claimableRevenue -= amount;
        _pushStable(revenueRecipient, amount);
        emit RevenueClaimed(revenueRecipient, amount);
    }

    // ------------------------------------------------------------------ views

    function totalDebt() public view returns (uint256) {
        return Math.mulDiv(totalDebtShares, borrowIndex, WAD);
    }

    /// @notice Debt of one market, rounded up.
    function marketDebt(address asset) public view returns (uint256) {
        return Math.mulDiv(markets[asset].totalDebtShares, borrowIndex, WAD, Math.Rounding.Ceil);
    }

    /// @notice What belongs to suppliers: cash and loans, less the safety reserve and unclaimed revenue.
    function totalAssets() public view returns (uint256) {
        return Math.saturatingSub(cash + totalDebt(), safetyReserve + claimableRevenue);
    }

    /// @notice Borrowed part of all funds, 1e18 = 100 %.
    function utilization() public view returns (uint256) {
        uint256 debt = totalDebt();
        return debt == 0 ? 0 : Math.mulDiv(debt, WAD, cash + debt);
    }

    /// @notice Current annual borrow rate, without compounding, 1e18 = 100 %.
    function borrowRate() public view returns (uint256) {
        return rateModel.borrowRate(utilization());
    }

    /// @notice Current annual supply rate, without compounding, 1e18 = 100 %.
    function supplyRate() external view returns (uint256) {
        uint256 assets = totalAssets();
        if (assets == 0) return 0;
        uint256 toSuppliers = Math.mulDiv(borrowRate(), BPS - reserveFactorBps, BPS);
        return Math.mulDiv(toSuppliers, totalDebt(), assets);
    }

    function convertToShares(uint256 assets) public view returns (uint256) {
        return Math.mulDiv(assets, totalSupply() + _virtualUnit, totalAssets() + _virtualUnit);
    }

    function convertToAssets(uint256 shares) public view returns (uint256) {
        return Math.mulDiv(shares, totalAssets() + _virtualUnit, totalSupply() + _virtualUnit);
    }

    /// @notice Debt of one position, rounded up.
    function debtOf(address account, address asset) public view returns (uint256) {
        return Math.mulDiv(positions[account][asset].debtShares, borrowIndex, WAD, Math.Rounding.Ceil);
    }

    /// @notice Collateral value in the stablecoin at the liquidation price.
    function collateralValue(address account, address asset) external view returns (uint256) {
        return _valueOf(asset, positions[account][asset].collateral, oracle.getLiquidationPrice(asset));
    }

    /// @notice Below 1e18 the position can be liquidated.
    function healthFactor(address account, address asset) external view returns (uint256) {
        uint256 debt = debtOf(account, asset);
        if (debt == 0) return type(uint256).max;
        return _healthFactor(account, asset, debt, oracle.getLiquidationPrice(asset));
    }

    // ------------------------------------------------------------------ inside

    function _liquidationAmounts(
        address asset,
        uint256 collateral,
        uint256 debt,
        uint256 price,
        uint256 health,
        uint256 maxRepay
    ) private view returns (uint256 repaid, uint256 seized) {
        MarketConfig storage market = markets[asset];
        uint256 withBonus = BPS + market.liquidationBonusBps;
        // Most debt this collateral can pay for once the bonus is counted.
        uint256 coverable = Math.mulDiv(_valueOf(asset, collateral, price), BPS, withBonus);

        bool fullClose = health < FULL_CLOSE_HEALTH_FACTOR || debt <= FULL_CLOSE_DEBT_UNITS * 10 ** stableDecimals
            || coverable < debt;
        uint256 closable = fullClose ? debt : Math.mulDiv(debt, CLOSE_FACTOR_BPS, BPS);
        repaid = Math.min(maxRepay, closable);
        if (repaid >= coverable) return (coverable, collateral);

        seized = Math.mulDiv(repaid * withBonus, 10 ** market.assetDecimals * WAD, price * 10 ** stableDecimals * BPS);
        if (seized > collateral) seized = collateral;
    }

    /// @dev The safety reserve pays first. The rest lowers the value of every supplier's shares equally.
    function _writeOff(address account, address asset) private {
        uint256 debtBefore = totalDebt();
        _reduceDebt(account, asset, positions[account][asset].debtShares);
        uint256 loss = debtBefore - totalDebt();
        uint256 fromReserve = Math.min(loss, safetyReserve);
        safetyReserve -= fromReserve;
        emit BadDebtRealized(account, asset, loss, fromReserve, loss - fromReserve);
    }

    function _reduceDebt(address account, address asset, uint256 shares) private {
        positions[account][asset].debtShares -= shares.toUint128();
        markets[asset].totalDebtShares -= shares.toUint128();
        totalDebtShares -= shares;
    }

    function _withdraw(uint256 assets, uint256 shares, address receiver) private {
        if (receiver == address(0)) revert ZeroAddress();
        if (assets > cash) revert InsufficientLiquidity();
        _burn(msg.sender, shares);
        _pushStable(receiver, assets);
        emit Withdrawn(msg.sender, receiver, assets, shares);
    }

    function _pullStable(uint256 amount) private {
        cash += amount;
        uint256 balanceBefore = stableAsset.balanceOf(address(this));
        stableAsset.safeTransferFrom(msg.sender, address(this), amount);
        if (stableAsset.balanceOf(address(this)) - balanceBefore != amount) revert TransferMismatch();
    }

    function _pushStable(address to, uint256 amount) private {
        cash -= amount;
        stableAsset.safeTransfer(to, amount);
    }

    function _requireWithinLtv(address account, address asset) private view {
        uint256 value = _valueOf(asset, positions[account][asset].collateral, oracle.getBorrowPrice(asset));
        if (debtOf(account, asset) > Math.mulDiv(value, markets[asset].maxLtvBps, BPS)) {
            revert InsufficientCollateral();
        }
    }

    function _healthFactor(address account, address asset, uint256 debt, uint256 price) private view returns (uint256) {
        uint256 value = _valueOf(asset, positions[account][asset].collateral, price);
        return Math.mulDiv(value, uint256(markets[asset].liquidationThresholdBps) * WAD, debt * BPS);
    }

    function _valueOf(address asset, uint256 amount, uint256 price) private view returns (uint256) {
        return Math.mulDiv(amount, price * 10 ** stableDecimals, 10 ** markets[asset].assetDecimals * WAD);
    }

    function _setOracle(IRiskOracle newOracle) private {
        if (address(newOracle) == address(0)) revert InvalidConfig();
        emit OracleSet(address(oracle), address(newOracle));
        oracle = newOracle;
    }

    function _setRateModel(InterestRateModel newModel) private {
        if (address(newModel) == address(0)) revert InvalidConfig();
        if (newModel.borrowRate(0) > MAX_BORROW_RATE || newModel.borrowRate(WAD) > MAX_BORROW_RATE) {
            revert InvalidConfig();
        }
        emit RateModelSet(address(rateModel), address(newModel));
        rateModel = newModel;
    }

    function _setReserveFactor(uint256 newReserveFactorBps) private {
        if (newReserveFactorBps > MAX_RESERVE_FACTOR_BPS) revert InvalidConfig();
        emit ReserveFactorSet(reserveFactorBps, newReserveFactorBps);
        reserveFactorBps = newReserveFactorBps;
    }

    /// @dev Zero is allowed and leaves the owner as the only one able to pause.
    function _setGuardian(address newGuardian) private {
        emit GuardianSet(guardian, newGuardian);
        guardian = newGuardian;
    }
}
