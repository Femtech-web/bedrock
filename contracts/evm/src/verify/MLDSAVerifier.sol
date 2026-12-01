// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC7913SignatureVerifier} from "../interfaces/IERC7913SignatureVerifier.sol";
import {IQorePQC} from "../interfaces/IQorePQC.sol";

/// @title MLDSAVerifier
/// @notice ERC-7913 verifier for ML-DSA-87 keys over QoreChain's pqcVerify
/// precompile. The signed message is always the 32-byte hash, so the
/// precompile is never asked about an empty message.
/// @dev A missing precompile, a failed call or a malformed return is a rejection.
contract MLDSAVerifier is IERC7913SignatureVerifier {
    address internal constant PQC_VERIFY = 0x0000000000000000000000000000000000000a01;
    uint256 internal constant PUBLIC_KEY_LENGTH = 2592;
    uint256 internal constant SIGNATURE_LENGTH = 4627;

    function verify(bytes calldata key, bytes32 hash, bytes calldata signature) external view returns (bytes4) {
        if (key.length != PUBLIC_KEY_LENGTH || signature.length != SIGNATURE_LENGTH) return bytes4(0xffffffff);
        (bool ok, bytes memory ret) =
            PQC_VERIFY.staticcall(abi.encodeCall(IQorePQC.pqcVerify, (key, signature, abi.encodePacked(hash))));
        if (!ok || ret.length != 32 || abi.decode(ret, (uint256)) != 1) return bytes4(0xffffffff);
        return IERC7913SignatureVerifier.verify.selector;
    }
}
