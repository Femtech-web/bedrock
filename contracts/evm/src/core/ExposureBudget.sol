// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title ExposureBudget
/// @notice How much one signature family may commit on its own: at most
/// `periodLimit` per window of `periodLength` seconds, and at most `cap` in
/// total until both families sign a checkpoint. A window opens at the first
/// charge after the previous one ended, so any interval of `periodLength`
/// seconds sees at most 2 * periodLimit; `cap` is the hard bound.
library ExposureBudget {
    struct Policy {
        uint128 periodLimit;
        uint128 cap;
        uint64 periodLength;
    }

    struct Usage {
        uint128 periodSpent;
        uint128 capSpent;
        uint64 periodStart;
    }

    error ExposureExceeded(uint256 requested, uint256 available);

    function available(Usage memory usage, Policy memory policy) internal view returns (uint256) {
        uint256 periodSpent = _windowEnded(usage, policy) ? 0 : usage.periodSpent;
        uint256 inPeriod = policy.periodLimit > periodSpent ? policy.periodLimit - periodSpent : 0;
        uint256 inCap = policy.cap > usage.capSpent ? policy.cap - usage.capSpent : 0;
        return inPeriod < inCap ? inPeriod : inCap;
    }

    function charge(Usage storage usage, Policy memory policy, uint256 amount) internal {
        if (_windowEnded(usage, policy)) {
            usage.periodStart = uint64(block.timestamp);
            usage.periodSpent = 0;
        }
        uint256 limit = available(usage, policy);
        if (amount > limit) revert ExposureExceeded(amount, limit);
        // amount <= cap <= type(uint128).max, so the casts are exact.
        // forge-lint: disable-next-line(unsafe-typecast)
        usage.periodSpent += uint128(amount);
        // forge-lint: disable-next-line(unsafe-typecast)
        usage.capSpent += uint128(amount);
    }

    /// @notice True when `next` allows nothing that `current` forbids.
    function isTighter(Policy memory next, Policy memory current) internal pure returns (bool) {
        return
            next.periodLimit <= current.periodLimit && next.cap <= current.cap
                && next.periodLength >= current.periodLength;
    }

    function isValid(Policy memory policy) internal pure returns (bool) {
        return policy.periodLength != 0 && policy.periodLimit <= policy.cap;
    }

    function _windowEnded(Usage memory usage, Policy memory policy) private view returns (bool) {
        return block.timestamp >= uint256(usage.periodStart) + policy.periodLength;
    }
}
