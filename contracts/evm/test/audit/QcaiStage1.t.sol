// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IBedrock} from "../../src/core/IBedrock.sol";
import {ExposureBudget} from "../../src/core/ExposureBudget.sol";
import {IERC7913SignatureVerifier} from "../../src/interfaces/IERC7913SignatureVerifier.sol";
import {VerifyStatus} from "../../src/verify/VerifyStatus.sol";
import {BedrockFixture} from "../utils/BedrockFixture.sol";
import {VerifyHarness} from "../utils/VerifyHarness.sol";

/// Holds one usage record so ExposureBudget can be driven with any policy.
contract BudgetHarness {
    using ExposureBudget for ExposureBudget.Usage;

    ExposureBudget.Usage public usage;

    function charge(ExposureBudget.Policy calldata policy, uint256 amount) external {
        usage.charge(policy, amount);
    }

    function available(ExposureBudget.Policy calldata policy) external view returns (uint256) {
        return ExposureBudget.available(usage, policy);
    }
}

/// A primary verifier that answers in each malformed way the core must refuse.
contract MalformedVerifier {
    enum Answer {
        Reverts,
        Empty,
        Short,
        Long,
        DirtyPadding,
        WrongSelector,
        Canonical
    }

    Answer public answer;

    function setAnswer(Answer a) external {
        answer = a;
    }

    fallback(bytes calldata) external returns (bytes memory) {
        Answer a = answer;
        bytes32 magic = bytes32(IERC7913SignatureVerifier.verify.selector);
        if (a == Answer.Reverts) revert();
        if (a == Answer.Empty) return "";
        if (a == Answer.Short) return abi.encodePacked(bytes4(magic));
        if (a == Answer.Long) return abi.encodePacked(magic, bytes32(0));
        if (a == Answer.DirtyPadding) return abi.encodePacked(magic | bytes32(uint256(1)));
        if (a == Answer.WrongSelector) return abi.encodePacked(bytes32(bytes4(0xffffffff)));
        return abi.encodePacked(magic);
    }
}

