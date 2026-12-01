// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {VerifyStatus} from "../../src/verify/VerifyStatus.sol";
import {LMSTestSigner} from "./LMSTestSigner.sol";
import {VerifyHarness} from "./VerifyHarness.sol";

/// The test signer is itself checked against published data before any
/// Bedrock test relies on it.
contract SignerCheckTest is Test {
    function test_rfcTestCase2BottomKeyFromPublishedSeed() public {
        string memory rfc = vm.readFile(string.concat(vm.projectRoot(), "/../../fixtures/rfc8554/vectors.json"));
        bytes memory seed = vm.parseJsonBytes(rfc, ".cases[1].privateKey.bottomSeed");
        bytes memory id = vm.parseJsonBytes(rfc, ".cases[1].privateKey.bottomI");
        bytes memory expected = vm.parseJsonBytes(rfc, ".cases[1].lms[1].publicKey");
        LMSTestSigner signer = new LMSTestSigner(4, bytes16(id), bytes32(seed));
        assertEq(signer.publicKey(), expected);
    }

    function test_signaturesVerifyOnEveryLeaf() public {
        LMSTestSigner signer = new LMSTestSigner(3, bytes16(keccak256("id")), keccak256("seed"));
        VerifyHarness harness = new VerifyHarness();
        bytes memory pub = signer.publicKey();
        for (uint32 q = 0; q < 32; ++q) {
            bytes memory message = abi.encodePacked(keccak256(abi.encode(q)));
            assertEq(uint8(harness.lms(pub, message, signer.sign(q, message))), uint8(VerifyStatus.Valid));
        }
    }
}
