// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC7913SignatureVerifier} from "../../src/interfaces/IERC7913SignatureVerifier.sol";
import {MLDSAVerifier} from "../../src/verify/MLDSAVerifier.sol";

/// Stand-in for pqcVerify (0x0a01) that can misbehave in every way the
/// adapter must treat as a rejection.
contract StubPqcVerify {
    enum Mode {
        True,
        False,
        Reverts,
        Short,
        Long,
        NonCanonical,
        CheckInputs
    }

    Mode public mode;
    bytes32 public expected;

    function configure(Mode mode_, bytes32 expected_) external {
        mode = mode_;
        expected = expected_;
    }

    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message)
        external
        view
        returns (bool)
    {
        Mode m = mode;
        if (m == Mode.Reverts) revert();
        if (m == Mode.Short) {
            assembly ("memory-safe") {
                mstore(0, shl(248, 1))
                return(0, 1)
            }
        }
        if (m == Mode.Long) {
            assembly ("memory-safe") {
                mstore(0, 1)
                mstore(32, 0)
                return(0, 64)
            }
        }
        if (m == Mode.NonCanonical) {
            assembly ("memory-safe") {
                mstore(0, 2)
                return(0, 32)
            }
        }
        if (m == Mode.False) return false;
        if (m == Mode.CheckInputs) return keccak256(abi.encode(pubkey, signature, message)) == expected;
        return true;
    }
}

/// The ML-DSA-87 ERC-7913 adapter: accepts only a canonical `true` from the
/// precompile, never calls it with wrong-sized inputs, and turns every
/// failure into a rejection rather than a revert.
contract MLDSAVerifierTest is Test {
    address internal constant PQC_VERIFY = address(0x0a01);
    bytes4 internal constant MAGIC = IERC7913SignatureVerifier.verify.selector;
    bytes4 internal constant REJECT = 0xffffffff;

    MLDSAVerifier internal verifier;
    bytes internal key = new bytes(2592);
    bytes internal sig = new bytes(4627);

    function setUp() public {
        verifier = new MLDSAVerifier();
        vm.etch(PQC_VERIFY, address(new StubPqcVerify()).code);
    }

    function _mode(StubPqcVerify.Mode mode) internal {
        StubPqcVerify(PQC_VERIFY).configure(mode, bytes32(0));
    }

    function test_acceptsOnlyCanonicalTrue() public {
        _mode(StubPqcVerify.Mode.True);
        assertEq(verifier.verify(key, keccak256("m"), sig), MAGIC);
        _mode(StubPqcVerify.Mode.False);
        assertEq(verifier.verify(key, keccak256("m"), sig), REJECT);
    }

    function test_precompileFailuresAreRejections() public {
        StubPqcVerify.Mode[4] memory modes = [
            StubPqcVerify.Mode.Reverts,
            StubPqcVerify.Mode.Short,
            StubPqcVerify.Mode.Long,
            StubPqcVerify.Mode.NonCanonical
        ];
        for (uint256 i; i < modes.length; ++i) {
            _mode(modes[i]);
            assertEq(verifier.verify(key, keccak256("m"), sig), REJECT);
        }
    }

    function test_missingPrecompileIsARejection() public {
        vm.etch(PQC_VERIFY, "");
        assertEq(verifier.verify(key, keccak256("m"), sig), REJECT);
    }

    function testFuzz_signedMessageIsTheHashBytes(bytes32 hash, uint8 keyByte, uint8 sigByte) public {
        key[7] = bytes1(keyByte);
        sig[4626] = bytes1(sigByte);
        StubPqcVerify(PQC_VERIFY).configure(
            StubPqcVerify.Mode.CheckInputs, keccak256(abi.encode(key, sig, abi.encodePacked(hash)))
        );
        assertEq(verifier.verify(key, hash, sig), MAGIC);
        assertEq(verifier.verify(key, hash ^ bytes32(uint256(1)), sig), REJECT);
    }

    function testFuzz_wrongLengthsNeverReachThePrecompile(uint16 keyLength, uint16 sigLength) public {
        keyLength = uint16(bound(keyLength, 0, 6000));
        sigLength = uint16(bound(sigLength, 0, 6000));
        vm.assume(keyLength != 2592 || sigLength != 4627);
        _mode(StubPqcVerify.Mode.True);
        vm.expectCall(PQC_VERIFY, bytes(""), 0);
        assertEq(verifier.verify(new bytes(keyLength), keccak256("m"), new bytes(sigLength)), REJECT);
    }
}