/// One test per QCAI Stage 1 finding (docs/audit/qcai-stage-1-2026-12-01.pdf),
/// pinning the behaviour our response in docs/AUDIT.md relies on.
contract QcaiStage1Test is BedrockFixture {
    // F1 (High), "missing access control on declareIncident": the caller is
    // irrelevant by design; only the recovery root's signature declares.
    function testFuzz_F1_onlyTheRecoverySignatureDeclaresWhoeverSubmits(address caller) public {
        bytes32 reason = "qcai-f1";
        bytes32 action = vault.incidentAction(address(0), bytes32(0), reason);

        IBedrock.Authorization memory none;
        none.deadline = uint64(block.timestamp + 1 hours);
        vm.expectRevert(IBedrock.NoSignature.selector);
        vm.prank(caller);
        vault.declareIncident(address(0), bytes32(0), reason, none);

        IBedrock.Authorization memory primaryOnly = _primary(action);
        vm.expectRevert(IBedrock.RecoveryRequired.selector);
        vm.prank(caller);
        vault.declareIncident(address(0), bytes32(0), reason, primaryOnly);

        IBedrock.Authorization memory otherAction = _recovery(vault.incidentAction(address(0), bytes32(0), "other"));
        vm.expectRevert(abi.encodeWithSelector(IBedrock.RecoverySignatureInvalid.selector, VerifyStatus.RootMismatch));
        vm.prank(caller);
        vault.declareIncident(address(0), bytes32(0), reason, otherAction);

        IBedrock.Authorization memory valid = _recovery(action);
        vm.prank(caller);
        vault.declareIncident(address(0), bytes32(0), reason, valid);
        assertEq(uint8(vault.mode()), uint8(IBedrock.Mode.Recovery));
        assertEq(vault.epoch(), 1);
    }

    // F2 (Medium), "potential overflow in the exposure budget": any valid
    // policy, any amounts, any gaps. A charge either fits or reverts with
    // ExposureExceeded, never with an arithmetic panic, and spending never
    // passes the limits.
    function testFuzz_F2_chargeFitsOrIsRefusedNeverOverflows(
        uint128 periodLimit,
        uint128 cap,
        uint64 periodLength,
        uint256[4] memory amounts,
        uint32[4] memory gaps
    ) public {
        cap = uint128(bound(cap, periodLimit, type(uint128).max));
        periodLength = uint64(bound(periodLength, 1, type(uint64).max));
        ExposureBudget.Policy memory p = ExposureBudget.Policy(periodLimit, cap, periodLength);
        BudgetHarness h = new BudgetHarness();
        for (uint256 i; i < 4; ++i) {
            vm.warp(block.timestamp + gaps[i]);
            uint256 amount = i % 2 == 0 ? bound(amounts[i], 0, uint256(cap) + 1) : amounts[i];
            uint256 room = h.available(p);
            try h.charge(p, amount) {
                assertLe(amount, room);
            } catch (bytes memory err) {
                assertEq(err, abi.encodeWithSelector(ExposureBudget.ExposureExceeded.selector, amount, room));
            }
            (uint128 periodSpent, uint128 capSpent,) = h.usage();
            assertLe(periodSpent, periodLimit);
            assertLe(capSpent, cap);
        }
    }

    function test_F2_largestPolicyChargesExactlyToItsBound() public {
        uint128 max = type(uint128).max;
        ExposureBudget.Policy memory p = ExposureBudget.Policy(max, max, 1 days);
        BudgetHarness h = new BudgetHarness();
        h.charge(p, max - 1);
        h.charge(p, 1);
        vm.expectRevert(abi.encodeWithSelector(ExposureBudget.ExposureExceeded.selector, 1, 0));
        h.charge(p, 1);
        vm.expectRevert(abi.encodeWithSelector(ExposureBudget.ExposureExceeded.selector, type(uint256).max, 0));
        h.charge(p, type(uint256).max);
        vm.warp(block.timestamp + 1 days);
        assertEq(h.available(p), 0);
    }

    // F3 (Medium), "unchecked return values from external calls": the core
    // accepts the primary verifier's answer only as the exact zero-padded
    // ERC-7913 selector. (MLDSAVerifier's own check of pqcVerify is in
    // test/verify/MLDSAVerifier.t.sol.)
    function test_F3_onlyTheCanonicalVerifierAnswerIsAccepted() public {
        vm.etch(address(verifier), address(new MalformedVerifier()).code);
        MalformedVerifier m = MalformedVerifier(address(verifier));
        IBedrock.Authorization memory a;
        a.deadline = uint64(block.timestamp + 1 hours);
        a.primaryKey = primaryKey;
        a.primarySignature = hex"01";
        for (uint8 i; i < uint8(MalformedVerifier.Answer.Canonical); ++i) {
            m.setAnswer(MalformedVerifier.Answer(i));
            vm.expectRevert(IBedrock.PrimarySignatureInvalid.selector);
            vault.payout(bob, 1 ether, a);
        }
        m.setAnswer(MalformedVerifier.Answer.Canonical);
        vault.payout(bob, 1 ether, a);
        assertEq(bob.balance, 1 ether);
    }

    // F4 (Low), "unbounded loop in HSS": the level count is checked against
    // MAX_LEVELS (8) before the loop, so at most 7 child keys are verified.
    function testFuzz_F4_levelCountsAboveEightAreRefusedBeforeAnyHashing(uint32 levels) public {
        levels = uint32(bound(levels, 9, type(uint32).max));
        VerifyHarness h = new VerifyHarness();
        bytes memory key = bytes.concat(bytes4(levels), new bytes(56));
        bytes memory sig = bytes.concat(bytes4(levels - 1), new bytes(4096));
        uint256 before = gasleft();
        assertEq(uint8(h.hss(key, "m", sig)), uint8(VerifyStatus.UnsupportedLevels));
        assertLt(before - gasleft(), 20_000);
        assertEq(uint8(h.hss(bytes.concat(bytes4(0), new bytes(56)), "m", sig)), uint8(VerifyStatus.UnsupportedLevels));
    }

    // F5 (Info), "race condition in recovery key rotation": transactions are
    // atomic and the rotation makes only static calls. Two rotations signed
    // against the same nonces cannot both apply.
    function test_F5_twoRotationsSignedTogetherCannotBothApply() public {
        bytes memory k1 = abi.encodePacked(uint32(6), uint32(3), bytes16(0), bytes32(uint256(1)));
        bytes memory k2 = abi.encodePacked(uint32(6), uint32(3), bytes16(0), bytes32(uint256(2)));
        IBedrock.Authorization memory a1 = _both(vault.rotateRecoveryAction(keccak256(k1)));
        IBedrock.Authorization memory a2 = _both(vault.rotateRecoveryAction(keccak256(k2)));
        vault.rotateRecoveryKey(k1, a1);
        vm.expectRevert(IBedrock.PrimarySignatureInvalid.selector);
        vault.rotateRecoveryKey(k2, a2);
        assertEq(vault.recoveryKeyHash(), keccak256(k1));
        assertEq(vault.recoveryNextLeaf(), 0);
    }
}
