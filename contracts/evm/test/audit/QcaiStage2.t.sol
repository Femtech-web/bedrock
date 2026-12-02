// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IBedrock} from "../../src/core/IBedrock.sol";
import {BedrockFixture} from "../utils/BedrockFixture.sol";

/// QCAI Stage 2 repeated Stage 1's five findings; only the rotation finding
/// changed, from a race to front-running. Responses: docs/AUDIT.md.
contract QcaiStage2Test is BedrockFixture {
    /// A front-runner holding no key can copy a pending rotation, but can only
    /// apply the key the roots signed; the owner's copy then fails harmlessly.
    function test_F5_frontRunnerCanOnlyApplyTheSignedRotation() public {
        bytes memory signedKey = abi.encodePacked(uint32(6), uint32(3), bytes16(0), bytes32(uint256(1)));
        bytes memory otherKey = abi.encodePacked(uint32(6), uint32(3), bytes16(0), bytes32(uint256(2)));
        IBedrock.Authorization memory a = _auth(IBedrock.Signers.Both, vault.rotateRecoveryAction(keccak256(signedKey)));

        vm.prank(attacker);
        vm.expectRevert(IBedrock.PrimarySignatureInvalid.selector);
        vault.rotateRecoveryKey(otherKey, a);

        vm.prank(attacker);
        vault.rotateRecoveryKey(signedKey, a);
        assertEq(vault.recoveryKeyHash(), keccak256(signedKey));

        vm.expectRevert(IBedrock.PrimarySignatureInvalid.selector);
        vault.rotateRecoveryKey(signedKey, a);
        assertEq(vault.recoveryKeyHash(), keccak256(signedKey));
    }
}
