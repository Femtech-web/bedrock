// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IBedrock} from "../../src/core/IBedrock.sol";
import {BedrockDirectory} from "../../src/examples/BedrockDirectory.sol";
import {BedrockFixture} from "../utils/BedrockFixture.sol";
import {MockPrimaryVerifier} from "../utils/Mocks.sol";

/// The same Core in a context that holds configuration instead of value.
contract BedrockDirectoryTest is BedrockFixture {
    BedrockDirectory internal dir;
    bytes32 internal constant NAME = "oracle-signer";

    function setUp() public override {
        super.setUp();
        dir = new BedrockDirectory(address(verifier), primaryKey, address(0), recoveryKey, DUAL_DELAY, 1 days);
    }

    function _sign(IBedrock.Signers s, bytes32 value) internal returns (IBedrock.Authorization memory a) {
        a.deadline = uint64(block.timestamp + 1 hours);
        bytes32 digest = dir.authorizationDigest(s, dir.updateAction(NAME, value), a.deadline);
        if (uint8(s) & 1 != 0) {
            a.primaryKey = primaryKey;
            a.primarySignature = verifier.sign(primaryKey, digest);
        }
        if (uint8(s) & 2 != 0) {
            a.recoveryKey = recoveryKey;
            a.recoverySignature = recovery.sign(leaf++, abi.encodePacked(digest));
        }
    }

    function test_singleRootUpdateWaitsForDelay() public {
        dir.propose(NAME, "v1", _sign(IBedrock.Signers.Primary, "v1"));
        vm.expectRevert(BedrockDirectory.NothingToActivate.selector);
        dir.activate(NAME);
        vm.warp(block.timestamp + 1 days);
        dir.activate(NAME);
        assertEq(dir.valueOf(NAME), "v1");
    }

    function test_dualUpdateIsImmediate() public {
        dir.propose(NAME, "v2", _sign(IBedrock.Signers.Both, "v2"));
        assertEq(dir.valueOf(NAME), "v2");
    }

    function test_incidentVoidsForgedPendingUpdate() public {
        verifier.setBehaviour(MockPrimaryVerifier.Behaviour.AcceptsForgeries);
        dir.propose(NAME, "attacker", _sign(IBedrock.Signers.Primary, "attacker"));
        dir.declareIncident(address(0), bytes32(0), "forgery", _signIncident());
        vm.warp(block.timestamp + 30 days);
        vm.expectRevert(BedrockDirectory.NothingToActivate.selector);
        dir.activate(NAME);
        assertEq(dir.valueOf(NAME), bytes32(0));

        // The surviving root keeps governing the directory.
        dir.propose(NAME, "v3", _sign(IBedrock.Signers.Recovery, "v3"));
        vm.warp(block.timestamp + 1 days);
        dir.activate(NAME);
        assertEq(dir.valueOf(NAME), "v3");
    }

    function test_maturedUpdateSurvivesIncident() public {
        dir.propose(NAME, "v1", _sign(IBedrock.Signers.Primary, "v1"));
        vm.warp(block.timestamp + 1 days);
        dir.declareIncident(address(0), bytes32(0), "forgery", _signIncident());
        dir.activate(NAME);
        assertEq(dir.valueOf(NAME), "v1");
    }

    function _signIncident() internal returns (IBedrock.Authorization memory a) {
        a.deadline = uint64(block.timestamp + 1 hours);
        bytes32 digest = dir.authorizationDigest(
            IBedrock.Signers.Recovery, dir.incidentAction(address(0), bytes32(0), "forgery"), a.deadline
        );
        a.recoveryKey = recoveryKey;
        a.recoverySignature = recovery.sign(leaf++, abi.encodePacked(digest));
    }
}
