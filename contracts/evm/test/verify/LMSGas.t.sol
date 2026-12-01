// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC7913SignatureVerifier} from "../../src/interfaces/IERC7913SignatureVerifier.sol";
import {LMSVerifier} from "../../src/verify/LMSVerifier.sol";

/// Execution gas of the ERC-7913 LMS adapter, per parameter set, over 32
/// signatures each (LM-OTS cost depends on the digest). Results go to
/// docs/results/g1-lms-gas.json. Calldata and intrinsic transaction gas are
/// not included; those are measured on diana.
contract LMSGasTest is Test {
    struct GasSet {
        bytes[] digests;
        uint256 lmsType;
        uint256 otsType;
        bytes publicKey;
        bytes[] signatures;
    }

    function test_gasPerParameterSet() public {
        LMSVerifier verifier = new LMSVerifier();
        string memory json = vm.readFile(string.concat(vm.projectRoot(), "/../../fixtures/lmsgo/gas.json"));
        GasSet[] memory sets = abi.decode(
            vm.parseJsonTypeArray(
                json,
                ".sets",
                "GasSet(bytes[] digests,uint256 lmsType,uint256 otsType,bytes publicKey,bytes[] signatures)"
            ),
            (GasSet[])
        );
        string memory out;
        for (uint256 s = 0; s < sets.length; ++s) {
            GasSet memory set = sets[s];
            uint256 lo = type(uint256).max;
            uint256 hi;
            uint256 total;
            for (uint256 i = 0; i < set.signatures.length; ++i) {
                bytes32 digest = bytes32(set.digests[i]);
                uint256 start = gasleft();
                bytes4 magic = verifier.verify(set.publicKey, digest, set.signatures[i]);
                uint256 used = start - gasleft();
                assertEq(magic, IERC7913SignatureVerifier.verify.selector);
                assertEq(
                    verifier.verify(set.publicKey, digest ^ bytes32(uint256(1)), set.signatures[i]), bytes4(0xffffffff)
                );
                if (used < lo) lo = used;
                if (used > hi) hi = used;
                total += used;
            }
            string memory key = string.concat("lms", vm.toString(set.lmsType), "_ots", vm.toString(set.otsType));
            vm.serializeUint(key, "lmsType", set.lmsType);
            vm.serializeUint(key, "otsType", set.otsType);
            vm.serializeUint(key, "signatureBytes", set.signatures[0].length);
            vm.serializeUint(key, "samples", set.signatures.length);
            vm.serializeUint(key, "minGas", lo);
            vm.serializeUint(key, "maxGas", hi);
            string memory row = vm.serializeUint(key, "meanGas", total / set.signatures.length);
            out = vm.serializeString("sets", key, row);
            emit log_named_string(
                key,
                string.concat(
                    vm.toString(lo), " / ", vm.toString(total / set.signatures.length), " / ", vm.toString(hi)
                )
            );
        }
        vm.writeJson(out, string.concat(vm.projectRoot(), "/../../docs/results/g1-lms-gas.json"));
    }
}
