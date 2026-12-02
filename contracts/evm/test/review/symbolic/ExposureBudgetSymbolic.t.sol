// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {ExposureBudget} from "../../../src/core/ExposureBudget.sol";

/// Wraps the library so a charge can be observed from outside, revert data included.
contract BudgetHarness {
    using ExposureBudget for ExposureBudget.Usage;

    ExposureBudget.Usage internal usage;

    function setUsage(uint128 periodSpent, uint128 capSpent, uint64 periodStart) external {
        usage = ExposureBudget.Usage(periodSpent, capSpent, periodStart);
    }

    function getUsage() external view returns (uint128, uint128, uint64) {
        return (usage.periodSpent, usage.capSpent, usage.periodStart);
    }

    function charge(ExposureBudget.Policy memory policy, uint256 amount) external {
        usage.charge(policy, amount);
    }

    function available(ExposureBudget.Policy memory policy) external view returns (uint256) {
        return ExposureBudget.available(usage, policy);
    }
}

/// Halmos checks for ExposureBudget (P1). Run:
///   halmos --root contracts/evm --match-contract "^ExposureBudgetSymbolic$" --loop 5 --solver z3 --solver-timeout-assertion 120s
contract ExposureBudgetSymbolic is Test {
    bytes4 internal constant EXCEEDED = bytes4(keccak256("ExposureExceeded(uint256,uint256)"));

    BudgetHarness internal h;

    function setUp() public {
        h = new BudgetHarness();
    }

    function _policy(uint128 limit, uint128 cap, uint64 len) internal pure returns (ExposureBudget.Policy memory p) {
        p = ExposureBudget.Policy(limit, cap, len);
    }

    function _charge(ExposureBudget.Policy memory p, uint256 amount) internal returns (bool ok) {
        bytes memory ret;
        (ok, ret) = address(h).call(abi.encodeCall(BudgetHarness.charge, (p, amount)));
        if (!ok) assert(ret.length >= 4 && bytes4(ret) == EXCEEDED);
    }

    /// One charge from an arbitrary usage state, policy, time and amount.
    /// Success iff amount <= available after the window rollover; on success
    /// capSpent grows by exactly amount and stays <= cap, periodSpent <= periodLimit;
    /// the only revert is ExposureExceeded.
    function check_chargeStep(ExposureBudget.Usage memory u, ExposureBudget.Policy memory p, uint256 amount, uint64 t)
        public
    {
        vm.assume(ExposureBudget.isValid(p));
        vm.assume(t >= u.periodStart);
        vm.warp(t);
        h.setUsage(u.periodSpent, u.capSpent, u.periodStart);

        bool ended = uint256(t) >= uint256(u.periodStart) + p.periodLength;
        uint256 effSpent = ended ? 0 : u.periodSpent;
        uint256 avail = _avail(effSpent, u.capSpent, p);

        bool ok = _charge(p, amount);
        assert(ok == (amount <= avail));
        ExposureBudget.Usage memory v;
        (v.periodSpent, v.capSpent, v.periodStart) = h.getUsage();
        if (ok) {
            assert(uint256(v.capSpent) == uint256(u.capSpent) + amount);
            // A zero charge is a no-op on the totals, which may already exceed a tightened policy.
            if (amount != 0) assert(v.capSpent <= p.cap && v.periodSpent <= p.periodLimit);
            assert(uint256(v.periodSpent) == effSpent + amount);
            assert(v.periodStart == (ended ? t : u.periodStart));
        } else {
            assert(v.periodSpent == u.periodSpent && v.capSpent == u.capSpent && v.periodStart == u.periodStart);
        }
    }

    function _avail(uint256 effSpent, uint256 capSpent, ExposureBudget.Policy memory p)
        internal
        pure
        returns (uint256)
    {
        uint256 inPeriod = p.periodLimit > effSpent ? p.periodLimit - effSpent : 0;
        uint256 inCap = p.cap > capSpent ? p.cap - capSpent : 0;
        return inPeriod < inCap ? inPeriod : inCap;
    }

    /// Pointwise tightening: for the same usage state and time, a valid tighter
    /// policy never has more available than the current one.
    function check_tighterNeverMoreAvailable(
        uint128 ps,
        uint128 cs,
        uint64 start,
        uint128 limA,
        uint128 capA,
        uint64 lenA,
        uint128 limB,
        uint128 capB,
        uint64 lenB,
        uint64 t
    ) public {
        ExposureBudget.Policy memory cur = _policy(limA, capA, lenA);
        ExposureBudget.Policy memory next = _policy(limB, capB, lenB);
        vm.assume(ExposureBudget.isValid(cur) && ExposureBudget.isValid(next));
        vm.assume(ExposureBudget.isTighter(next, cur));
        vm.assume(t >= start);
        vm.warp(t);
        ExposureBudget.Usage memory u = ExposureBudget.Usage(ps, cs, start);
        assert(ExposureBudget.available(u, next) <= ExposureBudget.available(u, cur));
    }

    /// Cumulative cap, bounded to 4 charges at arbitrary non-decreasing times
    /// (any number of periods may elapse between them), starting from a
    /// checkpoint (capSpent = 0) with arbitrary window state.
    function check_capHoldsOverFourCharges(
        uint128 limit,
        uint128 cap,
        uint64 len,
        uint128 ps0,
        uint64 start0,
        uint64[4] memory dt,
        uint256[4] memory amt
    ) public {
        vm.assume(len != 0 && limit <= cap);
        ExposureBudget.Policy memory p = _policy(limit, cap, len);
        h.setUsage(ps0, 0, start0);
        uint256 t = start0;
        uint256 total;
        for (uint256 i = 0; i < 4; i++) {
            t += dt[i];
            vm.assume(t < 2 ** 64);
            vm.warp(t);
            if (_charge(p, amt[i])) total += amt[i];
        }
        assert(total <= cap);
        (, uint128 cs,) = h.getUsage();
        assert(cs == total);
    }

    /// Same, with a tightening to an arbitrary valid tighter policy before an
    /// arbitrary charge: the total stays within the original cap and within
    /// (spent before tightening) + new cap.
    function check_capHoldsWithTightening(
        uint128 limA,
        uint128 capA,
        uint64 lenA,
        uint128 limB,
        uint128 capB,
        uint64 lenB,
        uint8 switchAt,
        uint64[4] memory dt,
        uint256[4] memory amt
    ) public {
        ExposureBudget.Policy memory cur = _policy(limA, capA, lenA);
        ExposureBudget.Policy memory next = _policy(limB, capB, lenB);
        vm.assume(ExposureBudget.isValid(cur) && ExposureBudget.isValid(next));
        vm.assume(ExposureBudget.isTighter(next, cur));
        h.setUsage(0, 0, 0);
        uint256 t;
        uint256 total;
        for (uint256 i = 0; i < 4; i++) {
            t += dt[i];
            vm.assume(t < 2 ** 64);
            vm.warp(t);
            if (_charge(i < switchAt ? cur : next, amt[i])) total += amt[i];
        }
        assert(total <= capA);
    }

    /// Window claim, bounded to 4 charges: any 4 charges whose times all lie in a
    /// closed interval of periodLength seconds total at most 2 * periodLimit,
    /// from an arbitrary prior window state.
    function check_twoLimitsPerInterval(
        uint128 limit,
        uint128 cap,
        uint64 len,
        uint128 ps0,
        uint128 cs0,
        uint64 start0,
        uint64 t0,
        uint64[4] memory dt,
        uint256[4] memory amt
    ) public {
        vm.assume(len != 0 && limit <= cap);
        vm.assume(t0 >= start0);
        ExposureBudget.Policy memory p = _policy(limit, cap, len);
        h.setUsage(ps0, cs0, start0);
        uint256 t = t0;
        uint256 total;
        for (uint256 i = 0; i < 4; i++) {
            t += dt[i];
            vm.assume(t <= uint256(t0) + len && t < 2 ** 64);
            vm.warp(t);
            if (_charge(p, amt[i])) total += amt[i];
        }
        assert(total <= 2 * uint256(limit));
    }

    /// Reduced variants (3 charges, amounts < 2^128). Larger amounts always
    /// revert (check_chargeStep: success iff amount <= available <= cap < 2^128).
    function check_capHoldsOverThreeCharges(
        uint128 limit,
        uint128 cap,
        uint64 len,
        uint128 ps0,
        uint64 start0,
        uint64[3] memory dt,
        uint128[3] memory amt
    ) public {
        vm.assume(len != 0 && limit <= cap);
        ExposureBudget.Policy memory p = _policy(limit, cap, len);
        h.setUsage(ps0, 0, start0);
        uint256 t = start0;
        uint256 total;
        for (uint256 i = 0; i < 3; i++) {
            t += dt[i];
            vm.assume(t < 2 ** 64);
            vm.warp(t);
            if (_charge(p, amt[i])) total += amt[i];
        }
        assert(total <= cap);
    }

    function check_twoLimitsPerIntervalThreeCharges(
        uint128 limit,
        uint128 cap,
        uint64 len,
        uint128 ps0,
        uint128 cs0,
        uint64 start0,
        uint64 t0,
        uint64[3] memory dt,
        uint128[3] memory amt
    ) public {
        vm.assume(len != 0 && limit <= cap);
        vm.assume(t0 >= start0);
        ExposureBudget.Policy memory p = _policy(limit, cap, len);
        h.setUsage(ps0, cs0, start0);
        uint256 t = t0;
        uint256 total;
        for (uint256 i = 0; i < 3; i++) {
            t += dt[i];
            vm.assume(t <= uint256(t0) + len && t < 2 ** 64);
            vm.warp(t);
            if (_charge(p, amt[i])) total += amt[i];
        }
        assert(total <= 2 * uint256(limit));
    }
}

