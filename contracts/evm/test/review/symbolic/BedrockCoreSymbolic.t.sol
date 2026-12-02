// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {BedrockCore} from "../../../src/core/BedrockCore.sol";
import {ExposureBudget} from "../../../src/core/ExposureBudget.sol";
import {IBedrock} from "../../../src/core/IBedrock.sol";
import {IERC7913SignatureVerifier} from "../../../src/interfaces/IERC7913SignatureVerifier.sol";
import {VerifyStatus} from "../../../src/verify/VerifyStatus.sol";

/// Primary verifier whose verdict is a free symbolic bit: it models any
/// verifier, honest, forging or refusing, as far as BedrockCore can observe.
contract OracleVerifier is IERC7913SignatureVerifier {
    bool public accept;

    function setAccept(bool a) external {
        accept = a;
    }

    function verify(bytes calldata, bytes32, bytes calldata) external view returns (bytes4) {
        return accept ? IERC7913SignatureVerifier.verify.selector : bytes4(0xffffffff);
    }
}

/// BedrockCore with the LMS check replaced by a verdict oracle (key hash still
/// checked) and setters that place it in an arbitrary state.
contract CoreHarness is BedrockCore {
    bool public recoveryAccept;

    constructor(address pv, bytes memory pk, bytes memory rk, ExposureBudget.Policy memory p)
        BedrockCore(pv, pk, address(0), rk, p, 0)
    {}

    function _isRecoveryKey(bytes memory key) internal pure override returns (bool) {
        return key.length != 0;
    }

    function _checkRecovery(bytes32, bytes calldata key, bytes calldata) internal view override {
        if (keccak256(key) != recoveryKeyHash) revert RecoveryKeyMismatch();
        if (!recoveryAccept) revert RecoverySignatureInvalid(VerifyStatus.RootMismatch);
    }

    function setRecoveryAccept(bool a) external {
        recoveryAccept = a;
    }

    /// The pattern every value-committing application function follows.
    function authorizeAndCharge(bytes32 action, uint256 amount, Authorization calldata auth) external {
        _charge(_authorize(action, auth), amount);
    }

    function setRoots(Mode m, uint64 e, address pv, bytes32 pkh, uint64 dualAfter, bytes32 rkh) external {
        mode = m;
        epoch = e;
        primaryVerifier = pv;
        primaryKeyHash = pkh;
        primaryDualAfter = dualAfter;
        recoveryKeyHash = rkh;
    }

    function setNonces(uint64 pn, uint64 rn) external {
        primaryNonce = pn;
        recoveryNonce = rn;
    }

    function setBudgets(
        ExposureBudget.Policy memory base,
        ExposureBudget.Policy memory active,
        uint128 primaryCapSpent,
        uint128 recoveryCapSpent
    ) external {
        _basePolicy = base;
        _activePolicy = active;
        _primaryUsage.capSpent = primaryCapSpent;
        _recoveryUsage.capSpent = recoveryCapSpent;
    }

    function basePolicy() external view returns (ExposureBudget.Policy memory) {
        return _basePolicy;
    }

    function activePolicy() external view returns (ExposureBudget.Policy memory) {
        return _activePolicy;
    }

    function capSpent() external view returns (uint128, uint128) {
        return (_primaryUsage.capSpent, _recoveryUsage.capSpent);
    }
}

