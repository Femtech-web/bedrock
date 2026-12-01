// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {IBedrock} from "../../src/core/IBedrock.sol";
import {ExposureBudget} from "../../src/core/ExposureBudget.sol";
import {BedrockVault} from "../../src/examples/BedrockVault.sol";
import {LMSTestSigner} from "./LMSTestSigner.sol";
import {MockPqcRegistry, MockPrimaryVerifier} from "./Mocks.sol";

/// A funded vault with a primary root (mock ML-DSA verifier), an LMS recovery
/// root (H5/W4 test signer), one depositor and helpers that sign exactly what
/// the contract will check.
abstract contract BedrockFixture is Test {
    uint128 internal constant PERIOD_LIMIT = 2 ether;
    uint128 internal constant CAP = 5 ether;
    uint64 internal constant PERIOD = 1 days;
    uint64 internal constant DUAL_DELAY = 2 days;
    uint64 internal constant WITHDRAWAL_DELAY = 1 days;
    uint64 internal constant OBLIGATION_DELAY = 3 days;

    BedrockVault internal vault;
    MockPrimaryVerifier internal verifier;
    LMSTestSigner internal recovery;
    bytes internal recoveryKey;
    bytes internal primaryKey = abi.encodePacked(keccak256("primary"), keccak256("ml-dsa-87 stand-in"));
    uint32 internal leaf;

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal attacker = makeAddr("attacker");
    address internal relayer = makeAddr("relayer");

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        verifier = new MockPrimaryVerifier();
        recovery = new LMSTestSigner(3, bytes16(keccak256("bedrock-test-id")), keccak256("bedrock-test-seed"));
        recoveryKey = recovery.publicKey();
        vault = _deployVault(address(0));
        vm.deal(address(this), 100 ether);
        (bool ok,) = address(vault).call{value: 20 ether}("");
        assertTrue(ok);
        vm.deal(alice, 10 ether);
        vm.prank(alice);
        vault.deposit{value: 10 ether}();
    }

    function _policy() internal pure returns (ExposureBudget.Policy memory) {
        return ExposureBudget.Policy({periodLimit: PERIOD_LIMIT, cap: CAP, periodLength: PERIOD});
    }

    function _deployVault(address registryAccount) internal returns (BedrockVault) {
        return new BedrockVault(
            address(verifier),
            primaryKey,
            registryAccount,
            recoveryKey,
            _policy(),
            DUAL_DELAY,
            WITHDRAWAL_DELAY,
            OBLIGATION_DELAY
        );
    }

    function _auth(IBedrock.Signers signers, bytes32 action) internal returns (IBedrock.Authorization memory a) {
        return _authFor(vault, signers, action, primaryKey);
    }

    function _authFor(BedrockVault target, IBedrock.Signers signers, bytes32 action, bytes memory key)
        internal
        returns (IBedrock.Authorization memory a)
    {
        a.deadline = uint64(block.timestamp + 1 hours);
        bytes32 digest = target.authorizationDigest(signers, action, a.deadline);
        if (uint8(signers) & 1 != 0) {
            a.primaryKey = key;
            a.primarySignature = verifier.sign(key, digest);
        }
        if (uint8(signers) & 2 != 0) {
            a.recoveryKey = recoveryKey;
            a.recoverySignature = recovery.sign(leaf++, abi.encodePacked(digest));
        }
    }

    function _primary(bytes32 action) internal returns (IBedrock.Authorization memory) {
        return _auth(IBedrock.Signers.Primary, action);
    }

    function _recovery(bytes32 action) internal returns (IBedrock.Authorization memory) {
        return _auth(IBedrock.Signers.Recovery, action);
    }

    function _both(bytes32 action) internal returns (IBedrock.Authorization memory) {
        return _auth(IBedrock.Signers.Both, action);
    }

    /// The recovery root retires the primary and enters Recovery mode.
    function _declareFamilyFailure(bytes32 reason) internal {
        vault.declareIncident(
            address(0), bytes32(0), reason, _recovery(vault.incidentAction(address(0), bytes32(0), reason))
        );
    }

    function _declareKeyCompromise(bytes memory successorKey) internal {
        bytes32 h = keccak256(successorKey);
        vault.declareIncident(
            address(verifier),
            h,
            "key-compromise",
            _recovery(vault.incidentAction(address(verifier), h, "key-compromise"))
        );
    }

    function _payout(address to, uint256 amount, IBedrock.Signers signers) internal {
        vault.payout(to, amount, _auth(signers, vault.payoutAction(to, amount)));
    }
}
