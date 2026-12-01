// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ExposureBudget} from "./ExposureBudget.sol";
import {VerifyStatus} from "../verify/VerifyStatus.sol";

/// @title IBedrock
/// @notice Two authority roots from independent signature families. The
/// primary root is any ERC-7913 signer (ML-DSA-87 through pqcVerify on
/// QoreChain); the recovery root is an RFC 8554 LMS key whose verifier is
/// compiled into the contract. Either family alone has bounded power; both
/// together have full power; only the recovery root can declare an incident.
interface IBedrock {
    enum Mode {
        Normal,
        Recovery
    }

    /// @dev Values double as a bitmask: 1 primary, 2 recovery.
    enum Signers {
        None,
        Primary,
        Recovery,
        Both
    }

    /// @notice One authorization; leave a signature empty to omit that root.
    /// Keys travel in calldata and are checked against the stored hashes.
    struct Authorization {
        uint64 deadline;
        bytes primaryKey;
        bytes primarySignature;
        bytes recoveryKey;
        bytes recoverySignature;
    }

    struct Manifest {
        string version;
        Mode mode;
        uint64 epoch;
        address primaryVerifier;
        bytes32 primaryKeyHash;
        uint64 primaryDualAfter;
        bytes32 recoveryKeyHash;
        uint32 recoveryNextLeaf;
        uint64 primaryNonce;
        uint64 recoveryNonce;
        ExposureBudget.Policy basePolicy;
        ExposureBudget.Policy activePolicy;
        uint256 primaryAvailable;
        uint256 recoveryAvailable;
        uint64 dualActivationDelay;
    }

    event Authorized(
        Signers indexed signers, bytes32 indexed action, uint64 epoch, uint64 primaryNonce, uint64 recoveryNonce
    );
    event IncidentDeclared(
        uint64 indexed newEpoch, bytes32 reason, Mode mode, address successorVerifier, bytes32 successorKeyHash
    );
    event RecoveryKeyRotated(bytes32 indexed newKeyHash);
    event PolicyChanged(ExposureBudget.Policy policy, bool base);
    event Checkpointed(uint64 epoch);
    event ExposureCharged(Signers indexed family, uint256 amount);

    error AuthorizationExpired();
    error NoSignature();
    error PrimaryUnavailable();
    error PrimaryKeyMismatch();
    error PrimarySignatureInvalid();
    error RecoveryKeyMismatch();
    error RecoverySignatureInvalid(VerifyStatus status);
    error RecoveryLeafUsed(uint32 leaf, uint32 nextLeaf);
    error RecoveryRequired();
    error DualRequired();
    error PrimaryNotYetDualCapable(uint64 dualAfter);
    error PolicyNotTighter();
    error InvalidPolicy();
    error InvalidRecoveryKey();
    error InvalidSuccessor();
    error RegistryKeyMismatch();

    function mode() external view returns (Mode);
    function epoch() external view returns (uint64);
    function epochEndedAt(uint64 epoch) external view returns (uint64);
    function manifest() external view returns (Manifest memory);
    function authorizationDigest(Signers signers, bytes32 action, uint64 deadline) external view returns (bytes32);

    function declareIncident(
        address successorVerifier,
        bytes32 successorKeyHash,
        bytes32 reason,
        Authorization calldata auth
    ) external;
    function rotateRecoveryKey(bytes calldata newKey, Authorization calldata auth) external;
    function tightenPolicy(ExposureBudget.Policy calldata policy, Authorization calldata auth) external;
    function setPolicy(ExposureBudget.Policy calldata policy, Authorization calldata auth) external;
    function checkpoint(Authorization calldata auth) external;
}
