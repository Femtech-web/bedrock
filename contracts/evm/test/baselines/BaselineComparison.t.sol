// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IBedrock} from "../../src/core/IBedrock.sol";
import {BedrockVault} from "../../src/examples/BedrockVault.sol";
import {BedrockFixture} from "../utils/BedrockFixture.sol";
import {MockPrimaryVerifier} from "../utils/Mocks.sol";
import {LMSTestSigner} from "../utils/LMSTestSigner.sol";
import {LMSVerifier} from "../../src/verify/LMSVerifier.sol";
import {GuardianBaselineVault, SingleRootBaselineVault} from "../../src/baselines/Baselines.sol";
import {MultiSignerBaselineVault} from "../../src/baselines/MultiSignerBaseline.sol";

/// The same attacks against four designs, each holding a 20 QOR treasury:
///  A  one ML-DSA key, rotated by itself;
///  B  Bedrock's rules with an independent ML-DSA guardian as second root;
///  C  Bedrock: ML-DSA primary + LMS recovery root;
///  D  OpenZeppelin's MultiSignerERC7913 with the same ML-DSA verifier and
///     Bedrock's LMS verifier, at 1-of-2, 2-of-2 and 2-of-3 (two LMS keys).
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

    // --- Baseline D --------------------------------------------------------------

    struct Key {
        bytes signer;
        bytes key;
        uint8 lms; // 0 ML-DSA, 1 first LMS key, 2 second LMS key
    }

    LMSVerifier internal lmsVerifier;
    LMSTestSigner internal secondRecovery;
    uint32 internal secondLeaf;

    function _mldsaKey(bytes memory key) internal view returns (Key memory) {
        return Key(abi.encodePacked(address(verifier), key), key, 0);
    }

    function _lmsKeys(uint256 n) internal returns (Key[] memory keys) {
        if (address(lmsVerifier) == address(0)) {
            lmsVerifier = new LMSVerifier();
            secondRecovery = new LMSTestSigner(3, bytes16(keccak256("second-id")), keccak256("second-seed"));
        }
        keys = new Key[](n);
        keys[0] = Key(abi.encodePacked(address(lmsVerifier), recoveryKey), recoveryKey, 1);
        if (n > 1) {
            bytes memory k2 = secondRecovery.publicKey();
            keys[1] = Key(abi.encodePacked(address(lmsVerifier), k2), k2, 2);
        }
    }

    /// The owner's cheapest quorum: the ML-DSA key if it still works, then LMS keys.
    function _quorum(Key memory mldsa, bool mldsaUsable, Key[] memory lms, uint64 t)
        internal
        pure
        returns (Key[] memory q)
    {
        q = new Key[](t);
        uint256 n;
        if (mldsaUsable && n < t) q[n++] = mldsa;
        for (uint256 i = 0; i < lms.length && n < t; ++i) {
            q[n++] = lms[i];
        }
        assembly ("memory-safe") {
            mstore(q, n)
        }
    }

    function _execD(MultiSignerBaselineVault d, MultiSignerBaselineVault.Call[] memory calls, Key[] memory by)
        internal
        returns (bool ok)
    {
        bytes32 h = d.digest(calls);
        bytes[] memory signers = new bytes[](by.length);
        bytes[] memory sigs = new bytes[](by.length);
        for (uint256 i = 0; i < by.length; ++i) {
            signers[i] = by[i].signer;
            if (by[i].lms == 1) sigs[i] = recovery.sign(leaf++, abi.encodePacked(h));
            else if (by[i].lms == 2) sigs[i] = secondRecovery.sign(secondLeaf++, abi.encodePacked(h));
            else sigs[i] = verifier.sign(by[i].key, h);
        }
        try d.execute(calls, abi.encode(signers, sigs)) {
            return true;
        } catch {
            return false;
        }
    }

    function _call(MultiSignerBaselineVault d, bytes memory data)
        internal
        pure
        returns (MultiSignerBaselineVault.Call memory)
    {
        return MultiSignerBaselineVault.Call(address(d), 0, data);
    }

    function _signerList(bytes memory a) internal pure returns (bytes[] memory l) {
        l = new bytes[](1);
        l[0] = a;
    }

    function _payoutD(MultiSignerBaselineVault d, address to, uint256 amount, Key[] memory by) internal returns (bool) {
        MultiSignerBaselineVault.Call[] memory calls = new MultiSignerBaselineVault.Call[](1);
        calls[0] = MultiSignerBaselineVault.Call(to, amount, "");
        uint256 before = to.balance;
        return _execD(d, calls, by) && to.balance - before == amount;
    }

    function _deployD(uint64 t, Key memory mldsa, Key[] memory lms)
        internal
        returns (MultiSignerBaselineVault d, bytes[] memory signers)
    {
        signers = new bytes[](1 + lms.length);
        signers[0] = mldsa.signer;
        for (uint256 i = 0; i < lms.length; ++i) {
            signers[1 + i] = lms[i].signer;
        }
        d = new MultiSignerBaselineVault(signers, t, PERIOD_LIMIT);
        (bool funded,) = address(d).call{value: 21 ether}("");
        assertTrue(funded);
    }

    /// ML-DSA alone: seize the account, lift the limit, take everything.
    function _attackD(MultiSignerBaselineVault d, Key memory mldsa, bytes[] memory signers) internal returns (uint256) {
        MultiSignerBaselineVault.Call[] memory seize = new MultiSignerBaselineVault.Call[](4);
        seize[0] = _call(d, abi.encodeCall(d.addSigners, (_signerList(_mldsaKey(attackerKey).signer))));
        seize[1] = _call(d, abi.encodeCall(d.removeSigners, (signers)));
        seize[2] = _call(d, abi.encodeCall(d.setDailyLimit, (type(uint256).max)));
        seize[3] = MultiSignerBaselineVault.Call(attacker, 20 ether, "");
        uint256 before = attacker.balance;
        Key[] memory alone = new Key[](1);
        alone[0] = mldsa;
        _execD(d, seize, alone);
        return attacker.balance - before;
    }

    /// The owner retires the ML-DSA signer with whatever quorum still verifies.
    function _respondD(MultiSignerBaselineVault d, Key memory mldsa, Key[] memory lms, MockPrimaryVerifier.Behaviour b)
        internal
        returns (bool)
    {
        uint64 t = d.threshold();
        MultiSignerBaselineVault.Call[] memory response;
        if (b == MockPrimaryVerifier.Behaviour.Honest) {
            response = new MultiSignerBaselineVault.Call[](2);
            response[0] = _call(d, abi.encodeCall(d.addSigners, (_signerList(_mldsaKey(SUCCESSOR).signer))));
            response[1] = _call(d, abi.encodeCall(d.removeSigners, (_signerList(mldsa.signer))));
        } else if (lms.length < t) {
            response = new MultiSignerBaselineVault.Call[](2);
            response[0] = _call(d, abi.encodeCall(d.setThreshold, (uint64(lms.length))));
            response[1] = _call(d, abi.encodeCall(d.removeSigners, (_signerList(mldsa.signer))));
        } else {
            response = new MultiSignerBaselineVault.Call[](1);
            response[0] = _call(d, abi.encodeCall(d.removeSigners, (_signerList(mldsa.signer))));
        }
        return _execD(d, response, _quorum(mldsa, b != MockPrimaryVerifier.Behaviour.RejectsAll, lms, t));
    }

    /// One routine payout before any failure; returns the LMS signatures it took.
    function _routineD(MultiSignerBaselineVault d, Key memory mldsa, Key[] memory lms) internal returns (uint256) {
        uint256 used = leaf + secondLeaf;
        assertTrue(_payoutD(d, bob, 1 ether, _quorum(mldsa, true, lms, d.threshold())));
        return leaf + secondLeaf - used;
    }

    /// A legitimate payout by whatever quorum the owner still holds.
    function _afterD(
        MultiSignerBaselineVault d,
        Key memory mldsa,
        Key[] memory lms,
        MockPrimaryVerifier.Behaviour b,
        bool responded
    ) internal returns (bool) {
        vm.warp(block.timestamp + PERIOD);
        vm.deal(address(d), address(d).balance + 1 ether);
        Key[] memory by;
        if (!responded) by = _quorum(mldsa, b != MockPrimaryVerifier.Behaviour.RejectsAll, lms, d.threshold());
        else if (b == MockPrimaryVerifier.Behaviour.Honest) by = _quorum(_mldsaKey(SUCCESSOR), true, lms, d.threshold());
        else by = _quorum(mldsa, false, lms, d.threshold());
        return _payoutD(d, bob, 1 ether, by);
    }

    /// Returns the outcome and how many LMS signatures one routine payout needs.
    function _runD(uint64 t, uint256 lmsCount, MockPrimaryVerifier.Behaviour b)
        internal
        returns (Outcome memory o, uint256 perPayout)
    {
        Key memory mldsa = _mldsaKey(primaryKey);
        Key[] memory lms = _lmsKeys(lmsCount);
        (MultiSignerBaselineVault d, bytes[] memory signers) = _deployD(t, mldsa, lms);
        perPayout = _routineD(d, mldsa, lms);
        vm.warp(block.timestamp + PERIOD);

        verifier.setBehaviour(b);
        if (b != MockPrimaryVerifier.Behaviour.RejectsAll) o.attackerTake = _attackD(d, mldsa, signers);
        o.ownerControls = _respondD(d, mldsa, lms, b);
        o.legitimatePayout = _afterD(d, mldsa, lms, b, o.ownerControls);
        verifier.setBehaviour(MockPrimaryVerifier.Behaviour.Honest);
    }

    mapping(string => uint256) internal lmsPerPayout;

    function _keepD(string memory key, uint64 t, uint256 lmsCount, MockPrimaryVerifier.Behaviour b) internal {
        (Outcome memory o, uint256 perPayout) = _runD(t, lmsCount, b);
        lmsPerPayout[key] = perPayout;
        vm.serializeUint(key, "lmsSignaturesPerRoutinePayout", perPayout);
        _keep(key, o);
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
        _keepD("D1_ozMultiSigner1of2/K_keyCompromise", 1, 1, honest);
        _keepD("D1_ozMultiSigner1of2/F_forgeries", 1, 1, forged);
        _keepD("D1_ozMultiSigner1of2/O_outage", 1, 1, outage);
        _keepD("D2_ozMultiSigner2of2/K_keyCompromise", 2, 1, honest);
        _keepD("D2_ozMultiSigner2of2/F_forgeries", 2, 1, forged);
        _keepD("D2_ozMultiSigner2of2/O_outage", 2, 1, outage);
        _keepD("D3_ozMultiSigner2of3/K_keyCompromise", 2, 2, honest);
        _keepD("D3_ozMultiSigner2of3/F_forgeries", 2, 2, forged);
        _keepD("D3_ozMultiSigner2of3/O_outage", 2, 2, outage);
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

        // D1 pays with ML-DSA alone, as Bedrock does, but one ML-DSA signature can
        // remove the LMS signer and lift the limit: diversity alone does not bound loss.
        assertEq(lmsPerPayout["D1_ozMultiSigner1of2/K_keyCompromise"], 0);
        assertEq(outcome["D1_ozMultiSigner1of2/K_keyCompromise"].attackerTake, 20 ether);
        assertFalse(outcome["D1_ozMultiSigner1of2/K_keyCompromise"].ownerControls);
        assertEq(outcome["D1_ozMultiSigner1of2/F_forgeries"].attackerTake, 20 ether);
        assertFalse(outcome["D1_ozMultiSigner1of2/F_forgeries"].ownerControls);
        // Under an outage its LMS signer keeps it operating, as in Bedrock: concede it.
        assertTrue(
            outcome["D1_ozMultiSigner1of2/O_outage"].ownerControls
                && outcome["D1_ozMultiSigner1of2/O_outage"].legitimatePayout
        );

        // D2 and D3 lose nothing to ML-DSA, less than Bedrock's budget: concede it.
        // The price is an LMS signature on every payout; D2 also freezes in an outage.
        string[2] memory twoOf = ["D2_ozMultiSigner2of2", "D3_ozMultiSigner2of3"];
        for (uint256 i = 0; i < 2; ++i) {
            assertEq(lmsPerPayout[string.concat(twoOf[i], "/K_keyCompromise")], 1);
            Outcome memory k = outcome[string.concat(twoOf[i], "/K_keyCompromise")];
            Outcome memory f = outcome[string.concat(twoOf[i], "/F_forgeries")];
            assertEq(k.attackerTake, 0);
            assertEq(f.attackerTake, 0);
            assertLt(k.attackerTake, cK.attackerTake);
            assertTrue(k.ownerControls && k.legitimatePayout && f.ownerControls && f.legitimatePayout);
        }
        Outcome memory d2O = outcome["D2_ozMultiSigner2of2/O_outage"];
        Outcome memory d3O = outcome["D3_ozMultiSigner2of3/O_outage"];
        assertFalse(d2O.ownerControls || d2O.legitimatePayout);
        assertTrue(d3O.ownerControls && d3O.legitimatePayout);
    }
}