/// Not a property the docs claim; probes the isTighter comment ("next allows
/// nothing that current forbids") at trace level. Run:
///   halmos --root contracts/evm --match-contract "^ExposureBudgetTraceProbe$" --function probe_ --loop 4 --solver z3 --solver-timeout-assertion 120s --early-exit
contract ExposureBudgetTraceProbe is Test {
    BudgetHarness internal hc;
    BudgetHarness internal hn;

    function setUp() public {
        hc = new BudgetHarness();
        hn = new BudgetHarness();
    }

    function _ok(BudgetHarness h, ExposureBudget.Policy memory p, uint256 amount) internal returns (bool ok) {
        (ok,) = address(h).call(abi.encodeCall(BudgetHarness.charge, (p, amount)));
    }

    /// Same charges, same times, from the same fresh state: one copy under the
    /// current policy, one under a tighter one. Asserts every charge accepted
    /// under the tighter policy is accepted under the current one.
    function probe_traceInclusion(
        uint128 limA,
        uint128 capA,
        uint64 lenA,
        uint128 limB,
        uint128 capB,
        uint64 lenB,
        uint64[3] memory dt,
        uint256[3] memory amt
    ) public {
        ExposureBudget.Policy memory cur = ExposureBudget.Policy(limA, capA, lenA);
        ExposureBudget.Policy memory next = ExposureBudget.Policy(limB, capB, lenB);
        vm.assume(ExposureBudget.isValid(cur) && ExposureBudget.isValid(next));
        vm.assume(ExposureBudget.isTighter(next, cur));
        uint256 t;
        for (uint256 i = 0; i < 3; i++) {
            t += dt[i];
            vm.assume(t < 2 ** 64);
            vm.warp(t);
            bool okCur = _ok(hc, cur, amt[i]);
            bool okNext = _ok(hn, next, amt[i]);
            assert(!okNext || okCur);
        }
    }
    /// As above, but the two copies must agree on every earlier charge (same
    /// accepted history), so any divergence comes from window timing alone.
    function probe_lockstepInclusion(
        uint128 limA,
        uint128 capA,
        uint64 lenA,
        uint128 limB,
        uint128 capB,
        uint64 lenB,
        uint64[3] memory dt,
        uint256[3] memory amt
    ) public {
        ExposureBudget.Policy memory cur = ExposureBudget.Policy(limA, capA, lenA);
        ExposureBudget.Policy memory next = ExposureBudget.Policy(limB, capB, lenB);
        vm.assume(ExposureBudget.isValid(cur) && ExposureBudget.isValid(next));
        vm.assume(ExposureBudget.isTighter(next, cur));
        uint256 t;
        for (uint256 i = 0; i < 3; i++) {
            t += dt[i];
            vm.assume(t < 2 ** 64);
            vm.warp(t);
            bool okCur = _ok(hc, cur, amt[i]);
            bool okNext = _ok(hn, next, amt[i]);
            if (i < 2) vm.assume(okCur == okNext);
            else assert(!okNext || okCur);
        }
    }
}
