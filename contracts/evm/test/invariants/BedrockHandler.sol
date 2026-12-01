// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {IBedrock} from "../../src/core/IBedrock.sol";
import {ExposureBudget} from "../../src/core/ExposureBudget.sol";
import {BedrockVault} from "../../src/examples/BedrockVault.sol";
import {LMSTestSigner} from "../utils/LMSTestSigner.sol";
import {MockPrimaryVerifier} from "../utils/Mocks.sol";

/// Drives the vault through random sequences while keeping ghost books of
/// what every party is owed and what each single root has committed.
contract BedrockHandler is Test {
    BedrockVault public immutable vault;
    MockPrimaryVerifier public immutable verifier;
    LMSTestSigner public immutable recovery;
    bytes public recoveryKey;
    bytes public primaryKey;
    uint32 public leaf;

    address[3] public users = [address(0xA11CE), address(0xB0B), address(0xCA401)];
    address public constant SINK = address(0x51C);

    // Ghost books
    mapping(address => uint256) public ghostBalance;
    uint256 public ghostPending;
    uint256 public ghostReserved;
    mapping(address => uint256) public ghostPaidOut;
    uint256[2] public ghostSingleSinceCheckpoint;
    uint64 public ghostEpoch;
    uint32 public ghostLeaf;
    uint256 public ghostUserClaimMismatch;

    constructor(BedrockVault vault_, MockPrimaryVerifier verifier_, LMSTestSigner recovery_, bytes memory primaryKey_) {
        vault = vault_;
        verifier = verifier_;
        recovery = recovery_;
        recoveryKey = recovery_.publicKey();
        primaryKey = primaryKey_;
    }

    // ---- signing -------------------------------------------------------------

    function _family(uint256 seed) internal view returns (IBedrock.Signers) {
        bool recoveryLeft = leaf < 28;
        if (vault.mode() == IBedrock.Mode.Recovery) {
            return recoveryLeft ? IBedrock.Signers.Recovery : IBedrock.Signers.None;
        }
        uint256 pick = seed % 4;
        if (pick == 3 && recoveryLeft && block.timestamp >= vault.primaryDualAfter()) return IBedrock.Signers.Both;
        if (pick == 2 && recoveryLeft) return IBedrock.Signers.Recovery;
        return IBedrock.Signers.Primary;
    }

    function _sign(IBedrock.Signers s, bytes32 action) internal returns (IBedrock.Authorization memory a) {
        a.deadline = uint64(block.timestamp + 1 hours);
        bytes32 digest = vault.authorizationDigest(s, action, a.deadline);
        if (uint8(s) & 1 != 0) {
            a.primaryKey = primaryKey;
            a.primarySignature = verifier.sign(primaryKey, digest);
        }
        if (uint8(s) & 2 != 0) {
            a.recoveryKey = recoveryKey;
            a.recoverySignature = recovery.sign(leaf++, abi.encodePacked(digest));
        }
    }

    function _book(IBedrock.Signers s, uint256 amount) internal {
        if (s == IBedrock.Signers.Primary) ghostSingleSinceCheckpoint[0] += amount;
        if (s == IBedrock.Signers.Recovery) ghostSingleSinceCheckpoint[1] += amount;
    }

    // ---- user actions --------------------------------------------------------

    function deposit(uint256 who, uint256 amount) external {
        address u = users[who % 3];
        amount = bound(amount, 1, 5 ether);
        vm.deal(u, amount);
        vm.prank(u);
        vault.deposit{value: amount}();
        ghostBalance[u] += amount;
    }

    function requestWithdrawal(uint256 who, uint256 amount) external {
        address u = users[who % 3];
        if (ghostBalance[u] == 0) return;
        amount = bound(amount, 1, ghostBalance[u]);
        vm.prank(u);
        vault.requestWithdrawal(amount);
        ghostBalance[u] -= amount;
        ghostPending += amount;
    }

    function claimWithdrawal(uint256 index) external {
        uint256 n = vault.withdrawalCount();
        if (n == 0) return;
        uint256 id = index % n;
        (address owner, uint128 amount, uint64 claimableAt, bool claimed) = vault.withdrawals(id);
        if (claimed || block.timestamp < claimableAt) return;
        uint256 before = owner.balance;
        vault.claimWithdrawal(id);
        if (owner.balance - before != amount) ghostUserClaimMismatch++;
        ghostPending -= amount;
    }

    // ---- authority actions ---------------------------------------------------

    function payout(uint256 seed, uint256 amount) external {
        IBedrock.Signers s = _family(seed);
        if (s == IBedrock.Signers.None) return;
        uint256 room = s == IBedrock.Signers.Both ? vault.treasury() : _min(vault.available(s), vault.treasury());
        if (room == 0) return;
        amount = bound(amount, 1, room);
        vault.payout(SINK, amount, _sign(s, vault.payoutAction(SINK, amount)));
        _book(s, amount);
    }

    function overspend(uint256 seed) external {
        IBedrock.Signers s = _family(seed);
        if (s != IBedrock.Signers.Primary && s != IBedrock.Signers.Recovery) return;
        uint256 amount = vault.available(s) + 1;
        if (amount > vault.treasury()) return;
        IBedrock.Authorization memory a = _sign(s, vault.payoutAction(SINK, amount));
        vm.expectRevert();
        vault.payout(SINK, amount, a);
        if (s == IBedrock.Signers.Recovery) leaf--;
    }

    function scheduleObligation(uint256 seed, uint256 amount, uint256 unlockIn) external {
        IBedrock.Signers s = _family(seed);
        if (s == IBedrock.Signers.None) return;
        uint256 room = s == IBedrock.Signers.Both ? vault.treasury() : _min(vault.available(s), vault.treasury());
        if (room == 0) return;
        amount = bound(amount, 1, room);
        uint64 unlockAt = uint64(block.timestamp + bound(unlockIn, 0, 10 days));
        vault.scheduleObligation(SINK, amount, unlockAt, _sign(s, vault.obligationAction(SINK, amount, unlockAt)));
        _book(s, amount);
        ghostReserved += amount;
    }

    function settleOrRelease(uint256 index) external {
        uint256 n = vault.obligationCount();
        if (n == 0) return;
        uint256 id = index % n;
        (, uint128 amount,,, uint64 unlockAt, bool closed) = vault.obligations(id);
        if (closed) return;
        if (vault.isVoid(id)) {
            vault.releaseObligation(id);
            ghostReserved -= amount;
        } else if (vault.isBinding(id) && block.timestamp >= unlockAt) {
            vault.settleObligation(id);
            ghostReserved -= amount;
        }
    }

    function delegateAndSpend(uint256 seed, uint256 allowance, uint256 spend) external {
        IBedrock.Signers s = _family(seed);
        if (s == IBedrock.Signers.None) return;
        uint256 room = s == IBedrock.Signers.Both ? 10 ether : vault.available(s);
        if (room == 0) return;
        allowance = bound(allowance, 1, room);
        address op = address(0x0FE);
        uint64 expiry = uint64(block.timestamp + 5 days);
        vault.delegate(op, allowance, expiry, _sign(s, vault.delegationAction(op, allowance, expiry)));
        _book(s, allowance);
        spend = bound(spend, 1, allowance);
        if (spend > vault.treasury()) return;
        vm.prank(op);
        vault.operatorPayout(SINK, spend);
    }

    function tighten(uint256 seed, uint128 limit) external {
        IBedrock.Signers s = _family(seed);
        if (s == IBedrock.Signers.None || s == IBedrock.Signers.Both) return;
        ExposureBudget.Policy memory current = vault.manifest().activePolicy;
        limit = uint128(bound(limit, 0, current.periodLimit));
        ExposureBudget.Policy memory p = ExposureBudget.Policy(limit, current.cap, current.periodLength);
        vault.tightenPolicy(p, _sign(s, vault.policyAction(p, false)));
    }

    function checkpoint() external {
        if (vault.mode() != IBedrock.Mode.Normal || leaf >= 28 || block.timestamp < vault.primaryDualAfter()) return;
        vault.checkpoint(_sign(IBedrock.Signers.Both, vault.checkpointAction()));
        ghostSingleSinceCheckpoint[0] = 0;
        ghostSingleSinceCheckpoint[1] = 0;
    }

    function incident(uint256 seed) external {
        if (leaf >= 28) return;
        bool familyFailure = seed % 2 == 0;
        address v = familyFailure ? address(0) : address(verifier);
        bytes32 h = familyFailure ? bytes32(0) : keccak256(primaryKey);
        bytes32 reason = bytes32(seed);
        vault.declareIncident(v, h, reason, _sign(IBedrock.Signers.Recovery, vault.incidentAction(v, h, reason)));
    }

    function warp(uint256 secs) external {
        vm.warp(block.timestamp + bound(secs, 1, 3 days));
    }

    // ---- probes used by invariants -------------------------------------------

    /// Records monotone counters; returns false if either went backwards.
    function observeMonotone() external returns (bool ok) {
        ok = vault.epoch() >= ghostEpoch && vault.recoveryNextLeaf() >= ghostLeaf;
        ghostEpoch = vault.epoch();
        ghostLeaf = vault.recoveryNextLeaf();
    }

    function sumBalances() external view returns (uint256 sum) {
        for (uint256 i = 0; i < 3; ++i) {
            sum += ghostBalance[users[i]];
        }
    }

    function _min(uint256 a, uint256 b) internal pure returns (uint256) {
        return a < b ? a : b;
    }
}
