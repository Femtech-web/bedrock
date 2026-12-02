// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IBedrock} from "../../src/core/IBedrock.sol";
import {ExposureBudget} from "../../src/core/ExposureBudget.sol";
import {BedrockVault} from "../../src/examples/BedrockVault.sol";
import {IERC7913SignatureVerifier} from "../../src/interfaces/IERC7913SignatureVerifier.sol";
import {BedrockFixture} from "../utils/BedrockFixture.sol";
import {LMSTestSigner} from "../utils/LMSTestSigner.sol";
import {MockPrimaryVerifier} from "../utils/Mocks.sol";
import {AtomicLockout, HostileVerifier, ReentrantReceiver, RevertingReceiver} from "./ReviewHelpers.sol";

/// Reads the vault's treasury from inside every callback it receives.
contract TreasuryProbe {
    BedrockVault internal immutable vault;
    uint256 public seen;

    constructor(BedrockVault v) {
        vault = v;
    }

    function deposit() external payable {
        vault.deposit{value: msg.value}();
    }

    function requestWithdrawal(uint256 amount) external returns (uint256) {
        return vault.requestWithdrawal(amount);
    }

    function operatorPayout(uint256 amount) external {
        vault.operatorPayout(address(this), amount);
    }

    receive() external payable {
        seen = vault.treasury();
    }
}

