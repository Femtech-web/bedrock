// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC7913SignatureVerifier} from "../interfaces/IERC7913SignatureVerifier.sol";
import {LMS} from "./LMS.sol";
import {VerifyStatus} from "./VerifyStatus.sol";

/// @title LMSVerifier
/// @notice ERC-7913 verifier for RFC 8554 LMS keys. The key is the 56-byte
/// LMS public key and the signed message is the 32-byte hash itself.
/// @dev Stateless: it accepts any valid leaf, including one used before.
/// Leaf-reuse protection belongs to the caller (see BedrockRoot).
contract LMSVerifier is IERC7913SignatureVerifier {
    function verify(bytes calldata key, bytes32 hash, bytes calldata signature) external view returns (bytes4) {
        return LMS.verify(key, abi.encodePacked(hash), signature) == VerifyStatus.Valid
            ? IERC7913SignatureVerifier.verify.selector
            : bytes4(0xffffffff);
    }

    /// @notice The same check with the failing rule named, for tooling and drills.
    function check(bytes calldata key, bytes32 hash, bytes calldata signature) external view returns (VerifyStatus) {
        return LMS.verify(key, abi.encodePacked(hash), signature);
    }
}
