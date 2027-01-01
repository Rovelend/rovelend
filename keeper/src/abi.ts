// SPDX-License-Identifier: MIT
import { parseAbi } from 'viem';

export const poolAbi = parseAbi([
  'struct MarketConfig { uint16 maxLtvBps; uint16 liquidationThresholdBps; uint16 liquidationBonusBps; uint8 assetDecimals; bool listed; bool enabled; uint128 debtCeiling; uint128 collateralCap; uint128 totalDebtShares; uint128 totalCollateral; }',
  'function accrueInterest()',
  'function debtOf(address account, address asset) view returns (uint256)',
  'function healthFactor(address account, address asset) view returns (uint256)',
  'function collateralValue(address account, address asset) view returns (uint256)',
  'function markets(address asset) view returns (uint16 maxLtvBps, uint16 liquidationThresholdBps, uint16 liquidationBonusBps, uint8 assetDecimals, bool listed, bool enabled, uint128 debtCeiling, uint128 collateralCap, uint128 totalDebtShares, uint128 totalCollateral)',
  'function marketDebt(address asset) view returns (uint256)',
  'function utilization() view returns (uint256)',
  'function paused() view returns (bool)',
  'function cash() view returns (uint256)',
  'function totalDebt() view returns (uint256)',
  'function safetyReserve() view returns (uint256)',
  'event Borrowed(address indexed account, address indexed asset, address indexed receiver, uint256 amount, uint256 debtShares)',
  'event Liquidated(address indexed liquidator, address indexed account, address indexed asset, uint256 repaid, uint256 seized, uint256 debtShares)',
  'event BadDebtRealized(address indexed account, address indexed asset, uint256 loss, uint256 fromReserve, uint256 fromSuppliers)',
  'event MarketConfigured(address indexed asset, MarketConfig previous, MarketConfig current)',
  'event MarketEnabledSet(address indexed asset, bool enabled)',
  'event CapsLowered(address indexed asset, uint256 previousDebtCeiling, uint256 debtCeiling, uint256 previousCollateralCap, uint256 collateralCap)',
  'event SupplyCapSet(uint256 previousCap, uint256 newCap)',
  'event OracleSet(address indexed previousOracle, address indexed newOracle)',
  'event RateModelSet(address indexed previousModel, address indexed newModel)',
  'event ReserveFactorSet(uint256 previousBps, uint256 newBps)',
  'event GuardianSet(address indexed previousGuardian, address indexed newGuardian)',
  'event Paused(address account)',
  'event Unpaused(address account)',
]);

export const routerAbi = parseAbi([
  'function sequencerUptimeFeed() view returns (address)',
  'function debtAsset() view returns (address)',
  'function debtAssetOracle() view returns (address)',
  'function debtAssetMaxStaleness() view returns (uint32)',
  'function configs(address asset) view returns (address primary, address secondary, uint32 borrowMaxStaleness, uint32 liquidationMaxStaleness, uint16 maxDeviationBps, bool equityHours)',
  'function getLiquidationPrice(address asset) view returns (uint256)',
  'event OracleConfigured(address indexed asset, address indexed primary, address indexed secondary, uint32 borrowMaxStaleness, uint32 liquidationMaxStaleness, uint16 maxDeviationBps, bool equityHours)',
  'event DebtAssetOracleConfigured(address indexed previousOracle, address indexed newOracle, uint32 maxStaleness)',
]);

/** Ownership, revenue and timelock events, watched on every protocol address. */
export const governanceAbi = parseAbi([
  'event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner)',
  'event OwnershipTransferred(address indexed previousOwner, address indexed newOwner)',
  'event TargetSet(address indexed target, address indexed protocolToken)',
  'event CallScheduled(bytes32 indexed id, uint256 indexed index, address target, uint256 value, bytes data, bytes32 predecessor, uint256 delay)',
  'event CallExecuted(bytes32 indexed id, uint256 indexed index, address target, uint256 value, bytes data)',
  'event Cancelled(bytes32 indexed id)',
  'event MinDelayChange(uint256 oldDuration, uint256 newDuration)',
]);

/** Events of the two-key administrator and of the executor's operator. */
export const adminAbi = parseAbi([
  'event KeyRegistered(address indexed owner, bytes32 indexed keyHash, uint256 recoveryDelay)',
  'event KeyReplaced(bytes32 indexed previousKeyHash, bytes32 indexed newKeyHash)',
  'event RecoveryRequested(bytes32 indexed newKeyHash, uint256 readyAt)',
  'event RecoveryCancelled(bytes32 indexed newKeyHash)',
  'event Executed(address indexed target, bytes data)',
  'event OperatorSet(address indexed previousOperator, address indexed newOperator)',
]);

export const adapterAbi = parseAbi(['function getPrice(address asset) view returns (uint256 price, uint256 updatedAt)']);

export const feedAbi = parseAbi([
  'function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)',
]);

export const erc20Abi = parseAbi(['function totalSupply() view returns (uint256)']);

export const executorAbi = parseAbi([
  'struct Order { address account; address asset; uint256 maxRepay; uint256 minProfit; address flashPool; address[] route; }',
  'constructor(address lendingPool, address treasury, address operator)',
  'function execute(Order order) returns (uint256 profit)',
  'function operator() view returns (address)',
  'error NotOperator()',
  'error InvalidRoute()',
  'error InsufficientProfit(uint256 profit, uint256 minimum)',
  'error PositionHealthy()',
  'error SequencerDown()',
  'error SequencerGracePeriod(uint256 upSince)',
  'error StalePrice(address asset, uint256 updatedAt)',
]);
