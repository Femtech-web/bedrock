// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {ExposureBudget} from "../../src/core/ExposureBudget.sol";
import {BudgetHarness} from "./symbolic/ExposureBudgetSymbolic.t.sol";

contract BudgetReviewTest is Test {
    uint256 internal constant STEPS = 24;

    BudgetHarness internal cur;
    BudgetHarness internal next;

    function setUp() public {
        cur = new BudgetHarness();
        next = new BudgetHarness();
    }

    /// Finding (informational): isTighter holds state by state ("allows nothing
    /// that current forbids"), not along a history. With the same accepted
    /// charges, a longer window can reopen while a shorter one, opened later,
    /// is still running. The cap and the 2 x limit per interval are unaffected.
    function test_tighterIsPerStateNotPerHistory() public {
        ExposureBudget.Policy memory a = ExposureBudget.Policy(10, 1000, 10);
        ExposureBudget.Policy memory b = ExposureBudget.Policy(10, 1000, 15);
        assertTrue(ExposureBudget.isTighter(b, a));

        vm.warp(1000);
        cur.charge(a, 1);
        next.charge(b, 1);
        vm.warp(1010);
        cur.charge(a, 1);
        next.charge(b, 1);

        vm.warp(1015);
        assertEq(cur.available(a), 9);
        assertEq(next.available(b), 10);
        next.charge(b, 10);
        vm.expectRevert(abi.encodeWithSelector(ExposureBudget.ExposureExceeded.selector, 10, 9));
        cur.charge(a, 10);
    }

    /// R1, the property users rely on: whatever tightenings one root applies,
    /// and in whatever order, its charges since the last checkpoint stay within
    /// the original cap, and any interval of the original period sees at most
    /// twice the original limit.
    function testFuzz_tighteningHistoriesKeepTheOriginalBounds(uint256 seed) public {
        uint256 limit0 = 1 + _rand(seed, 0) % 100;
        uint256 cap0 = limit0 + _rand(seed, 1) % 400;
        uint256 len0 = 1 + _rand(seed, 2) % 50;
        ExposureBudget.Policy memory p = ExposureBudget.Policy(uint128(limit0), uint128(cap0), uint64(len0));
        uint256[] memory times = new uint256[](STEPS);
        uint256[] memory amounts = new uint256[](STEPS);
        uint256 n;
        uint256 t = 1000;
        for (uint256 i = 0; i < STEPS; ++i) {
            uint256 r = _rand(seed, 10 + i);
            t += r % (2 * len0 + 1);
            vm.warp(t);
            if ((r >> 128) & 3 == 0) {
                p = _tighter(p, r >> 64);
                continue;
            }
            uint256 amount = 1 + (r >> 32) % (limit0 + 1);
            (bool ok,) = address(cur).call(abi.encodeCall(BudgetHarness.charge, (p, amount)));
            if (ok) {
                times[n] = t;
                amounts[n] = amount;
                ++n;
            }
        }
        uint256 total;
        for (uint256 i = 0; i < n; ++i) {
            total += amounts[i];
            uint256 inInterval;
            for (uint256 j = i; j < n && times[j] <= times[i] + len0; ++j) {
                inInterval += amounts[j];
            }
            assertLe(inInterval, 2 * limit0, "twice the original limit per original period");
        }
        assertLe(total, cap0, "the original cap");
    }

    /// Any policy the contract accepts as tighter: lower or equal limit and cap, longer or equal period.
    function _tighter(ExposureBudget.Policy memory p, uint256 r)
        internal
        pure
        returns (ExposureBudget.Policy memory q)
    {
        q.periodLimit = uint128(uint256(p.periodLimit) * (r % 101) / 100);
        q.cap = uint128(q.periodLimit + (uint256(p.cap) - q.periodLimit) * ((r >> 8) % 101) / 100);
        q.periodLength = uint64(p.periodLength + (r >> 16) % 30);
        assert(ExposureBudget.isValid(q) && ExposureBudget.isTighter(q, p));
    }

    function _rand(uint256 seed, uint256 i) internal pure returns (uint256) {
        return uint256(keccak256(abi.encode(seed, i)));
    }
}
