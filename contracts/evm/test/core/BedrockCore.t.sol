// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IBedrock} from "../../src/core/IBedrock.sol";
import {ExposureBudget} from "../../src/core/ExposureBudget.sol";
import {BedrockVault} from "../../src/examples/BedrockVault.sol";
import {VerifyStatus} from "../../src/verify/VerifyStatus.sol";
import {BedrockFixture} from "../utils/BedrockFixture.sol";
import {MockPqcRegistry, MockPrimaryVerifier} from "../utils/Mocks.sol";

/// The authorization rules of Bedrock Core, one rule per test.
contract BedrockCoreTest is BedrockFixture {
    using ExposureBudget for ExposureBudget.Policy;

    // --- Who may do what -------------------------------------------------

    function test_primaryAlonePaysWithinBudget() public {
        _payout(bob, 1 ether, IBedrock.Signers.Primary);
        assertEq(bob.balance, 1 ether);
        assertEq(vault.available(IBedrock.Signers.Primary), 1 ether);
    }

    function test_primaryAloneCannotExceedPeriodLimit() public {
        _payout(bob, 2 ether, IBedrock.Signers.Primary);
        IBedrock.Authorization memory a = _primary(vault.payoutAction(bob, 1));
        vm.expectRevert(abi.encodeWithSelector(ExposureBudget.ExposureExceeded.selector, 1, 0));
        vault.payout(bob, 1, a);
    }

    function test_primaryAloneCannotExceedCapAcrossPeriods() public {
        for (uint256 i = 0; i < 2; ++i) {
            _payout(bob, 2 ether, IBedrock.Signers.Primary);
            vm.warp(block.timestamp + PERIOD);
        }
        _payout(bob, 1 ether, IBedrock.Signers.Primary);
        vm.warp(block.timestamp + 365 days);
        IBedrock.Authorization memory a = _primary(vault.payoutAction(bob, 1));
        vm.expectRevert(abi.encodeWithSelector(ExposureBudget.ExposureExceeded.selector, 1, 0));
        vault.payout(bob, 1, a);
        assertEq(bob.balance, CAP);
    }

    function test_bothRootsAreUnbounded() public {
        _payout(bob, 15 ether, IBedrock.Signers.Both);
        assertEq(bob.balance, 15 ether);
        assertEq(vault.available(IBedrock.Signers.Primary), PERIOD_LIMIT);
    }

    function test_recoveryAloneHasItsOwnBudget() public {
        _payout(bob, 2 ether, IBedrock.Signers.Primary);
        _payout(bob, 2 ether, IBedrock.Signers.Recovery);
        assertEq(vault.available(IBedrock.Signers.Recovery), 0);
        assertEq(vault.available(IBedrock.Signers.Primary), 0);
    }

    function test_checkpointNeedsBothAndResetsCaps() public {
        _payout(bob, 2 ether, IBedrock.Signers.Primary);
        IBedrock.Authorization memory a = _primary(vault.checkpointAction());
        vm.expectRevert(IBedrock.DualRequired.selector);
        vault.checkpoint(a);
        vault.checkpoint(_both(vault.checkpointAction()));
        vm.warp(block.timestamp + PERIOD);
        assertEq(vault.available(IBedrock.Signers.Primary), PERIOD_LIMIT);
    }

    // --- Policy: tighten alone, loosen together, incident restores ---------

    function test_eitherRootMayTightenButNotLoosen() public {
        ExposureBudget.Policy memory tight = ExposureBudget.Policy(1 ether, 2 ether, PERIOD);
        vault.tightenPolicy(tight, _primary(vault.policyAction(tight, false)));
        assertEq(vault.available(IBedrock.Signers.Primary), 1 ether);

        IBedrock.Authorization memory a = _primary(vault.policyAction(_policy(), false));
        vm.expectRevert(IBedrock.PolicyNotTighter.selector);
        vault.tightenPolicy(_policy(), a);

        a = _primary(vault.policyAction(_policy(), true));
        vm.expectRevert(IBedrock.DualRequired.selector);
        vault.setPolicy(_policy(), a);
    }

    function test_primaryCannotStarveRecoveryByTightening() public {
        ExposureBudget.Policy memory zero = ExposureBudget.Policy(0, 0, PERIOD);
        vault.tightenPolicy(zero, _primary(vault.policyAction(zero, false)));
        assertEq(vault.available(IBedrock.Signers.Recovery), 0);
        _declareFamilyFailure("verifier-forgery");
        assertEq(vault.available(IBedrock.Signers.Recovery), PERIOD_LIMIT);
    }

    // --- Recovery root integrity ---------------------------------------------

    function test_primaryAloneCannotRotateRecoveryKey() public {
        bytes memory newKey = abi.encodePacked(uint32(6), uint32(3), bytes16(0), bytes32(uint256(1)));
        IBedrock.Authorization memory a = _primary(vault.rotateRecoveryAction(keccak256(newKey)));
        vm.expectRevert(IBedrock.DualRequired.selector);
        vault.rotateRecoveryKey(newKey, a);
    }

    function test_recoveryAloneCannotRotateWhilePrimaryHealthy() public {
        bytes memory newKey = abi.encodePacked(uint32(6), uint32(3), bytes16(0), bytes32(uint256(1)));
        IBedrock.Authorization memory a = _recovery(vault.rotateRecoveryAction(keccak256(newKey)));
        vm.expectRevert(IBedrock.DualRequired.selector);
        vault.rotateRecoveryKey(newKey, a);
    }

    function test_rotationRejectsMalformedKey() public {
        bytes memory bad = abi.encodePacked(uint32(6), uint32(9), bytes16(0), bytes32(uint256(1)));
        IBedrock.Authorization memory a = _both(vault.rotateRecoveryAction(keccak256(bad)));
        vm.expectRevert(IBedrock.InvalidRecoveryKey.selector);
        vault.rotateRecoveryKey(bad, a);
    }

    function test_primaryCannotDeclareIncident() public {
        bytes32 action = vault.incidentAction(address(0), bytes32(0), "x");
        IBedrock.Authorization memory a = _primary(action);
        vm.expectRevert(IBedrock.RecoveryRequired.selector);
        vault.declareIncident(address(0), bytes32(0), "x", a);
    }

    // --- Replay and binding ----------------------------------------------------

    function test_authorizationIsSingleUse() public {
        IBedrock.Authorization memory a = _primary(vault.payoutAction(bob, 1 ether));
        vault.payout(bob, 1 ether, a);
        vm.expectRevert(IBedrock.PrimarySignatureInvalid.selector);
        vault.payout(bob, 1 ether, a);
    }

    function test_recoveryLeafCannotBeReused() public {
        IBedrock.Authorization memory a = _recovery(vault.payoutAction(bob, 1 ether));
        vault.payout(bob, 1 ether, a);
        // Same leaf, fresh digest: valid LMS signature, refused by the leaf rule.
        leaf--;
        IBedrock.Authorization memory b = _recovery(vault.payoutAction(bob, 1 ether));
        vm.expectRevert(abi.encodeWithSelector(IBedrock.RecoveryLeafUsed.selector, uint32(0), uint32(1)));
        vault.payout(bob, 1 ether, b);
    }

    function test_recoveryMaySkipLeavesForward() public {
        leaf = 7;
        _payout(bob, 1 ether, IBedrock.Signers.Recovery);
        assertEq(vault.recoveryNextLeaf(), 8);
    }

    function test_signatureBoundToAction() public {
        IBedrock.Authorization memory a = _primary(vault.payoutAction(bob, 1 ether));
        vm.expectRevert(IBedrock.PrimarySignatureInvalid.selector);
        vault.payout(attacker, 1 ether, a);
        IBedrock.Authorization memory r = _recovery(vault.payoutAction(bob, 1 ether));
        vm.expectRevert(abi.encodeWithSelector(IBedrock.RecoverySignatureInvalid.selector, VerifyStatus.RootMismatch));
        vault.payout(bob, 2 ether, r);
    }

    function test_signatureBoundToContractAndChain() public {
        BedrockVault other = _deployVault(address(0));
        IBedrock.Authorization memory a = _recovery(vault.payoutAction(bob, 1 ether));
        vm.deal(address(other), 5 ether);
        vm.expectRevert(abi.encodeWithSelector(IBedrock.RecoverySignatureInvalid.selector, VerifyStatus.RootMismatch));
        other.payout(bob, 1 ether, a);

        leaf--;
        IBedrock.Authorization memory b = _recovery(vault.payoutAction(bob, 1 ether));
        vm.chainId(9801);
        vm.expectRevert(abi.encodeWithSelector(IBedrock.RecoverySignatureInvalid.selector, VerifyStatus.RootMismatch));
        vault.payout(bob, 1 ether, b);
    }

    function test_signatureBoundToSignerSet() public {
        bytes32 action = vault.payoutAction(bob, 1 ether);
        IBedrock.Authorization memory dual = _both(action);
        dual.recoverySignature = "";
        dual.recoveryKey = "";
        vm.expectRevert(IBedrock.PrimarySignatureInvalid.selector);
        vault.payout(bob, 1 ether, dual);
    }

    function test_expiredAuthorizationRefused() public {
        IBedrock.Authorization memory a = _primary(vault.payoutAction(bob, 1 ether));
        vm.warp(a.deadline + 1);
        vm.expectRevert(IBedrock.AuthorizationExpired.selector);
        vault.payout(bob, 1 ether, a);
    }

    function test_wrongKeysRefused() public {
        IBedrock.Authorization memory a = _primary(vault.payoutAction(bob, 1 ether));
        a.primaryKey = "other";
        vm.expectRevert(IBedrock.PrimaryKeyMismatch.selector);
        vault.payout(bob, 1 ether, a);
        IBedrock.Authorization memory r = _recovery(vault.payoutAction(bob, 1 ether));
        r.recoveryKey = abi.encodePacked(uint32(5), uint32(3), bytes16(0), bytes32(0));
        vm.expectRevert(IBedrock.RecoveryKeyMismatch.selector);
        vault.payout(bob, 1 ether, r);
    }

    // --- Lockout resistance ----------------------------------------------------

    function test_primaryActivityNeverStalesRecoverySignature() public {
        bytes32 reason = "verifier-forgery";
        IBedrock.Authorization memory incident = _recovery(vault.incidentAction(address(0), bytes32(0), reason));
        for (uint256 i = 0; i < 5; ++i) {
            ExposureBudget.Policy memory p = ExposureBudget.Policy(1 ether, 2 ether, PERIOD + uint64(i));
            vault.tightenPolicy(p, _primary(vault.policyAction(p, false)));
        }
        vault.declareIncident(address(0), bytes32(0), reason, incident);
        assertEq(uint8(vault.mode()), uint8(IBedrock.Mode.Recovery));
    }

    // --- Successor and dual activation -----------------------------------------

    function test_successorCountsTowardDualOnlyAfterDelay() public {
        bytes memory successor = "successor ml-dsa key";
        _declareKeyCompromise(successor);
        assertEq(uint8(vault.mode()), uint8(IBedrock.Mode.Normal));

        IBedrock.Authorization memory a =
            _authFor(vault, IBedrock.Signers.Both, vault.payoutAction(bob, 1 ether), successor);
        vm.expectRevert(
            abi.encodeWithSelector(IBedrock.PrimaryNotYetDualCapable.selector, uint64(block.timestamp + DUAL_DELAY))
        );
        vault.payout(bob, 1 ether, a);

        vault.payout(
            bob, 1 ether, _authFor(vault, IBedrock.Signers.Primary, vault.payoutAction(bob, 1 ether), successor)
        );
        vm.warp(block.timestamp + DUAL_DELAY);
        vault.payout(bob, 1 ether, _authFor(vault, IBedrock.Signers.Both, vault.payoutAction(bob, 1 ether), successor));
        assertEq(bob.balance, 2 ether);
    }

    function test_successorInheritsPrimaryBudgetUsage() public {
        _payout(bob, 2 ether, IBedrock.Signers.Primary);
        _declareKeyCompromise("successor");
        assertEq(vault.available(IBedrock.Signers.Primary), 0);
    }

    // --- Registry enrollment (x/pqc pqcKeyStatus) --------------------------------

    function test_enrollmentRequiresProvenRegisteredKey() public {
        MockPqcRegistry registry = new MockPqcRegistry();
        vm.etch(address(0x0a02), address(registry).code);
        MockPqcRegistry(address(0x0a02)).set(alice, primaryKey, false);
        vm.expectRevert(IBedrock.RegistryKeyMismatch.selector);
        _deployVault(alice);

        MockPqcRegistry(address(0x0a02)).set(alice, "different", true);
        vm.expectRevert(IBedrock.RegistryKeyMismatch.selector);
        _deployVault(alice);

        MockPqcRegistry(address(0x0a02)).set(alice, primaryKey, true);
        assertEq(_deployVault(alice).primaryKeyHash(), keccak256(primaryKey));
    }

    function test_constructorRejectsBadConfig() public {
        vm.expectRevert(IBedrock.InvalidRecoveryKey.selector);
        new BedrockVault(address(verifier), primaryKey, address(0), hex"00", _policy(), 0, 0, 1);
        vm.expectRevert(IBedrock.InvalidPolicy.selector);
        new BedrockVault(
            address(verifier), primaryKey, address(0), recoveryKey, ExposureBudget.Policy(2, 1, 1), 0, 0, 1
        );
        vm.expectRevert(BedrockVault.DelayTooShort.selector);
        new BedrockVault(address(verifier), primaryKey, address(0), recoveryKey, _policy(), 0, 0, 0);
    }

    function test_manifestReflectsState() public {
        IBedrock.Manifest memory m = vault.manifest();
        assertEq(m.version, "bedrock-core/0.1.0");
        assertEq(m.primaryKeyHash, keccak256(primaryKey));
        assertEq(m.recoveryKeyHash, keccak256(recoveryKey));
        assertEq(m.primaryAvailable, PERIOD_LIMIT);
        _declareFamilyFailure("drill");
        m = vault.manifest();
        assertEq(uint8(m.mode), uint8(IBedrock.Mode.Recovery));
        assertEq(m.epoch, 1);
        assertEq(m.primaryVerifier, address(0));
    }
}
