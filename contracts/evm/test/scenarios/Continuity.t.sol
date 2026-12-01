// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC7913SignatureVerifier} from "../../src/interfaces/IERC7913SignatureVerifier.sol";
import {IBedrock} from "../../src/core/IBedrock.sol";
import {ExposureBudget} from "../../src/core/ExposureBudget.sol";
import {BedrockVault} from "../../src/examples/BedrockVault.sol";
import {VerifyStatus} from "../../src/verify/VerifyStatus.sol";
import {BedrockFixture} from "../utils/BedrockFixture.sol";
import {MockPrimaryVerifier} from "../utils/Mocks.sol";

/// Local simulations of the evidence scenarios. Compromise is modelled by
/// handing the attacker the primary key or by switching the mock verifier's
/// behaviour; nothing here is a statement about ML-DSA itself.
contract ContinuityScenariosTest is BedrockFixture {
    uint256 internal requestId;
    uint256 internal legitObligation;

    /// Legitimate state that must survive: Alice's balance and a pending
    /// withdrawal, plus an obligation that matured before any incident.
    function setUp() public override {
        super.setUp();
        vm.prank(alice);
        requestId = vault.requestWithdrawal(3 ether);
        legitObligation = vault.scheduleObligation(
            bob,
            1 ether,
            uint64(block.timestamp + 10 days),
            _primary(vault.obligationAction(bob, 1 ether, uint64(block.timestamp + 10 days)))
        );
        vm.warp(block.timestamp + OBLIGATION_DELAY);
        assertTrue(vault.isBinding(legitObligation));
    }

    function _assertLegitimateStateIntact() internal {
        assertEq(vault.balanceOf(alice), 7 ether, "alice balance");
        vm.warp(block.timestamp + 30 days);
        uint256 before = alice.balance;
        vm.prank(relayer);
        vault.claimWithdrawal(requestId);
        assertEq(alice.balance - before, 3 ether, "pending withdrawal paid");
        before = bob.balance;
        vault.settleObligation(legitObligation);
        assertEq(bob.balance - before, 1 ether, "matured obligation paid");
        vm.prank(alice);
        vault.requestWithdrawal(7 ether);
    }

    /// The attacker's whole playbook with a working primary signature.
    function _attack(bytes memory key) internal returns (uint256 stolen, uint256 pendingId) {
        uint256 before = attacker.balance;
        vault.payout(
            attacker, 2 ether, _authFor(vault, IBedrock.Signers.Primary, vault.payoutAction(attacker, 2 ether), key)
        );
        // Over budget: refused.
        IBedrock.Authorization memory a =
            _authFor(vault, IBedrock.Signers.Primary, vault.payoutAction(attacker, 10 ether), key);
        vm.expectRevert();
        vault.payout(attacker, 10 ether, a);
        // A queued obligation to itself, and a delegation to itself.
        vm.warp(block.timestamp + PERIOD);
        pendingId = vault.scheduleObligation(
            attacker,
            1 ether,
            uint64(block.timestamp),
            _authFor(
                vault, IBedrock.Signers.Primary, vault.obligationAction(attacker, 1 ether, uint64(block.timestamp)), key
            )
        );
        vault.delegate(
            attacker,
            1 ether,
            uint64(block.timestamp + 30 days),
            _authFor(
                vault,
                IBedrock.Signers.Primary,
                vault.delegationAction(attacker, 1 ether, uint64(block.timestamp + 30 days)),
                key
            )
        );
        // Neither recovery-root replacement nor loosening is reachable alone.
        bytes memory rogue = abi.encodePacked(uint32(6), uint32(3), bytes16(0), bytes32(uint256(666)));
        a = _authFor(vault, IBedrock.Signers.Primary, vault.rotateRecoveryAction(keccak256(rogue)), key);
        vm.expectRevert(IBedrock.DualRequired.selector);
        vault.rotateRecoveryKey(rogue, a);
        ExposureBudget.Policy memory loose = ExposureBudget.Policy(100 ether, 100 ether, PERIOD);
        a = _authFor(vault, IBedrock.Signers.Primary, vault.policyAction(loose, true), key);
        vm.expectRevert(IBedrock.DualRequired.selector);
        vault.setPolicy(loose, a);
        stolen = attacker.balance - before;
    }

    // S1: one primary key leaks; the family is fine.
    function test_S1_individualKeyCompromise() public {
        (uint256 stolen, uint256 pending) = _attack(primaryKey);
        assertLe(stolen, CAP);

        vm.prank(relayer);
        _declareKeyCompromise("successor ml-dsa key");
        assertTrue(vault.isVoid(pending));
        vault.releaseObligation(pending);
        vm.prank(attacker);
        vm.expectRevert(BedrockVault.DelegationInvalid.selector);
        vault.operatorPayout(attacker, 1);

        IBedrock.Authorization memory a = _primary(vault.payoutAction(attacker, 1 ether));
        vm.expectRevert(IBedrock.PrimaryKeyMismatch.selector);
        vault.payout(attacker, 1 ether, a);

        _assertLegitimateStateIntact();
        assertEq(vault.totalReserved(), 0);
    }

    // S2: every ML-DSA key is forgeable (modelled as a verifier that accepts anything).
    function test_S2_familyFailureVerifierAcceptsForgeries() public {
        verifier.setBehaviour(MockPrimaryVerifier.Behaviour.AcceptsForgeries);
        bytes memory anyKey = primaryKey;
        (uint256 stolen, uint256 pending) = _attack(anyKey);
        assertLe(stolen, CAP);

        // Forged primary + forged anything still cannot reach the recovery root.
        bytes32 rogueReason = "attacker";
        IBedrock.Authorization memory a = _primary(vault.incidentAction(attacker, keccak256("x"), rogueReason));
        vm.expectRevert(IBedrock.RecoveryRequired.selector);
        vault.declareIncident(attacker, keccak256("x"), rogueReason, a);

        vm.prank(relayer);
        _declareFamilyFailure("ml-dsa-forgery");
        assertEq(uint8(vault.mode()), uint8(IBedrock.Mode.Recovery));
        assertTrue(vault.isVoid(pending));

        // Recovery mode never consults the failed verifier.
        a = _primary(vault.payoutAction(attacker, 1 ether));
        vm.expectRevert(IBedrock.PrimaryUnavailable.selector);
        vault.payout(attacker, 1 ether, a);

        // A legitimate consequential operation under the surviving root, relayed by a third party.
        IBedrock.Authorization memory r = _recovery(vault.payoutAction(bob, 2 ether));
        vm.prank(relayer);
        vault.payout(bob, 2 ether, r);
        assertEq(bob.balance, 2 ether);
        _assertLegitimateStateIntact();
    }

    function test_S2_recoveryModeMakesNoCallToPrimaryVerifier() public {
        _declareFamilyFailure("ml-dsa-forgery");
        IBedrock.Authorization memory r = _recovery(vault.payoutAction(bob, 1 ether));
        vm.expectCall(address(verifier), abi.encodeWithSelector(IERC7913SignatureVerifier.verify.selector), 0);
        vault.payout(bob, 1 ether, r);
    }

    // S3: the verifier rejects valid signatures (an outage or a defect such as
    // the empty-message behaviour Rivet reported in pqcVerify).
    function test_S3_verifierRejectsValidSignatures() public {
        verifier.setBehaviour(MockPrimaryVerifier.Behaviour.RejectsAll);
        IBedrock.Authorization memory a = _primary(vault.payoutAction(bob, 1 ether));
        vm.expectRevert(IBedrock.PrimarySignatureInvalid.selector);
        vault.payout(bob, 1 ether, a);

        _declareFamilyFailure("ml-dsa-outage");
        _payout(bob, 1 ether, IBedrock.Signers.Recovery);
        assertEq(bob.balance, 1 ether);
        _assertLegitimateStateIntact();

        // Later the recovery root installs a fixed verifier and normal operation resumes.
        MockPrimaryVerifier repaired = new MockPrimaryVerifier();
        bytes memory successor = "post-fix ml-dsa key";
        bytes32 h = keccak256(successor);
        vault.declareIncident(
            address(repaired), h, "restore", _recovery(vault.incidentAction(address(repaired), h, "restore"))
        );
        assertEq(uint8(vault.mode()), uint8(IBedrock.Mode.Normal));
        verifier = repaired;
        vault.payout(
            bob, 1 ether, _authFor(vault, IBedrock.Signers.Primary, vault.payoutAction(bob, 1 ether), successor)
        );
    }

    // S4: replayed and invalid recovery attempts.
    function test_S4_replayAndInvalidRecovery() public {
        bytes32 action = vault.incidentAction(address(0), bytes32(0), "drill");
        IBedrock.Authorization memory a = _recovery(action);
        vault.declareIncident(address(0), bytes32(0), "drill", a);
        vm.expectRevert();
        vault.declareIncident(address(0), bytes32(0), "drill", a);

        IBedrock.Authorization memory bad = _recovery(action);
        bad.recoverySignature[100] ^= 0x01;
        vm.expectRevert(abi.encodeWithSelector(IBedrock.RecoverySignatureInvalid.selector, VerifyStatus.RootMismatch));
        vault.declareIncident(address(0), bytes32(0), "drill", bad);

        IBedrock.Authorization memory truncated = _recovery(action);
        truncated.recoverySignature = hex"0000000100000003";
        vm.expectRevert(
            abi.encodeWithSelector(IBedrock.RecoverySignatureInvalid.selector, VerifyStatus.SignatureLength)
        );
        vault.declareIncident(address(0), bytes32(0), "drill", truncated);
    }

    // S5: forged primary cannot change the recovery root, even in family failure.
    function test_S5_unauthorizedRecoveryRootModification() public {
        verifier.setBehaviour(MockPrimaryVerifier.Behaviour.AcceptsForgeries);
        bytes memory rogue = abi.encodePacked(uint32(6), uint32(3), bytes16(0), bytes32(uint256(666)));
        IBedrock.Authorization memory a = _primary(vault.rotateRecoveryAction(keccak256(rogue)));
        a.recoveryKey = rogue;
        a.recoverySignature = new bytes(2508);
        vm.expectRevert(IBedrock.RecoveryKeyMismatch.selector);
        vault.rotateRecoveryKey(rogue, a);
        assertEq(vault.recoveryKeyHash(), keccak256(recoveryKey));
    }

    // S6: an interrupted recovery leaves state unchanged and can be retried.
    function test_S6_interruptedRecoveryIsRetryable() public {
        bytes32 action = vault.incidentAction(address(0), bytes32(0), "retry");
        IBedrock.Authorization memory a = _recovery(action);
        (bool ok,) = address(vault).call{gas: 60_000}(
            abi.encodeCall(vault.declareIncident, (address(0), bytes32(0), "retry", a))
        );
        assertFalse(ok);
        assertEq(vault.epoch(), 0);
        assertEq(vault.recoveryNextLeaf(), 0);
        // The same signed authorization still lands while its deadline holds.
        vault.declareIncident(address(0), bytes32(0), "retry", a);
        assertEq(vault.epoch(), 1);

        // Expired: the signer moves to a fresh leaf rather than re-signing the old one.
        bytes32 restore = vault.incidentAction(address(verifier), keccak256(primaryKey), "restore");
        IBedrock.Authorization memory late = _recovery(restore);
        vm.warp(late.deadline + 1);
        vm.expectRevert(IBedrock.AuthorizationExpired.selector);
        vault.declareIncident(address(verifier), keccak256(primaryKey), "restore", late);
        vault.declareIncident(address(verifier), keccak256(primaryKey), "restore", _recovery(restore));
        assertEq(vault.recoveryNextLeaf(), 3);
    }

    // S8: once retired, the old authority has no move that restores itself.
    function test_S8_retiredAuthorityCannotReverse() public {
        IBedrock.Authorization memory preSigned = _primary(vault.payoutAction(attacker, 1 ether));
        _declareFamilyFailure("retire");
        vm.expectRevert(IBedrock.PrimaryUnavailable.selector);
        vault.payout(attacker, 1 ether, preSigned);

        bytes32 h = keccak256(primaryKey);
        IBedrock.Authorization memory back = _primary(vault.incidentAction(address(verifier), h, "undo"));
        vm.expectRevert(IBedrock.PrimaryUnavailable.selector);
        vault.declareIncident(address(verifier), h, "undo", back);

        // Successor installed; a signature made for epoch 0 stays dead in epoch 2.
        _declareKeyCompromise("successor");
        preSigned.primaryKey = "successor";
        vm.expectRevert(IBedrock.PrimarySignatureInvalid.selector);
        vault.payout(attacker, 1 ether, preSigned);
        assertEq(vault.epoch(), 2);
    }

    // Long absence: with the owner away for a year the attacker's take is the cap.
    function test_longOwnerAbsenceIsBoundedByCap() public {
        uint256 before = attacker.balance;
        for (uint256 day = 0; day < 365; ++day) {
            uint256 room = vault.available(IBedrock.Signers.Primary);
            if (room > 0) _payout(attacker, room, IBedrock.Signers.Primary);
            vm.warp(block.timestamp + PERIOD);
        }
        assertEq(attacker.balance - before, CAP - 1 ether);
    }
}
