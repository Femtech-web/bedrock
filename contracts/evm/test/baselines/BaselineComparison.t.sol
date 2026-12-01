// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IBedrock} from "../../src/core/IBedrock.sol";
import {BedrockVault} from "../../src/examples/BedrockVault.sol";
import {BedrockFixture} from "../utils/BedrockFixture.sol";
import {MockPrimaryVerifier} from "../utils/Mocks.sol";
import {GuardianBaselineVault, SingleRootBaselineVault} from "../../src/baselines/Baselines.sol";

/// The same attacks against three designs, each holding a 20 QOR treasury:
///  A  one ML-DSA key, rotated by itself;
///  B  Bedrock's rules with an independent ML-DSA guardian as second root;
///  C  Bedrock: ML-DSA primary + LMS recovery root.
/// Scenarios: K one primary key stolen; F every ML-DSA signature forgeable
/// (verifier accepts forgeries); O the ML-DSA verifier rejects everything.
/// Each row records what the attacker took, whether the legitimate owner
/// can still act afterwards, and whether a legitimate payout completes.
contract BaselineComparisonTest is BedrockFixture {
    struct Outcome {
        uint256 attackerTake;
        bool ownerControls;
        bool legitimatePayout;
    }

    bytes internal guardianKey = "independent ml-dsa guardian key";
    bytes internal attackerKey = "attacker ml-dsa key";
    bytes internal constant SUCCESSOR = "owner successor key";
    string internal results = "results";
    string internal json;

    // --- Baseline A ----------------------------------------------------------------

    function _runA(MockPrimaryVerifier.Behaviour b, bool attackerActs) internal returns (Outcome memory o) {
        SingleRootBaselineVault a = new SingleRootBaselineVault{value: 20 ether}(verifier, keccak256(primaryKey));
        verifier.setBehaviour(b);
        if (attackerActs) {
            uint256 before = attacker.balance;
            bytes32 d = a.digest(keccak256(abi.encode("payout", attacker, uint256(20 ether))));
            try a.payout(attacker, 20 ether, primaryKey, verifier.sign(primaryKey, d)) {} catch {}
            d = a.digest(keccak256(abi.encode("rotate", keccak256(attackerKey))));
            try a.rotate(keccak256(attackerKey), primaryKey, verifier.sign(primaryKey, d)) {} catch {}
            o.attackerTake = attacker.balance - before;
        }
        vm.deal(address(a), address(a).balance + 1 ether);
        bytes32 legit = a.digest(keccak256(abi.encode("payout", bob, uint256(1 ether))));
        uint256 bobBefore = bob.balance;
        // With forgeries accepted a payout always "works", for anyone; control is lost
        // because the owner cannot exclude the attacker.
        try a.payout(bob, 1 ether, primaryKey, verifier.sign(primaryKey, legit)) {
            o.legitimatePayout = bob.balance - bobBefore == 1 ether;
        } catch {}
        o.ownerControls = a.keyHash() == keccak256(primaryKey) && b == MockPrimaryVerifier.Behaviour.Honest;
        verifier.setBehaviour(MockPrimaryVerifier.Behaviour.Honest);
    }

    // --- Baseline B and Bedrock share the attack and the response ---------------

    function _sign(BedrockVault v, IBedrock.Signers s, bytes32 action, bytes memory pKey, bytes memory rKey, bool lms)
        internal
        returns (IBedrock.Authorization memory a)
    {
        a.deadline = uint64(block.timestamp + 1 hours);
        bytes32 digest = v.authorizationDigest(s, action, a.deadline);
        if (uint8(s) & 1 != 0) {
            a.primaryKey = pKey;
            a.primarySignature = verifier.sign(pKey, digest);
        }
        if (uint8(s) & 2 != 0) {
            a.recoveryKey = rKey;
            a.recoverySignature = lms ? recovery.sign(leaf++, abi.encodePacked(digest)) : verifier.sign(rKey, digest);
        }
    }

    function _runTwoRoot(BedrockVault v, bytes memory rKey, bool lms, MockPrimaryVerifier.Behaviour b, bool forgeAll)
        internal
        returns (Outcome memory o)
    {
        (bool funded,) = address(v).call{value: 20 ether}("");
        assertTrue(funded);
        verifier.setBehaviour(b);
        uint256 before = attacker.balance;
        _attack(v, rKey, lms, b, forgeAll);
        o.attackerTake = attacker.balance - before;
        o.ownerControls = _respond(v, rKey, lms, b != MockPrimaryVerifier.Behaviour.Honest);
        o.legitimatePayout = _legitimatePayout(v, rKey, lms);
        // Under forgeries, B's "control" is shared with the attacker, who can forge the guardian too.
        if (forgeAll && !lms) o.ownerControls = false;
        verifier.setBehaviour(MockPrimaryVerifier.Behaviour.Honest);
    }

    /// The attacker's best move with what it holds.
    function _attack(BedrockVault v, bytes memory rKey, bool lms, MockPrimaryVerifier.Behaviour b, bool forgeAll)
        internal
    {
        if (forgeAll && !lms) {
            // Same-family guardian: forge both roots, take everything, seize the guardian slot.
            IBedrock.Authorization memory a =
                _sign(v, IBedrock.Signers.Both, v.payoutAction(attacker, 20 ether), primaryKey, rKey, false);
            try v.payout(attacker, 20 ether, a) {} catch {}
            a = _sign(v, IBedrock.Signers.Both, v.rotateRecoveryAction(keccak256(attackerKey)), primaryKey, rKey, false);
            try v.rotateRecoveryKey(attackerKey, a) {} catch {}
        } else if (b != MockPrimaryVerifier.Behaviour.RejectsAll) {
            uint256 room = v.available(IBedrock.Signers.Primary);
            IBedrock.Authorization memory a =
                _sign(v, IBedrock.Signers.Primary, v.payoutAction(attacker, room), primaryKey, "", lms);
            try v.payout(attacker, room, a) {} catch {}
        }
    }

    /// The owner retires the primary with the second root.
    function _respond(BedrockVault v, bytes memory rKey, bool lms, bool familyFailure) internal returns (bool) {
        address succV = familyFailure ? address(0) : address(verifier);
        bytes32 succH = familyFailure ? bytes32(0) : keccak256(SUCCESSOR);
        IBedrock.Authorization memory a =
            _sign(v, IBedrock.Signers.Recovery, v.incidentAction(succV, succH, "response"), "", rKey, lms);
        try v.declareIncident(succV, succH, "response", a) {
            return v.recoveryKeyHash() == keccak256(rKey);
        } catch {
            return false;
        }
    }

    /// A legitimate payout by whatever authority the owner still holds.
    function _legitimatePayout(BedrockVault v, bytes memory rKey, bool lms) internal returns (bool) {
        uint256 bobBefore = bob.balance;
        IBedrock.Signers who = v.mode() == IBedrock.Mode.Recovery ? IBedrock.Signers.Recovery : IBedrock.Signers.Primary;
        vm.warp(block.timestamp + PERIOD);
        IBedrock.Authorization memory a = _sign(v, who, v.payoutAction(bob, 1 ether), SUCCESSOR, rKey, lms);
        try v.payout(bob, 1 ether, a) {
            return bob.balance - bobBefore == 1 ether;
        } catch {
            return false;
        }
    }

    function _runB(MockPrimaryVerifier.Behaviour b, bool forgeAll) internal returns (Outcome memory) {
        GuardianBaselineVault v = new GuardianBaselineVault(
            address(verifier), primaryKey, guardianKey, _policy(), DUAL_DELAY, WITHDRAWAL_DELAY, OBLIGATION_DELAY
        );
        return _runTwoRoot(v, guardianKey, false, b, forgeAll);
    }

    function _runC(MockPrimaryVerifier.Behaviour b) internal returns (Outcome memory) {
        BedrockVault v = _deployVault(address(0));
        return _runTwoRoot(v, recoveryKey, true, b, false);
    }

    function _record(string memory key, Outcome memory o) internal {
        vm.serializeUint(key, "attackerTakeWei", o.attackerTake);
        vm.serializeBool(key, "ownerControlsAfterResponse", o.ownerControls);
        json = vm.serializeString(
            results, key, vm.serializeBool(key, "legitimatePayoutAfterResponse", o.legitimatePayout)
        );
    }

    mapping(string => Outcome) internal outcome;

    function _keep(string memory key, Outcome memory o) internal {
        outcome[key] = o;
        _record(key, o);
    }

    function test_matrix() public {
        vm.deal(address(this), 1000 ether);
        MockPrimaryVerifier.Behaviour honest = MockPrimaryVerifier.Behaviour.Honest;
        MockPrimaryVerifier.Behaviour forged = MockPrimaryVerifier.Behaviour.AcceptsForgeries;
        MockPrimaryVerifier.Behaviour outage = MockPrimaryVerifier.Behaviour.RejectsAll;

        _keep("A_conventional/K_keyCompromise", _runA(honest, true));
        _keep("A_conventional/F_forgeries", _runA(forged, true));
        _keep("A_conventional/O_outage", _runA(outage, false));
        _keep("B_mldsaGuardian/K_keyCompromise", _runB(honest, false));
        _keep("B_mldsaGuardian/F_forgeries", _runB(forged, true));
        _keep("B_mldsaGuardian/O_outage", _runB(outage, false));
        _keep("C_bedrock/K_keyCompromise", _runC(honest));
        _keep("C_bedrock/F_forgeries", _runC(forged));
        _keep("C_bedrock/O_outage", _runC(outage));
        vm.writeJson(json, string.concat(vm.projectRoot(), "/../../docs/results/baselines.json"));

        Outcome memory aK = outcome["A_conventional/K_keyCompromise"];
        Outcome memory bK = outcome["B_mldsaGuardian/K_keyCompromise"];
        Outcome memory cK = outcome["C_bedrock/K_keyCompromise"];
        // A loses everything to one stolen key and cannot recover.
        assertEq(aK.attackerTake, 20 ether);
        assertFalse(aK.ownerControls);
        // B solves single-key compromise exactly as well as Bedrock: concede it.
        assertEq(bK.attackerTake, cK.attackerTake);
        assertTrue(bK.ownerControls && cK.ownerControls && bK.legitimatePayout && cK.legitimatePayout);

        Outcome memory bF = outcome["B_mldsaGuardian/F_forgeries"];
        Outcome memory cF = outcome["C_bedrock/F_forgeries"];
        // Family failure: B's guardian falls with the primary; Bedrock's does not.
        assertEq(bF.attackerTake, 20 ether);
        assertFalse(bF.ownerControls);
        assertLe(cF.attackerTake, CAP);
        assertTrue(cF.ownerControls && cF.legitimatePayout);

        // Verifier outage: A and B freeze; Bedrock keeps operating.
        assertFalse(outcome["A_conventional/O_outage"].legitimatePayout);
        assertFalse(outcome["B_mldsaGuardian/O_outage"].legitimatePayout);
        assertFalse(outcome["B_mldsaGuardian/O_outage"].ownerControls);
        assertTrue(outcome["C_bedrock/O_outage"].ownerControls && outcome["C_bedrock/O_outage"].legitimatePayout);
    }
}
