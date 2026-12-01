// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IBedrock} from "../../src/core/IBedrock.sol";
import {BedrockFixture} from "../utils/BedrockFixture.sol";
import {BedrockHandler} from "./BedrockHandler.sol";

/// The Bedrock Continuity Invariant, checked after every step of random
/// call sequences. Property-based testing over the reference vault, not a
/// formal proof.
/// forge-config: default.invariant.runs = 48
/// forge-config: default.invariant.depth = 40
/// forge-config: default.invariant.fail-on-revert = true
contract BedrockInvariantsTest is BedrockFixture {
    BedrockHandler internal handler;

    function setUp() public override {
        super.setUp();
        handler = new BedrockHandler(vault, verifier, recovery, primaryKey);
        // The fixture's deposit belongs to alice, who is not a handler user.
        targetContract(address(handler));
        excludeSender(address(vault));
    }

    /// I1 Solvency: the vault always holds every user, request and obligation claim.
    function invariant_solvent() public view {
        assertGe(
            address(vault).balance, vault.totalDeposits() + vault.totalPendingWithdrawals() + vault.totalReserved()
        );
    }

    /// I2 User entitlement: no authority action changes what users are owed.
    function invariant_userEntitlementsExact() public view {
        assertEq(vault.totalDeposits(), handler.sumBalances() + vault.balanceOf(alice));
        assertEq(vault.balanceOf(alice), 10 ether);
        assertEq(vault.totalPendingWithdrawals(), handler.ghostPending());
        assertEq(handler.ghostUserClaimMismatch(), 0);
    }

    /// I3 Bounded single-family exposure since the last dual checkpoint.
    function invariant_singleFamilyExposureBounded() public view {
        assertLe(handler.ghostSingleSinceCheckpoint(0), CAP);
        assertLe(handler.ghostSingleSinceCheckpoint(1), CAP);
    }

    /// I4 Reserved funds equal open obligations.
    function invariant_reservesMatchObligations() public view {
        assertEq(vault.totalReserved(), handler.ghostReserved());
    }

    /// I5 Epoch and recovery leaf only move forward.
    function invariant_monotoneCounters() public {
        assertTrue(handler.observeMonotone());
    }

    /// I6 Mode and primary agree: Recovery mode means no primary verifier.
    function invariant_modeConsistent() public view {
        bool recoveryMode = vault.mode() == IBedrock.Mode.Recovery;
        assertEq(recoveryMode, vault.primaryVerifier() == address(0));
    }

    /// I7 The recovery root is never replaced (the handler has no dual rotation).
    function invariant_recoveryRootFixed() public view {
        assertEq(vault.recoveryKeyHash(), keccak256(recoveryKey));
    }

    /// I8 Recovery liveness: from any reachable state the recovery root can
    /// still declare an incident.
    function invariant_recoveryRootCanAlwaysDeclare() public {
        uint256 snap = vm.snapshotState();
        bytes32 reason = "liveness-probe";
        uint64 deadline = uint64(block.timestamp + 1);
        bytes32 digest = vault.authorizationDigest(
            IBedrock.Signers.Recovery, vault.incidentAction(address(0), bytes32(0), reason), deadline
        );
        IBedrock.Authorization memory a;
        a.deadline = deadline;
        a.recoveryKey = recoveryKey;
        a.recoverySignature = recovery.sign(31, abi.encodePacked(digest));
        vault.declareIncident(address(0), bytes32(0), reason, a);
        assertEq(uint8(vault.mode()), uint8(IBedrock.Mode.Recovery));
        vm.revertToState(snap);
    }
}