/// Adversarial review of the core and the reference vault: a hostile primary
/// verifier, re-entrant receivers, every route value can leave by, and a
/// stolen recovery key. Replay across contracts, chains, actions and signer
/// sets is covered in test/core/BedrockCore.t.sol and not repeated here.
contract SecurityReviewTest is BedrockFixture {
    LMSTestSigner internal theirs;
    bytes internal theirKey;

    // --- A primary verifier that hangs or floods returndata -------------------

    function test_hostileVerifier_burnsGas_recoveryIncidentNeverCallsIt() public {
        IBedrock.Authorization memory p = _primary(vault.payoutAction(bob, 1 ether));
        vm.etch(address(verifier), type(HostileVerifier).runtimeCode);

        vm.expectRevert(IBedrock.PrimarySignatureInvalid.selector);
        vault.payout{gas: 5_000_000}(bob, 1 ether, p);

        bytes32 reason = "verifier-hangs";
        IBedrock.Authorization memory r = _recovery(vault.incidentAction(address(0), bytes32(0), reason));
        vm.expectCall(address(verifier), abi.encodeWithSelector(IERC7913SignatureVerifier.verify.selector), 0);
        vault.declareIncident{gas: 2_000_000}(address(0), bytes32(0), reason, r);
        assertEq(uint8(vault.mode()), uint8(IBedrock.Mode.Recovery));

        _payout(bob, 1 ether, IBedrock.Signers.Recovery);
        assertEq(bob.balance, 1 ether);
        vm.prank(alice);
        uint256 id = vault.requestWithdrawal(10 ether);
        vm.warp(block.timestamp + WITHDRAWAL_DELAY);
        vault.claimWithdrawal(id);
        assertEq(alice.balance, 10 ether);
    }

    function test_hostileVerifier_returnBomb_failsClosedAtBoundedCost() public {
        IBedrock.Authorization memory p = _primary(vault.payoutAction(bob, 1 ether));
        vm.etch(address(verifier), type(HostileVerifier).runtimeCode);
        HostileVerifier(address(verifier)).setBomb(true);

        uint256 g = gasleft();
        vm.expectRevert(IBedrock.PrimarySignatureInvalid.selector);
        vault.payout(bob, 1 ether, p);
        g -= gasleft();
        assertLt(g, 1_000_000, "256 KiB of returndata is paid for, then refused");

        // The recovery root replaces the verifier without calling it, and the successor pays at once.
        MockPrimaryVerifier honest = new MockPrimaryVerifier();
        bytes memory successorKey = abi.encodePacked(keccak256("successor"));
        bytes32 reason = "verifier-floods";
        IBedrock.Authorization memory r =
            _recovery(vault.incidentAction(address(honest), keccak256(successorKey), reason));
        vm.expectCall(address(verifier), abi.encodeWithSelector(IERC7913SignatureVerifier.verify.selector), 0);
        vault.declareIncident(address(honest), keccak256(successorKey), reason, r);
        IBedrock.Authorization memory s;
        s.deadline = uint64(block.timestamp + 1 hours);
        s.primaryKey = successorKey;
        s.primarySignature = honest.sign(
            successorKey,
            vault.authorizationDigest(IBedrock.Signers.Primary, vault.payoutAction(bob, 1 ether), s.deadline)
        );
        vault.payout(bob, 1 ether, s);
        assertEq(bob.balance, 1 ether);
    }

    // --- Re-entry through each function that sends QOR ----------------------

    function test_reentry_claimWithdrawalPaysOnce() public {
        ReentrantReceiver r = new ReentrantReceiver(vault);
        r.deposit{value: 1 ether}();
        uint256 id = r.requestWithdrawal(1 ether);
        vm.warp(block.timestamp + WITHDRAWAL_DELAY);
        r.arm(abi.encodeCall(BedrockVault.claimWithdrawal, (id)));
        uint256 t = vault.treasury();

        vault.claimWithdrawal(id);
        assertEq(r.attempts(), 1);
        assertEq(r.successes(), 0);
        assertEq(address(r).balance, 1 ether);
        assertEq(vault.totalPendingWithdrawals(), 0);
        assertEq(vault.treasury(), t);
    }

    function test_reentry_settleObligationPaysOnce() public {
        ReentrantReceiver r = new ReentrantReceiver(vault);
        uint64 unlockAt = uint64(block.timestamp + OBLIGATION_DELAY);
        uint256 id = vault.scheduleObligation(
            address(r), 1 ether, unlockAt, _primary(vault.obligationAction(address(r), 1 ether, unlockAt))
        );
        vm.warp(unlockAt);
        r.arm(abi.encodeCall(BedrockVault.settleObligation, (id)));

        vault.settleObligation(id);
        assertEq(r.attempts(), 1);
        assertEq(r.successes(), 0);
        assertEq(address(r).balance, 1 ether);
        assertEq(vault.totalReserved(), 0);
        vm.expectRevert(BedrockVault.NotClaimable.selector);
        vault.settleObligation(id);
    }

    function test_reentry_operatorPayoutNeverExceedsAllowance() public {
        ReentrantReceiver r = new ReentrantReceiver(vault);
        uint64 expiry = uint64(block.timestamp + 1 days);
        vault.delegate(address(r), 1 ether, expiry, _primary(vault.delegationAction(address(r), 1 ether, expiry)));

        r.arm(abi.encodeCall(BedrockVault.operatorPayout, (address(r), 0.6 ether)));
        r.operatorPayout(address(r), 0.6 ether);
        assertEq(r.successes(), 0, "0.6 re-entered against 0.4 left");
        assertEq(address(r).balance, 0.6 ether);

        // Re-entering within what is left is ordinary spending, and it stops at the allowance.
        r.arm(abi.encodeCall(BedrockVault.operatorPayout, (address(r), 0.2 ether)));
        r.operatorPayout(address(r), 0.2 ether);
        assertEq(r.successes(), 1);
        assertEq(address(r).balance, 1 ether);
        (uint128 remaining,,) = vault.delegations(address(r));
        assertEq(remaining, 0);
        vm.expectRevert(BedrockVault.DelegationInvalid.selector);
        r.operatorPayout(address(r), 1);
    }

    function test_reentry_payoutCannotReuseItsAuthorization() public {
        ReentrantReceiver r = new ReentrantReceiver(vault);
        IBedrock.Authorization memory a = _primary(vault.payoutAction(address(r), 1 ether));
        r.arm(abi.encodeCall(BedrockVault.payout, (address(r), 1 ether, a)));

        vault.payout(address(r), 1 ether, a);
        assertEq(r.attempts(), 1);
        assertEq(r.successes(), 0);
        assertEq(address(r).balance, 1 ether);
        assertEq(vault.primaryNonce(), 1);
        assertEq(vault.available(IBedrock.Signers.Primary), PERIOD_LIMIT - 1 ether);
    }

    /// Read-only re-entry: a callback never sees a treasury that differs from
    /// the one left once the call completes.
    function test_reentry_treasuryIsConsistentInsideEveryCallback() public {
        TreasuryProbe probe = new TreasuryProbe(vault);

        probe.deposit{value: 1 ether}();
        uint256 id = probe.requestWithdrawal(1 ether);
        vm.warp(block.timestamp + WITHDRAWAL_DELAY);
        vault.claimWithdrawal(id);
        assertEq(probe.seen(), vault.treasury(), "claimWithdrawal");

        _payout(address(probe), 1 ether, IBedrock.Signers.Primary);
        assertEq(probe.seen(), vault.treasury(), "payout");

        uint64 unlockAt = uint64(block.timestamp + OBLIGATION_DELAY);
        uint256 ob = vault.scheduleObligation(
            address(probe), 0.5 ether, unlockAt, _primary(vault.obligationAction(address(probe), 0.5 ether, unlockAt))
        );
        vm.warp(unlockAt);
        vault.settleObligation(ob);
        assertEq(probe.seen(), vault.treasury(), "settleObligation");

        uint64 expiry = uint64(block.timestamp + 1 days);
        vault.delegate(
            address(probe), 0.5 ether, expiry, _primary(vault.delegationAction(address(probe), 0.5 ether, expiry))
        );
        probe.operatorPayout(0.5 ether);
        assertEq(probe.seen(), vault.treasury(), "operatorPayout");
    }

    // --- Every route value can leave by ---------------------------------------

    /// Payouts, obligations and delegations by one root draw on one cap, and a
    /// new period refills none of them.
    function test_everySingleRootRouteDrawsOnOneCap() public {
        uint256 t0 = vault.treasury();
        _payout(bob, 2 ether, IBedrock.Signers.Primary);
        vm.warp(block.timestamp + PERIOD);
        uint64 unlockAt = uint64(block.timestamp + OBLIGATION_DELAY);
        uint256 ob =
            vault.scheduleObligation(bob, 2 ether, unlockAt, _primary(vault.obligationAction(bob, 2 ether, unlockAt)));
        vm.warp(block.timestamp + PERIOD);
        uint64 expiry = uint64(block.timestamp + 30 days);
        vault.delegate(attacker, 1 ether, expiry, _primary(vault.delegationAction(attacker, 1 ether, expiry)));
        assertEq(vault.available(IBedrock.Signers.Primary), 0);

        vm.warp(block.timestamp + PERIOD);
        bytes memory exceeded = abi.encodeWithSelector(ExposureBudget.ExposureExceeded.selector, 1, 0);
        IBedrock.Authorization memory a = _primary(vault.payoutAction(bob, 1));
        vm.expectRevert(exceeded);
        vault.payout(bob, 1, a);
        a = _primary(vault.obligationAction(bob, 1, unlockAt));
        vm.expectRevert(exceeded);
        vault.scheduleObligation(bob, 1, unlockAt, a);
        a = _primary(vault.delegationAction(bob, 1, expiry));
        vm.expectRevert(exceeded);
        vault.delegate(bob, 1, expiry, a);

        vm.warp(unlockAt > block.timestamp ? unlockAt : block.timestamp);
        vault.settleObligation(ob);
        vm.prank(attacker);
        vault.operatorPayout(attacker, 1 ether);
        assertEq(t0 - vault.treasury(), CAP, "the treasury lost exactly the cap");
        assertEq(bob.balance + attacker.balance, CAP);
        assertEq(vault.balanceOf(alice), 10 ether);
    }

    function test_forcedEtherOnlyAddsToTreasury() public {
        uint256 t = vault.treasury();
        // Ether that arrives without a call, as from selfdestruct or a block reward.
        vm.deal(address(vault), address(vault).balance + 1 ether);
        assertEq(vault.treasury(), t + 1 ether);
        assertEq(vault.balanceOf(alice), 10 ether);
        assertEq(vault.available(IBedrock.Signers.Primary), PERIOD_LIMIT);
    }

    /// Finding (informational): a binding obligation to an address that refuses
    /// QOR can be neither settled nor released, so its reserve stays out of the
    /// treasury for good. User funds are not involved.
    function test_bindingObligationToNonReceiverKeepsItsReserve() public {
        RevertingReceiver nr = new RevertingReceiver();
        uint64 unlockAt = uint64(block.timestamp + OBLIGATION_DELAY);
        uint256 id = vault.scheduleObligation(
            address(nr), 1 ether, unlockAt, _primary(vault.obligationAction(address(nr), 1 ether, unlockAt))
        );
        vm.warp(unlockAt);
        vm.expectRevert(BedrockVault.TransferFailed.selector);
        vault.settleObligation(id);
        vm.expectRevert(BedrockVault.NotVoid.selector);
        vault.releaseObligation(id);

        _declareFamilyFailure("after-maturity");
        vm.expectRevert(BedrockVault.NotVoid.selector);
        vault.releaseObligation(id);
        assertEq(vault.totalReserved(), 1 ether);
    }

    // --- A stolen recovery key (threat A5, outside the invariant) ------------

    /// The activation delay is time to observe, not to respond: the holder of a
    /// copied recovery key retires the primary and replaces the recovery key in
    /// one transaction, and the owner's copy then matches nothing. Users still
    /// exit with what they own.
    function test_stolenRecoveryKey_lockoutTakesOneTransaction() public {
        theirs = new LMSTestSigner(3, bytes16(keccak256("adversary-id")), keccak256("adversary-seed"));
        theirKey = theirs.publicKey();
        bytes32 reason = "lockout";
        IBedrock.Authorization memory incident = _recovery(vault.incidentAction(address(0), bytes32(0), reason));
        IBedrock.Authorization memory rotation;
        rotation.deadline = uint64(block.timestamp + 1 hours);
        rotation.recoveryKey = recoveryKey;
        bytes32 digest = _digestAt(
            IBedrock.Signers.Recovery,
            vault.rotateRecoveryAction(keccak256(theirKey)),
            vault.epoch() + 1,
            0,
            vault.recoveryNonce() + 1,
            rotation.deadline
        );
        rotation.recoverySignature = recovery.sign(leaf++, abi.encodePacked(digest));

        new AtomicLockout().run(vault, reason, incident, theirKey, rotation);
        assertEq(vault.recoveryKeyHash(), keccak256(theirKey));
        bytes32 ownerSuccessor = keccak256("owner-successor");
        IBedrock.Authorization memory owner =
            _recovery(vault.incidentAction(address(verifier), ownerSuccessor, "take-back"));
        vm.expectRevert(IBedrock.RecoveryKeyMismatch.selector);
        vault.declareIncident(address(verifier), ownerSuccessor, "take-back", owner);

        _takeOver();
        assertEq(vault.treasury(), 0);

        vm.prank(alice);
        uint256 id = vault.requestWithdrawal(10 ether);
        vm.warp(block.timestamp + WITHDRAWAL_DELAY);
        vault.claimWithdrawal(id);
        assertEq(alice.balance, 10 ether);
    }

    /// With a primary of their own, the adversary reaches full power after the delay.
    function _takeOver() internal {
        bytes memory theirPrimary = abi.encodePacked(keccak256("adversary-primary"));
        bytes32 h = keccak256(theirPrimary);
        vault.declareIncident(
            address(verifier),
            h,
            "install",
            _theirs(IBedrock.Signers.Recovery, vault.incidentAction(address(verifier), h, "install"), "", 0)
        );
        vm.warp(block.timestamp + DUAL_DELAY);
        uint256 all = vault.treasury();
        vault.payout(attacker, all, _theirs(IBedrock.Signers.Both, vault.payoutAction(attacker, all), theirPrimary, 1));
    }

    // --- Helpers ----------------------------------------------------------------

    function _digestAt(IBedrock.Signers signers, bytes32 action, uint64 e, uint64 pn, uint64 rn, uint64 deadline)
        internal
        view
        returns (bytes32)
    {
        bytes32 typehash = keccak256(
            "Authorization(uint8 signers,bytes32 action,uint64 epoch,uint64 primaryNonce,uint64 recoveryNonce,uint64 deadline)"
        );
        bytes32 structHash = keccak256(abi.encode(typehash, uint8(signers), action, e, pn, rn, deadline));
        return keccak256(abi.encodePacked(hex"1901", vault.domainSeparator(), structHash));
    }

    function _theirs(IBedrock.Signers signers, bytes32 action, bytes memory primary, uint32 recLeaf)
        internal
        view
        returns (IBedrock.Authorization memory a)
    {
        a.deadline = uint64(block.timestamp + 1 hours);
        bytes32 digest = vault.authorizationDigest(signers, action, a.deadline);
        if (uint8(signers) & 1 != 0) {
            a.primaryKey = primary;
            a.primarySignature = verifier.sign(primary, digest);
        }
        a.recoveryKey = theirKey;
        a.recoverySignature = theirs.sign(recLeaf, abi.encodePacked(digest));
    }
}
