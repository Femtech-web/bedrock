// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC7913SignatureVerifier} from "../interfaces/IERC7913SignatureVerifier.sol";
import {ExposureBudget} from "../core/ExposureBudget.sol";
import {BedrockVault} from "../examples/BedrockVault.sol";

/// Comparison designs for Bedrock's evaluation and public challenge. They are
/// deliberately weaker than Bedrock; do not use them to hold real value.

/// Baseline A: the conventional design. One ML-DSA key controls the treasury
/// without limits, and the key is rotated by a signature from the current key
/// (the same shape as x/pqc's MsgRotatePQCKey).
contract SingleRootBaselineVault {
    receive() external payable {}

    IERC7913SignatureVerifier public immutable verifier;
    bytes32 public keyHash;
    uint256 public nonce;

    constructor(IERC7913SignatureVerifier verifier_, bytes32 keyHash_) payable {
        verifier = verifier_;
        keyHash = keyHash_;
    }

    function digest(bytes32 action) public view returns (bytes32) {
        return keccak256(abi.encode(block.chainid, address(this), nonce, action));
    }

    function payout(address to, uint256 amount, bytes calldata key, bytes calldata sig) external {
        _check(keccak256(abi.encode("payout", to, amount)), key, sig);
        (bool ok,) = to.call{value: amount}("");
        require(ok);
    }

    function rotate(bytes32 newKeyHash, bytes calldata key, bytes calldata sig) external {
        _check(keccak256(abi.encode("rotate", newKeyHash)), key, sig);
        keyHash = newKeyHash;
    }

    function _check(bytes32 action, bytes calldata key, bytes calldata sig) internal {
        require(keccak256(key) == keyHash, "key");
        require(verifier.verify(key, digest(action), sig) == IERC7913SignatureVerifier.verify.selector, "sig");
        nonce++;
    }
}

/// Baseline B: a strong independent guardian. Identical to Bedrock in every
/// rule except that the second root is another ML-DSA key checked by an
/// ML-DSA verifier, so both roots share one signature family.
contract GuardianBaselineVault is BedrockVault {
    IERC7913SignatureVerifier public immutable guardianVerifier;

    constructor(
        address primaryVerifier_,
        bytes memory primaryKey,
        bytes memory guardianKey,
        ExposureBudget.Policy memory policy,
        uint64 dualActivationDelay,
        uint64 withdrawalDelay,
        uint64 obligationDelay
    )
        BedrockVault(
            primaryVerifier_,
            primaryKey,
            address(0),
            guardianKey,
            policy,
            dualActivationDelay,
            withdrawalDelay,
            obligationDelay
        )
    {
        guardianVerifier = IERC7913SignatureVerifier(primaryVerifier_);
    }

    function _isRecoveryKey(bytes memory key) internal pure override returns (bool) {
        return key.length != 0;
    }

    function _checkRecovery(bytes32 digest, bytes calldata key, bytes calldata signature) internal view override {
        if (keccak256(key) != recoveryKeyHash) revert RecoveryKeyMismatch();
        if (guardianVerifier.verify(key, digest, signature) != IERC7913SignatureVerifier.verify.selector) {
            revert PrimarySignatureInvalid();
        }
    }
}