/// Halmos checks for BedrockCore transitions (P2, P5, P6, P7, P9). Each check
/// starts from an arbitrary symbolic state satisfying
///   I: mode == Recovery  <=>  primaryVerifier == 0
/// and makes one call to one entry point with arbitrary arguments, signer set
/// and verifier verdicts. Run:
///   halmos --root contracts/evm --match-contract "^BedrockCoreSymbolic$" --solver z3 --solver-timeout-assertion 120s
contract BedrockCoreSymbolic is Test {
    bytes4 internal constant PRIMARY_UNAVAILABLE = bytes4(keccak256("PrimaryUnavailable()"));
    bytes4 internal constant EXPIRED = bytes4(keccak256("AuthorizationExpired()"));
    bytes4 internal constant INVALID_SUCCESSOR = bytes4(keccak256("InvalidSuccessor()"));
    bytes4 internal constant INVALID_RECOVERY_KEY = bytes4(keccak256("InvalidRecoveryKey()"));

    OracleVerifier internal verifier;
    CoreHarness internal core;
    bytes internal constant PK = hex"aa01";
    bytes internal constant PK_OTHER = hex"aa02";
    bytes internal constant RK = hex"bb01";

    struct Snap {
        IBedrock.Mode mode;
        uint64 epoch;
        address pv;
        bytes32 pkh;
        bytes32 rkh;
        ExposureBudget.Policy base;
        ExposureBudget.Policy active;
        uint128 pCap;
        uint128 rCap;
    }

    struct Sig {
        bool byPrimary;
        bool primaryKeyRight;
        bool primaryAccept;
        bool byRecovery;
        bool recoveryAccept;
        uint64 deadline;
    }

    struct State {
        bool recoveryMode;
        uint64 epoch;
        bytes32 pkh;
        uint64 dualAfter;
        bytes32 rkh;
        uint64 pn;
        uint64 rn;
        ExposureBudget.Policy base;
        ExposureBudget.Policy active;
        uint128 pCap;
        uint128 rCap;
        uint64 time;
    }

    function setUp() public {
        verifier = new OracleVerifier();
        core = new CoreHarness(address(verifier), PK, RK, ExposureBudget.Policy(1, 1, 1));
    }

    function _load(State memory s, Sig memory g) internal returns (IBedrock.Authorization memory a) {
        vm.warp(s.time);
        core.setRoots(
            s.recoveryMode ? IBedrock.Mode.Recovery : IBedrock.Mode.Normal,
            s.epoch,
            s.recoveryMode ? address(0) : address(verifier),
            s.pkh,
            s.dualAfter,
            s.rkh
        );
        core.setNonces(s.pn, s.rn);
        core.setBudgets(s.base, s.active, s.pCap, s.rCap);
        verifier.setAccept(g.primaryAccept);
        core.setRecoveryAccept(g.recoveryAccept);
        a.deadline = g.deadline;
        a.primaryKey = g.primaryKeyRight ? PK : PK_OTHER;
        a.primarySignature = g.byPrimary ? bytes(hex"01") : bytes("");
        a.recoveryKey = RK;
        a.recoverySignature = g.byRecovery ? bytes(hex"02") : bytes("");
    }

    function _snap() internal view returns (Snap memory s) {
        s.mode = core.mode();
        s.epoch = core.epoch();
        s.pv = core.primaryVerifier();
        s.pkh = core.primaryKeyHash();
        s.rkh = core.recoveryKeyHash();
        s.base = core.basePolicy();
        s.active = core.activePolicy();
        (s.pCap, s.rCap) = core.capSpent();
    }

    function _eq(ExposureBudget.Policy memory a, ExposureBudget.Policy memory b) internal pure returns (bool) {
        return a.periodLimit == b.periodLimit && a.cap == b.cap && a.periodLength == b.periodLength;
    }

    /// Properties common to every entry point.
    function _common(Snap memory pre, Snap memory post, Sig memory g, bool ok, bytes memory ret) internal pure {
        bool recoverySigned = g.byRecovery && g.recoveryAccept;
        // P5: in Recovery mode a primary signature is refused before verification:
        // the only possible outcomes are the two checks that precede _checkPrimary.
        if (pre.mode == IBedrock.Mode.Recovery && g.byPrimary) {
            assert(!ok);
            // Argument checks in declareIncident/rotateRecoveryKey also precede _authorize.
            bytes4 r = ret.length >= 4 ? bytes4(ret) : bytes4(0);
            assert(r == PRIMARY_UNAVAILABLE || r == EXPIRED || r == INVALID_SUCCESSOR || r == INVALID_RECOVERY_KEY);
        }
        // P9: epoch moves only forward and by at most one; I is preserved.
        assert(post.epoch == pre.epoch || (pre.epoch < type(uint64).max && post.epoch == pre.epoch + 1));
        assert((post.mode == IBedrock.Mode.Recovery) == (post.pv == address(0)));
        // P6/P7: without a valid recovery signature, no root, mode, epoch,
        // base policy or cap reset can change.
        if (!recoverySigned) {
            assert(post.epoch == pre.epoch);
            assert(post.mode == pre.mode);
            assert(post.pv == pre.pv && post.pkh == pre.pkh);
            assert(post.rkh == pre.rkh);
            assert(_eq(post.base, pre.base));
            assert(post.pCap == pre.pCap && post.rCap == pre.rCap);
        }
        // Only an incident changes the epoch, mode or primary root.
        if (!ok) {
            assert(post.epoch == pre.epoch && post.mode == pre.mode && post.pv == pre.pv && post.rkh == pre.rkh);
        }
        // Single-root budgets never shrink except through a dual checkpoint.
        if (!(ok && g.byPrimary && g.primaryAccept && recoverySigned)) {
            assert(post.pCap == pre.pCap && post.rCap == pre.rCap);
        }
    }

    function _call(bytes memory data) internal returns (bool ok, bytes memory ret) {
        (ok, ret) = address(core).call(data);
    }

    function check_declareIncident(State memory s, Sig memory g, bool toRecoveryMode, bytes32 succKeyHash, bytes32 reason)
        public
    {
        IBedrock.Authorization memory a = _load(s, g);
        address succ = toRecoveryMode ? address(0) : address(verifier);
        Snap memory pre = _snap();
        (bool ok, bytes memory ret) =
            _call(abi.encodeCall(IBedrock.declareIncident, (succ, succKeyHash, reason, a)));
        Snap memory post = _snap();
        _common(pre, post, g, ok, ret);
        if (ok) {
            // P6: only the recovery root declares; the old primary is replaced.
            assert(g.byRecovery && g.recoveryAccept);
            assert(post.epoch == pre.epoch + 1);
            assert(post.pv == succ && post.pkh == succKeyHash);
            assert((post.mode == IBedrock.Mode.Recovery) == toRecoveryMode);
            assert(_eq(post.active, pre.base));
            assert(core.epochEndedAt(pre.epoch) == s.time);
        } else {
            assert(post.epoch == pre.epoch);
        }
    }

    function check_rotateRecoveryKey(State memory s, Sig memory g, bool sameKey) public {
        IBedrock.Authorization memory a = _load(s, g);
        bytes memory newKey = sameKey ? RK : bytes(hex"bb02");
        Snap memory pre = _snap();
        (bool ok, bytes memory ret) = _call(abi.encodeCall(IBedrock.rotateRecoveryKey, (newKey, a)));
        Snap memory post = _snap();
        _common(pre, post, g, ok, ret);
        if (ok) {
            // P7: both roots in Normal, the recovery root alone in Recovery.
            assert(g.byRecovery && g.recoveryAccept);
            if (pre.mode == IBedrock.Mode.Normal) {
                assert(g.byPrimary && g.primaryAccept && keccak256(g.primaryKeyRight ? PK : PK_OTHER) == pre.pkh);
            }
            else assert(!g.byPrimary);
            assert(post.rkh == keccak256(newKey));
            assert(post.epoch == pre.epoch && post.mode == pre.mode && post.pv == pre.pv);
        }
    }

    function check_tightenPolicy(State memory s, Sig memory g, ExposureBudget.Policy memory p) public {
        IBedrock.Authorization memory a = _load(s, g);
        Snap memory pre = _snap();
        (bool ok, bytes memory ret) = _call(abi.encodeCall(IBedrock.tightenPolicy, (p, a)));
        Snap memory post = _snap();
        _common(pre, post, g, ok, ret);
        assert(_eq(post.base, pre.base));
        assert(post.epoch == pre.epoch && post.mode == pre.mode && post.rkh == pre.rkh);
        if (ok) {
            assert(ExposureBudget.isTighter(post.active, pre.active));
        } else {
            assert(_eq(post.active, pre.active));
        }
    }

    function check_setPolicy(State memory s, Sig memory g, ExposureBudget.Policy memory p) public {
        IBedrock.Authorization memory a = _load(s, g);
        Snap memory pre = _snap();
        (bool ok, bytes memory ret) = _call(abi.encodeCall(IBedrock.setPolicy, (p, a)));
        Snap memory post = _snap();
        _common(pre, post, g, ok, ret);
        if (ok) {
            assert(g.byPrimary && g.primaryAccept && g.byRecovery && g.recoveryAccept);
        } else {
            assert(_eq(post.base, pre.base) && _eq(post.active, pre.active));
        }
    }

    function check_checkpoint(State memory s, Sig memory g) public {
        IBedrock.Authorization memory a = _load(s, g);
        Snap memory pre = _snap();
        (bool ok, bytes memory ret) = _call(abi.encodeCall(IBedrock.checkpoint, (a)));
        Snap memory post = _snap();
        _common(pre, post, g, ok, ret);
        if (ok) assert(g.byPrimary && g.primaryAccept && g.byRecovery && g.recoveryAccept);
        assert(post.epoch == pre.epoch && post.mode == pre.mode && post.rkh == pre.rkh && post.pv == pre.pv);
    }

    /// P1 routing: a successful single-root authorization charges exactly that
    /// root's budget, by exactly the amount, within the active cap; a dual one
    /// charges neither.
    function check_chargeRouting(State memory s, Sig memory g, bytes32 action, uint256 amount) public {
        IBedrock.Authorization memory a = _load(s, g);
        Snap memory pre = _snap();
        (bool ok,) = _call(abi.encodeCall(CoreHarness.authorizeAndCharge, (action, amount, a)));
        Snap memory post = _snap();
        assert(post.epoch == pre.epoch && post.mode == pre.mode && post.pv == pre.pv && post.rkh == pre.rkh);
        if (!ok) {
            assert(post.pCap == pre.pCap && post.rCap == pre.rCap);
        } else if (g.byPrimary && !g.byRecovery) {
            assert(g.primaryAccept && pre.mode == IBedrock.Mode.Normal);
            assert(uint256(post.pCap) == uint256(pre.pCap) + amount && post.rCap == pre.rCap);
            if (amount != 0) assert(post.pCap <= pre.active.cap);
        } else if (g.byRecovery && !g.byPrimary) {
            assert(g.recoveryAccept);
            assert(uint256(post.rCap) == uint256(pre.rCap) + amount && post.pCap == pre.pCap);
            if (amount != 0) assert(post.rCap <= pre.active.cap);
        } else {
            assert(g.primaryAccept && g.recoveryAccept);
            assert(post.pCap == pre.pCap && post.rCap == pre.rCap);
        }
    }

    /// Two steps: the recovery root retires the primary (to Recovery mode or to
    /// a successor key other than the retired one), then the retired key, with
    /// a verifier that accepts everything, attempts each entry point. It must fail.
    function check_retiredPrimaryNeverActsAgain(
        State memory s,
        bool toRecoveryMode,
        bytes32 succKeyHash,
        uint8 which,
        ExposureBudget.Policy memory p,
        uint64 deadline2
    ) public {
        Sig memory g = Sig(false, true, true, true, true, type(uint64).max);
        s.recoveryMode = false;
        s.pkh = keccak256(PK);
        s.rkh = keccak256(RK);
        IBedrock.Authorization memory a = _load(s, g);
        vm.assume(succKeyHash != keccak256(PK));
        address succ = toRecoveryMode ? address(0) : address(verifier);
        if (toRecoveryMode) succKeyHash = bytes32(0);
        else vm.assume(succKeyHash != bytes32(0));
        (bool ok,) = _call(abi.encodeCall(IBedrock.declareIncident, (succ, succKeyHash, bytes32("x"), a)));
        vm.assume(ok);

        // The retired key, forged signatures accepted by the verifier, no recovery signature.
        verifier.setAccept(true);
        core.setRecoveryAccept(false);
        IBedrock.Authorization memory b;
        b.deadline = deadline2;
        b.primaryKey = PK;
        b.primarySignature = hex"01";
        Snap memory pre = _snap();
        bytes memory data;
        if (which == 0) data = abi.encodeCall(IBedrock.declareIncident, (address(verifier), keccak256(PK), bytes32(0), b));
        else if (which == 1) data = abi.encodeCall(IBedrock.rotateRecoveryKey, (hex"bb02", b));
        else if (which == 2) data = abi.encodeCall(IBedrock.tightenPolicy, (p, b));
        else if (which == 3) data = abi.encodeCall(IBedrock.setPolicy, (p, b));
        else data = abi.encodeCall(IBedrock.checkpoint, (b));
        (bool ok2,) = _call(data);
        assert(!ok2);
        Snap memory post = _snap();
        assert(post.epoch == pre.epoch && post.pkh == pre.pkh && post.pv == pre.pv && post.rkh == pre.rkh);
    }
}

