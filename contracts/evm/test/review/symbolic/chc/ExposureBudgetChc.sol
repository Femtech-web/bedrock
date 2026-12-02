// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ExposureBudget} from "../../../../src/core/ExposureBudget.sol";

/// SMTChecker (CHC) harness: any number of transactions, each a charge of any
/// amount at any timestamp or a tightening to any valid tighter policy. The
/// ghost `total` is the sum of successful charges since deployment (a
/// checkpoint). Run from contracts/evm:
///   solc --model-checker-engine chc --model-checker-targets assert \
///     --model-checker-contracts test/review/symbolic/chc/ExposureBudgetChc.sol:ExposureBudgetChc \
///     --model-checker-timeout 0 --model-checker-show-proved-safe \
///     test/review/symbolic/chc/ExposureBudgetChc.sol
contract ExposureBudgetChc {
    using ExposureBudget for ExposureBudget.Usage;

    ExposureBudget.Usage internal usage;
    ExposureBudget.Policy internal policy;
    uint256 internal immutable CAP0;
    uint256 internal total;

    constructor(uint128 periodLimit, uint128 cap, uint64 periodLength) {
        ExposureBudget.Policy memory p = ExposureBudget.Policy(periodLimit, cap, periodLength);
        require(ExposureBudget.isValid(p));
        policy = p;
        CAP0 = cap;
    }

    function charge(uint256 amount) external {
        usage.charge(policy, amount);
        total += amount;
        assert(total <= CAP0);
        assert(amount == 0 || usage.periodSpent <= policy.periodLimit);
    }

    function tighten(uint128 periodLimit, uint128 cap, uint64 periodLength) external {
        ExposureBudget.Policy memory next = ExposureBudget.Policy(periodLimit, cap, periodLength);
        require(ExposureBudget.isValid(next) && ExposureBudget.isTighter(next, policy));
        policy = next;
    }
}
