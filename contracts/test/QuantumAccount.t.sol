// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { PoolBase } from "./PoolBase.sol";
import { QuantumBase, StandInVerifier } from "./QuantumBase.sol";
import { LendingPool } from "../src/LendingPool.sol";
import { QuantumAccount } from "../src/QuantumAccount.sol";
import { QuantumAccountFactory } from "../src/QuantumAccountFactory.sol";
import { QuantumAuth } from "../src/QuantumAuth.sol";

contract QuantumAccountTest is PoolBase, QuantumBase {
    QuantumAccountFactory internal factory;
    QuantumAccount internal account;
    bytes internal key = _key(1);
    bytes internal key2 = _key(2);
    bytes internal none = new bytes(3_309);
    address internal safe = makeAddr("safe");

    function setUp() public override {
        super.setUp();
        factory = new QuantumAccountFactory(pool);
        vm.etch(0x786C617965720000000000000000000000000100, address(new StandInVerifier()).code);
        account = _create(alice, key, 30 days);
    }

    function _create(address who, bytes memory k, uint256 delay) internal returns (QuantumAccount a) {
        address predicted = factory.accountOf(who);
        bytes memory s = _registration(predicted, who, k, delay);
        vm.startPrank(who);
        a = QuantumAccount(factory.create(delay, k, s));
        usdg.approve(address(a), type(uint256).max);
        coll.approve(address(a), type(uint256).max);
        vm.stopPrank();
        assertEq(address(a), predicted);
    }

    function _withdrawAction(uint256 shares, uint256 min, address to, uint256 end) internal view returns (bytes32) {
        return keccak256(abi.encode(account.WITHDRAW_TYPEHASH(), shares, min, to, end));
    }

    function _borrowAction(uint256 amount, address to) internal view returns (bytes32) {
        return keccak256(abi.encode(account.BORROW_TYPEHASH(), address(coll), amount, to, FOREVER));
    }

    function _collateralAction(uint256 amount, address to) internal view returns (bytes32) {
        return keccak256(abi.encode(account.WITHDRAW_COLLATERAL_TYPEHASH(), address(coll), amount, to, FOREVER));
    }

    function _withdraw(bytes memory k, uint256 shares, address to) internal returns (uint256) {
        bytes memory s = _signAction(account, k, _withdrawAction(shares, 0, to, FOREVER));
        vm.prank(alice);
        return account.withdraw(shares, 0, to, FOREVER, k, s);
    }

    function _borrow(uint256 amount, address to) internal {
        bytes memory s = _signAction(account, key, _borrowAction(amount, to));
        vm.prank(alice);
        account.borrow(address(coll), amount, to, FOREVER, key, s);
    }

    function _depositCollateral(uint256 amount) internal {
        vm.prank(alice);
        account.depositCollateral(address(coll), amount);
    }

    function _requestRecovery() internal {
        bytes memory s = _sign(key2, account.acceptDigest(keccak256(key2)));
        vm.prank(alice);
        account.requestRecovery(key2, s);
    }

    // The whole loan

    function testSupplyEarnsAndWithdraws() public {
        vm.prank(alice);
        uint256 shares = account.supply(1_000e6);
        assertEq(pool.balanceOf(address(account)), shares);
        _open(bob, 10_000e18, 800e6);
        vm.warp(block.timestamp + 365 days);
        vm.prank(bob);
        pool.repay(bob, address(coll), type(uint256).max);
        assertGt(_withdraw(key, shares, safe), 1_050e6);
        assertGt(usdg.balanceOf(safe), 1_050e6);
    }

    function testBorrowRepayAndCollateralBack() public {
        _supply(10_000e6);
        _depositCollateral(1_000e18);
        _borrow(400e6, safe);
        assertEq(usdg.balanceOf(safe), 400e6);
        assertEq(_debt(address(account)), 400e6);

        vm.warp(block.timestamp + 30 days);
        uint256 before = usdg.balanceOf(alice);
        vm.prank(alice);
        uint256 repaid = account.repay(address(coll), type(uint256).max);
        assertGt(repaid, 400e6);
        assertEq(before - usdg.balanceOf(alice), repaid);
        assertEq(_debt(address(account)), 0);

        bytes memory s = _signAction(account, key, _collateralAction(1_000e18, safe));
        vm.prank(alice);
        account.withdrawCollateral(address(coll), 1_000e18, safe, FOREVER, key, s);
        assertEq(coll.balanceOf(safe), 1_000e18);
        assertEq(usdg.balanceOf(address(account)) + coll.balanceOf(address(account)), 0);
        assertEq(usdg.allowance(address(account), address(pool)), 0);
    }

    function testFuzz_moneyIsNeverStuck(uint96 deposit, uint96 part) public {
        uint256 amount = bound(deposit, 10, 1_000_000e6);
        vm.prank(alice);
        uint256 shares = account.supply(amount);
        uint256 first = bound(part, 1, shares - 1);
        _withdraw(key, first, safe);
        _withdraw(key, shares - first, safe);
        assertApproxEqAbs(usdg.balanceOf(safe), amount, 2);
        assertEq(pool.balanceOf(address(account)), 0);
    }

    function testLiquidationStillWorks() public {
        _supply(10_000e6);
        _depositCollateral(1_000e18);
        _borrow(490e6, safe);
        oracle.setPrice(address(coll), 0.7e18);
        vm.prank(liquidator);
        (uint256 repaid,) = pool.liquidate(address(account), address(coll), type(uint256).max, 0);
        assertGt(repaid, 0);
    }

    function testAnyoneCanRepayInThePool() public {
        _supply(10_000e6);
        _depositCollateral(1_000e18);
        _borrow(400e6, safe);
        vm.prank(bob);
        pool.repay(address(account), address(coll), type(uint256).max);
        vm.prank(alice);
        vm.expectRevert(QuantumAccount.ZeroAmount.selector);
        account.repay(address(coll), type(uint256).max);
    }

    function testWithdrawAndRepayWorkWhilePaused() public {
        vm.prank(alice);
        uint256 shares = account.supply(1_000e6);
        _depositCollateral(1_000e18);
        _borrow(100e6, safe);
        vm.prank(guardian);
        pool.pause();
        vm.prank(alice);
        account.repay(address(coll), type(uint256).max);
        _withdraw(key, shares, safe);
    }

    function testLtvLimitStillHolds() public {
        _supply(10_000e6);
        _depositCollateral(1_000e18);
        bytes memory s = _signAction(account, key, _borrowAction(501e6, safe));
        vm.prank(alice);
        vm.expectRevert(LendingPool.InsufficientCollateral.selector);
        account.borrow(address(coll), 501e6, safe, FOREVER, key, s);
    }

    function testSweepReturnsStrayTokens() public {
        vm.startPrank(bob);
        usdg.transfer(address(account), 7e6);
        pool.supply(5e6, address(account));
        vm.stopPrank();
        for (uint256 i; i < 2; ++i) {
            IERC20 token = i == 0 ? IERC20(address(usdg)) : IERC20(address(pool));
            uint256 held = token.balanceOf(address(account));
            bytes memory s =
                _signAction(account, key, keccak256(abi.encode(account.SWEEP_TYPEHASH(), token, safe, FOREVER)));
            vm.prank(alice);
            assertEq(account.sweep(token, safe, FOREVER, key, s), held);
            assertEq(token.balanceOf(safe), held);
        }
    }

    // A thief with only one key

    function testWalletAloneTakesNothingOut() public {
        vm.prank(alice);
        uint256 shares = account.supply(1_000e6);
        _depositCollateral(1_000e18);
        vm.startPrank(alice);
        vm.expectRevert(QuantumAuth.InvalidSignature.selector);
        account.withdraw(shares, 0, bob, FOREVER, key, none);
        vm.expectRevert(QuantumAuth.InvalidSignature.selector);
        account.borrow(address(coll), 1e6, bob, FOREVER, key, none);
        vm.expectRevert(QuantumAuth.InvalidSignature.selector);
        account.withdrawCollateral(address(coll), 1e18, bob, FOREVER, key, none);
        vm.expectRevert(QuantumAuth.InvalidSignature.selector);
        account.sweep(IERC20(address(pool)), bob, FOREVER, key, none);
        bytes memory own = _signAction(account, key2, _withdrawAction(shares, 0, bob, FOREVER));
        vm.expectRevert(QuantumAuth.WrongKey.selector);
        account.withdraw(shares, 0, bob, FOREVER, key2, own);
        vm.stopPrank();
    }

    function testKeyAloneTakesNothingOut() public {
        vm.prank(alice);
        uint256 shares = account.supply(1_000e6);
        bytes memory s = _signAction(account, key, _withdrawAction(shares, 0, bob, FOREVER));
        vm.startPrank(bob);
        vm.expectRevert(QuantumAuth.NotOwner.selector);
        account.withdraw(shares, 0, bob, FOREVER, key, s);
        vm.expectRevert(QuantumAuth.NotOwner.selector);
        account.supply(1e6);
        vm.expectRevert(QuantumAuth.NotOwner.selector);
        account.repay(address(coll), 1e6);
        vm.expectRevert(QuantumAuth.NotOwner.selector);
        account.executeRecovery();
        vm.stopPrank();
    }

    function testSignatureCoversEveryTermAndWorksOnce() public {
        vm.prank(alice);
        uint256 shares = account.supply(1_000e6);
        uint256 end = block.timestamp + 1 hours;
        bytes memory s = _signAction(account, key, _withdrawAction(shares / 2, 1, safe, end));
        vm.startPrank(alice);
        vm.expectRevert(QuantumAuth.InvalidSignature.selector);
        account.withdraw(shares, 1, safe, end, key, s);
        vm.expectRevert(QuantumAuth.InvalidSignature.selector);
        account.withdraw(shares / 2, 0, safe, end, key, s);
        vm.expectRevert(QuantumAuth.InvalidSignature.selector);
        account.withdraw(shares / 2, 1, bob, end, key, s);
        vm.expectRevert(QuantumAuth.InvalidSignature.selector);
        account.withdraw(shares / 2, 1, safe, end + 1, key, s);
        account.withdraw(shares / 2, 1, safe, end, key, s);
        vm.expectRevert(QuantumAuth.InvalidSignature.selector);
        account.withdraw(shares / 2, 1, safe, end, key, s);
        vm.warp(end + 1);
        vm.expectRevert(QuantumAuth.Expired.selector);
        account.withdraw(shares / 2, 1, safe, end, key, s);
        vm.stopPrank();
    }

    /// @dev Borrow and WithdrawCollateral have the same fields, so only the type hash tells them apart.
    function testSignatureIsForOneActionOnly() public {
        _supply(10_000e6);
        _depositCollateral(1_000e18);
        bytes memory s = _signAction(account, key, _borrowAction(1e6, safe));
        vm.prank(alice);
        vm.expectRevert(QuantumAuth.InvalidSignature.selector);
        account.withdrawCollateral(address(coll), 1e6, safe, FOREVER, key, s);
    }

    function testSignatureIsForOneAccountAndChain() public {
        QuantumAccount other = _create(bob, key, 0); // the same key on purpose
        vm.prank(alice);
        account.supply(100e6);
        vm.prank(bob);
        other.supply(100e6);
        bytes memory s = _signAction(account, key, _withdrawAction(1e6, 0, safe, FOREVER));
        vm.prank(bob);
        vm.expectRevert(QuantumAuth.InvalidSignature.selector);
        other.withdraw(1e6, 0, safe, FOREVER, key, s);
        vm.chainId(1);
        vm.prank(alice);
        vm.expectRevert(QuantumAuth.InvalidSignature.selector);
        account.withdraw(1e6, 0, safe, FOREVER, key, s);
    }

    function testRejectsBadLengthsReceiversAndSlippage() public {
        vm.prank(alice);
        uint256 shares = account.supply(100e6);
        bytes memory s = _signAction(account, key, _withdrawAction(shares, 101e6, safe, FOREVER));
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(QuantumAccount.SlippageExceeded.selector, 100e6, 101e6));
        account.withdraw(shares, 101e6, safe, FOREVER, key, s);
        vm.expectRevert(QuantumAuth.InvalidSignature.selector);
        account.withdraw(shares, 101e6, safe, FOREVER, key, bytes.concat(s, hex"00"));
        address[3] memory bad = [address(0), address(account), address(pool)];
        for (uint256 i; i < bad.length; ++i) {
            vm.expectRevert(QuantumAccount.InvalidReceiver.selector);
            account.withdraw(shares, 0, bad[i], FOREVER, key, none);
        }
        vm.stopPrank();
    }

    function testNothingVerifiesWithoutPrecompile() public {
        vm.prank(alice);
        uint256 shares = account.supply(100e6);
        bytes memory s = _signAction(account, key, _withdrawAction(shares, 0, safe, FOREVER));
        vm.etch(account.ML_DSA_65(), "");
        vm.prank(alice);
        vm.expectRevert(QuantumAuth.InvalidSignature.selector);
        account.withdraw(shares, 0, safe, FOREVER, key, s);
    }

    // Creation

    function testCreationCannotBeRepeatedOrTakenOver() public {
        bytes memory s = _registration(address(account), alice, key, 30 days);
        vm.prank(alice);
        vm.expectRevert();
        factory.create(30 days, key, s);
        vm.expectRevert(QuantumAccount.NotFactory.selector);
        account.initialize(bob, 0, key, s);
        QuantumAccount implementation = QuantumAccount(factory.implementation());
        vm.expectRevert(QuantumAccount.NotFactory.selector);
        implementation.initialize(bob, 0, key, s);
        vm.prank(address(factory));
        vm.expectRevert(QuantumAccount.AlreadyInitialized.selector);
        account.initialize(bob, 0, key, s);
    }

    function testCreationChecksKeyAndDelay() public {
        address predicted = factory.accountOf(bob);
        uint256[3] memory bad = [uint256(1), 14 days - 1, 365 days + 1];
        for (uint256 i; i < bad.length; ++i) {
            bytes memory s = _registration(predicted, bob, key2, bad[i]);
            vm.prank(bob);
            vm.expectRevert(QuantumAuth.InvalidRecoveryDelay.selector);
            factory.create(bad[i], key2, s);
        }
        bytes memory forAlice = _registration(predicted, alice, key2, 0);
        vm.prank(bob);
        vm.expectRevert(QuantumAuth.InvalidSignature.selector);
        factory.create(0, key2, forAlice);
    }

    // Key changes

    function testRotateKey() public {
        vm.prank(alice);
        uint256 shares = account.supply(100e6);
        bytes32 h2 = keccak256(key2);
        bytes32 action = keccak256(abi.encode(keccak256("Rotate(bytes32 newKeyHash,uint256 deadline)"), h2, FOREVER));
        bytes memory proof = _sign(key2, account.acceptDigest(h2));
        bytes memory s = _signAction(account, key, action);
        vm.startPrank(alice);
        vm.expectRevert(QuantumAuth.InvalidSignature.selector);
        account.rotateKey(FOREVER, key, s, key2, none);
        vm.expectRevert(QuantumAuth.InvalidSignature.selector);
        account.rotateKey(FOREVER, key, none, key2, proof);
        account.rotateKey(FOREVER, key, s, key2, proof);
        vm.expectRevert(QuantumAuth.WrongKey.selector);
        account.withdraw(shares, 0, safe, FOREVER, key, none);
        vm.stopPrank();
        assertEq(_withdraw(key2, shares, safe), 100e6);
    }

    function testRecoveryAfterDelay() public {
        vm.prank(alice);
        uint256 shares = account.supply(100e6);
        bytes memory old = _signAction(account, key, _withdrawAction(shares, 0, safe, FOREVER));
        _requestRecovery();
        uint256 readyAt = block.timestamp + 30 days;
        vm.warp(readyAt - 1);
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(QuantumAuth.RecoveryNotReady.selector, readyAt));
        account.executeRecovery();
        vm.warp(readyAt);
        account.executeRecovery();
        vm.expectRevert(QuantumAuth.WrongKey.selector);
        account.withdraw(shares, 0, safe, FOREVER, key, old);
        vm.expectRevert(QuantumAuth.NoRecovery.selector);
        account.executeRecovery();
        vm.stopPrank();
        assertEq(_withdraw(key2, shares, safe), 100e6);
    }

    function testKeyHolderStopsRecovery() public {
        _requestRecovery();
        bytes32 action =
            keccak256(abi.encode(keccak256("CancelRecovery(bytes32 pendingKeyHash)"), account.pendingKeyHash()));
        bytes memory s = _signAction(account, key, action);
        vm.expectRevert(QuantumAuth.InvalidSignature.selector);
        account.cancelRecovery(key, none);
        vm.prank(bob); // anyone may send it
        account.cancelRecovery(key, s);
        assertEq(account.recoveryReadyAt(), 0);

        // The old cancellation does not stop a later request, but any use of the key does.
        _requestRecovery();
        vm.expectRevert(QuantumAuth.InvalidSignature.selector);
        account.cancelRecovery(key, s);
        vm.prank(alice);
        account.supply(10e6);
        assertGt(account.recoveryReadyAt(), 0);
        _withdraw(key, 1e6, safe);
        assertEq(account.recoveryReadyAt(), 0);
        assertEq(account.pendingKeyHash(), bytes32(0));
    }

    function testNoRecoveryMeansNone() public {
        QuantumAccount strict = _create(bob, key2, 0);
        bytes memory s = _sign(key, strict.acceptDigest(keccak256(key)));
        vm.prank(bob);
        vm.expectRevert(QuantumAuth.RecoveryDisabled.selector);
        strict.requestRecovery(key, s);
    }
}