/// Non-vacuity witnesses: each probe asserts that a success branch the checks
/// above constrain is unreachable, so each is expected to FAIL with a witness.
/// Run:
///   halmos --root contracts/evm --match-contract "^BedrockCoreReachability$" --function probe_ --solver z3 --solver-timeout-assertion 120s --early-exit
contract BedrockCoreReachability is BedrockCoreSymbolic {
    function probe_incidentSucceeds(State memory s, Sig memory g, bool toRecoveryMode, bytes32 succKeyHash) public {
        IBedrock.Authorization memory a = _load(s, g);
        address succ = toRecoveryMode ? address(0) : address(verifier);
        (bool ok,) = _call(abi.encodeCall(IBedrock.declareIncident, (succ, succKeyHash, bytes32(0), a)));
        assert(!ok);
    }

    function probe_primaryOnlyTightenSucceeds(State memory s, Sig memory g, ExposureBudget.Policy memory p) public {
        vm.assume(g.byPrimary && !g.byRecovery);
        IBedrock.Authorization memory a = _load(s, g);
        (bool ok,) = _call(abi.encodeCall(IBedrock.tightenPolicy, (p, a)));
        assert(!ok);
    }

    function probe_primaryOnlyChargeSucceeds(State memory s, Sig memory g, uint256 amount) public {
        vm.assume(g.byPrimary && !g.byRecovery && amount != 0);
        IBedrock.Authorization memory a = _load(s, g);
        (bool ok,) = _call(abi.encodeCall(CoreHarness.authorizeAndCharge, (bytes32(0), amount, a)));
        assert(!ok);
    }
}
