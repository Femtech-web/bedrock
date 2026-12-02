// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {ExposureBudget} from "../../src/core/ExposureBudget.sol";
import {BudgetHarness} from "./symbolic/ExposureBudgetSymbolic.t.sol";

contract BudgetReviewTest is Test {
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
}
