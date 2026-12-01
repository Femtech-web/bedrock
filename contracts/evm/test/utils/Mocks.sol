// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC7913SignatureVerifier} from "../../src/interfaces/IERC7913SignatureVerifier.sol";

/// Stand-in for the ML-DSA-87 verifier on Foundry's EVM, which has no pqcVerify.
/// A signature is valid when it equals keccak256(key, hash). The failure modes
/// model a verifier that accepts forgeries and one that rejects everything.
contract MockPrimaryVerifier is IERC7913SignatureVerifier {
    enum Behaviour {
        Honest,
        AcceptsForgeries,
        RejectsAll
    }

    Behaviour public behaviour;

    function setBehaviour(Behaviour b) external {
        behaviour = b;
    }

    function verify(bytes calldata key, bytes32 hash, bytes calldata signature) external view returns (bytes4) {
        if (behaviour == Behaviour.AcceptsForgeries) return IERC7913SignatureVerifier.verify.selector;
        if (behaviour == Behaviour.RejectsAll) return 0xffffffff;
        return keccak256(signature) == keccak256(abi.encodePacked(keccak256(abi.encode(key, hash))))
            ? IERC7913SignatureVerifier.verify.selector
            : bytes4(0xffffffff);
    }

    function sign(bytes memory key, bytes32 hash) external pure returns (bytes memory) {
        return abi.encodePacked(keccak256(abi.encode(key, hash)));
    }
}

/// Stand-in for pqcKeyStatus (0x0a02), etched at that address in tests.
contract MockPqcRegistry {
    mapping(address => bytes) internal keys;
    mapping(address => bool) internal proven;

    function set(address account, bytes calldata key, bool proven_) external {
        keys[account] = key;
        proven[account] = proven_;
    }

    function pqcKeyStatus(address account) external view returns (bool, uint8, bytes memory, bool) {
        bytes memory key = keys[account];
        return (key.length != 0, key.length != 0 ? 1 : 0, key, proven[account]);
    }
}

/// Dry-run stand-in for pqcVerify (0x0a01) on a local node: accepts any
/// well-sized ML-DSA-87 input. Used only to rehearse the operator scripts.
contract DryRunPqcVerify {
    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata) external pure returns (bool) {
        return pubkey.length == 2592 && signature.length == 4627;
    }
}
