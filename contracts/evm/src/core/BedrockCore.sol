// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC7913SignatureVerifier} from "../interfaces/IERC7913SignatureVerifier.sol";
import {IQorePQC} from "../interfaces/IQorePQC.sol";
import {LMS} from "../verify/LMS.sol";
import {VerifyStatus} from "../verify/VerifyStatus.sol";
import {ExposureBudget} from "./ExposureBudget.sol";
import {IBedrock} from "./IBedrock.sol";

/// @title BedrockCore
/// @notice Cryptographic continuity for an application's authority. Inherit it,
/// hash each privileged action, pass the hash to `_authorize`, and charge any
/// value the action commits with `_charge`. Anything stamped with `epoch` is
/// void once the recovery root declares an incident.
/// @dev Rules, in one place:
///  - Primary alone or recovery alone: bounded by its own exposure budget.
///  - Both together: unbounded; required to loosen policy, reset budgets, or
///    rotate the recovery key while the primary is healthy.
///  - Only the recovery root declares incidents. An incident bumps the epoch,
///    restores the base policy and either installs a successor primary or
///    enters Recovery mode, where the primary verifier is never called.
///  - Separate nonces per root: primary activity can never stale a recovery
///    signature. Recovery leaves must strictly increase.
abstract contract BedrockCore is IBedrock {
    using ExposureBudget for ExposureBudget.Usage;

    string public constant VERSION = "bedrock-core/0.1.0";

    address internal constant PQC_KEY_STATUS = 0x0000000000000000000000000000000000000a02;
    uint8 internal constant MLDSA87 = 1;

    bytes32 private constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant AUTHORIZATION_TYPEHASH = keccak256(
        "Authorization(uint8 signers,bytes32 action,uint64 epoch,uint64 primaryNonce,uint64 recoveryNonce,uint64 deadline)"
    );
    bytes32 internal constant INCIDENT_TYPEHASH =
        keccak256("DeclareIncident(address successorVerifier,bytes32 successorKeyHash,bytes32 reason)");
    bytes32 internal constant ROTATE_RECOVERY_TYPEHASH = keccak256("RotateRecoveryKey(bytes32 newKeyHash)");
    bytes32 internal constant POLICY_TYPEHASH =
        keccak256("Policy(uint128 periodLimit,uint128 cap,uint64 periodLength,bool base)");
    bytes32 internal constant CHECKPOINT_TYPEHASH = keccak256("Checkpoint(uint64 epoch)");

    uint64 public immutable DUAL_ACTIVATION_DELAY;

    Mode public mode;
    uint64 public epoch;
    mapping(uint64 epoch => uint64 endedAt) public epochEndedAt;

    address public primaryVerifier;
    bytes32 public primaryKeyHash;
    uint64 public primaryNonce;
    uint64 public primaryDualAfter;

    bytes32 public recoveryKeyHash;
    uint64 public recoveryNonce;
    uint32 public recoveryNextLeaf;

    ExposureBudget.Policy internal _basePolicy;
    ExposureBudget.Policy internal _activePolicy;
    ExposureBudget.Usage internal _primaryUsage;
    ExposureBudget.Usage internal _recoveryUsage;

    /// @param registryAccount If set, the primary key must be the ML-DSA-87 key
    /// this account registered in x/pqc with a proof of possession.
    constructor(
        address primaryVerifier_,
        bytes memory primaryKey,
        address registryAccount,
        bytes memory recoveryKey,
        ExposureBudget.Policy memory policy,
        uint64 dualActivationDelay
    ) {
        if (primaryVerifier_ == address(0) || primaryKey.length == 0) {
            revert InvalidSuccessor();
        }
        if (!_isRecoveryKey(recoveryKey)) revert InvalidRecoveryKey();
        if (!ExposureBudget.isValid(policy)) revert InvalidPolicy();
        if (registryAccount != address(0)) _checkRegistered(registryAccount, primaryKey);

        primaryVerifier = primaryVerifier_;
        primaryKeyHash = keccak256(primaryKey);
        recoveryKeyHash = keccak256(recoveryKey);
        _basePolicy = policy;
        _activePolicy = policy;
        DUAL_ACTIVATION_DELAY = dualActivationDelay;
    }

    // ---------------------------------------------------------------------
    // Continuity transitions
    // ---------------------------------------------------------------------

    /// @notice The recovery root retires the current primary. With a successor
    /// the application returns to Normal under the new key (key compromise);
    /// without one it enters Recovery mode (verifier or family failure).
    /// @dev Anyone may submit it: the authority is the recovery root's signature,
    /// not msg.sender, so an unrelated relayer can deliver it.
    function declareIncident(
        address successorVerifier,
        bytes32 successorKeyHash,
        bytes32 reason,
        Authorization calldata auth
    ) external {
        if ((successorVerifier == address(0)) != (successorKeyHash == bytes32(0))) {
            revert InvalidSuccessor();
        }
        Signers signers =
            _authorize(keccak256(abi.encode(INCIDENT_TYPEHASH, successorVerifier, successorKeyHash, reason)), auth);
        if (signers != Signers.Recovery && signers != Signers.Both) revert RecoveryRequired();

        epochEndedAt[epoch] = uint64(block.timestamp);
        uint64 next = ++epoch;
        _activePolicy = _basePolicy;
        primaryVerifier = successorVerifier;
        primaryKeyHash = successorKeyHash;
        if (successorVerifier == address(0)) {
            mode = Mode.Recovery;
        } else {
            mode = Mode.Normal;
            primaryDualAfter = uint64(block.timestamp) + DUAL_ACTIVATION_DELAY;
        }
        emit IncidentDeclared(next, reason, mode, successorVerifier, successorKeyHash);
    }

    /// @notice Replaces the recovery key, e.g. before its leaves run out. Needs
    /// both roots in Normal mode and the recovery root in Recovery mode.
    function rotateRecoveryKey(bytes calldata newKey, Authorization calldata auth) external {
        if (!_isRecoveryKey(newKey)) revert InvalidRecoveryKey();
        bytes32 newKeyHash = keccak256(newKey);
        Signers signers = _authorize(keccak256(abi.encode(ROTATE_RECOVERY_TYPEHASH, newKeyHash)), auth);
        if (mode == Mode.Normal ? signers != Signers.Both : signers != Signers.Recovery) revert DualRequired();

        recoveryKeyHash = newKeyHash;
        recoveryNextLeaf = 0;
        emit RecoveryKeyRotated(newKeyHash);
    }

    /// @notice Either root may narrow the active policy. An incident restores the base.
    function tightenPolicy(ExposureBudget.Policy calldata policy, Authorization calldata auth) external {
        _authorize(_policyAction(policy, false), auth);
        if (!ExposureBudget.isValid(policy) || !ExposureBudget.isTighter(policy, _activePolicy)) {
            revert PolicyNotTighter();
        }
        _activePolicy = policy;
        emit PolicyChanged(policy, false);
    }

    /// @notice Sets the base and active policy; both roots must sign.
    function setPolicy(ExposureBudget.Policy calldata policy, Authorization calldata auth) external {
        if (_authorize(_policyAction(policy, true), auth) != Signers.Both) revert DualRequired();
        if (!ExposureBudget.isValid(policy)) revert InvalidPolicy();
        _basePolicy = policy;
        _activePolicy = policy;
        emit PolicyChanged(policy, true);
    }

    /// @notice Both roots confirm the state; single-family caps start again.
    function checkpoint(Authorization calldata auth) external {
        if (_authorize(keccak256(abi.encode(CHECKPOINT_TYPEHASH, epoch)), auth) != Signers.Both) {
            revert DualRequired();
        }
        _primaryUsage.capSpent = 0;
        _recoveryUsage.capSpent = 0;
        emit Checkpointed(epoch);
    }

    // ---------------------------------------------------------------------
    // Views for signers, tooling and the continuity manifest
    // ---------------------------------------------------------------------

    function domainSeparator() public view returns (bytes32) {
        return
            keccak256(abi.encode(DOMAIN_TYPEHASH, keccak256("Bedrock"), keccak256("1"), block.chainid, address(this)));
    }

    /// @notice The digest the given roots sign for `action` at the current nonces.
    function authorizationDigest(Signers signers, bytes32 action, uint64 deadline) public view returns (bytes32) {
        uint64 pn = uint8(signers) & 1 != 0 ? primaryNonce : 0;
        uint64 rn = uint8(signers) & 2 != 0 ? recoveryNonce : 0;
        return _digest(signers, action, pn, rn, deadline);
    }

    function incidentAction(address successorVerifier, bytes32 successorKeyHash, bytes32 reason)
        external
        pure
        returns (bytes32)
    {
        return keccak256(abi.encode(INCIDENT_TYPEHASH, successorVerifier, successorKeyHash, reason));
    }

    function rotateRecoveryAction(bytes32 newKeyHash) external pure returns (bytes32) {
        return keccak256(abi.encode(ROTATE_RECOVERY_TYPEHASH, newKeyHash));
    }

    function policyAction(ExposureBudget.Policy calldata policy, bool base) external pure returns (bytes32) {
        return _policyAction(policy, base);
    }

    function checkpointAction() external view returns (bytes32) {
        return keccak256(abi.encode(CHECKPOINT_TYPEHASH, epoch));
    }

    function available(Signers family) public view returns (uint256) {
        if (family == Signers.Primary) return _primaryUsage.available(_activePolicy);
        if (family == Signers.Recovery) return _recoveryUsage.available(_activePolicy);
        return type(uint256).max;
    }

    function manifest() external view returns (Manifest memory) {
        return Manifest({
            version: VERSION,
            mode: mode,
            epoch: epoch,
            primaryVerifier: primaryVerifier,
            primaryKeyHash: primaryKeyHash,
            primaryDualAfter: primaryDualAfter,
            recoveryKeyHash: recoveryKeyHash,
            recoveryNextLeaf: recoveryNextLeaf,
            primaryNonce: primaryNonce,
            recoveryNonce: recoveryNonce,
            basePolicy: _basePolicy,
            activePolicy: _activePolicy,
            primaryAvailable: available(Signers.Primary),
            recoveryAvailable: available(Signers.Recovery),
            dualActivationDelay: DUAL_ACTIVATION_DELAY
        });
    }

    // ---------------------------------------------------------------------
    // Integration surface
    // ---------------------------------------------------------------------

    /// @notice Verifies whichever roots signed `action`, consumes their nonces
    /// and returns who signed. Callers decide whether that set suffices.
    function _authorize(bytes32 action, Authorization calldata auth) internal returns (Signers signers) {
        if (block.timestamp > auth.deadline) revert AuthorizationExpired();
        bool byPrimary = auth.primarySignature.length != 0;
        bool byRecovery = auth.recoverySignature.length != 0;
        if (!byPrimary && !byRecovery) revert NoSignature();
        if (byPrimary && mode == Mode.Recovery) revert PrimaryUnavailable();
        signers = Signers((byPrimary ? 1 : 0) | (byRecovery ? 2 : 0));
        if (signers == Signers.Both && block.timestamp < primaryDualAfter) {
            revert PrimaryNotYetDualCapable(primaryDualAfter);
        }

        uint64 pn = byPrimary ? primaryNonce : 0;
        uint64 rn = byRecovery ? recoveryNonce : 0;
        bytes32 digest = _digest(signers, action, pn, rn, auth.deadline);
        if (byPrimary) {
            _checkPrimary(digest, auth.primaryKey, auth.primarySignature);
            primaryNonce = pn + 1;
        }
        if (byRecovery) {
            _checkRecovery(digest, auth.recoveryKey, auth.recoverySignature);
            recoveryNonce = rn + 1;
        }
        emit Authorized(signers, action, epoch, pn, rn);
    }

    /// @notice Charges value committed by a single root against its budget.
    /// Dual authorizations are not charged.
    function _charge(Signers signers, uint256 amount) internal {
        if (signers == Signers.Primary) {
            _primaryUsage.charge(_activePolicy, amount);
        } else if (signers == Signers.Recovery) {
            _recoveryUsage.charge(_activePolicy, amount);
        } else if (signers != Signers.Both) {
            revert NoSignature();
        }
        emit ExposureCharged(signers, amount);
    }

    /// @notice True while a commitment stamped with `stampedEpoch` and
    /// maturing at `readyAt` is (or has become) binding: it matured before
    /// its epoch ended, or its epoch is still current and it has matured.
    function _isEstablished(uint64 stampedEpoch, uint64 readyAt) internal view returns (bool) {
        if (stampedEpoch == epoch) return block.timestamp >= readyAt;
        return readyAt <= epochEndedAt[stampedEpoch];
    }

    // ---------------------------------------------------------------------
    // Internals
    // ---------------------------------------------------------------------

    function _digest(Signers signers, bytes32 action, uint64 pn, uint64 rn, uint64 deadline)
        private
        view
        returns (bytes32)
    {
        bytes32 structHash =
            keccak256(abi.encode(AUTHORIZATION_TYPEHASH, uint8(signers), action, epoch, pn, rn, deadline));
        return keccak256(abi.encodePacked(hex"1901", domainSeparator(), structHash));
    }

    function _checkPrimary(bytes32 digest, bytes calldata key, bytes calldata signature) private view {
        if (keccak256(key) != primaryKeyHash) revert PrimaryKeyMismatch();
        (bool ok, bytes memory ret) =
            primaryVerifier.staticcall(abi.encodeCall(IERC7913SignatureVerifier.verify, (key, digest, signature)));
        // The whole word must be the selector, zero-padded: a non-canonical answer is a rejection.
        // forge-lint: disable-next-line(unsafe-typecast)
        if (!ok || ret.length != 32 || bytes32(ret) != bytes32(IERC7913SignatureVerifier.verify.selector)) {
            revert PrimarySignatureInvalid();
        }
    }

    /// @dev Virtual only so the same-family baseline in src/baselines can swap
    /// the second root's verifier. Overriding it gives up Bedrock's guarantee.
    function _checkRecovery(bytes32 digest, bytes calldata key, bytes calldata signature) internal virtual {
        if (keccak256(key) != recoveryKeyHash) revert RecoveryKeyMismatch();
        VerifyStatus status = LMS.verify(key, abi.encodePacked(digest), signature);
        if (status != VerifyStatus.Valid) revert RecoverySignatureInvalid(status);
        uint32 leaf = LMS.leafIndex(signature);
        if (leaf < recoveryNextLeaf) revert RecoveryLeafUsed(leaf, recoveryNextLeaf);
        recoveryNextLeaf = leaf + 1;
    }

    function _checkRegistered(address account, bytes memory primaryKey) private view {
        (bool registered, uint8 algorithm, bytes memory key, bool proven) =
            IQorePQC(PQC_KEY_STATUS).pqcKeyStatus(account);
        if (!registered || !proven || algorithm != MLDSA87 || keccak256(key) != keccak256(primaryKey)) {
            revert RegistryKeyMismatch();
        }
    }

    function _isRecoveryKey(bytes memory key) internal pure virtual returns (bool) {
        if (key.length != LMS.PUBLIC_KEY_LENGTH) return false;
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 lmsType = uint32(bytes4(key));
        uint256 otsType;
        assembly {
            otsType := shr(224, mload(add(key, 36)))
        }
        (uint256 w,,) = LMS.otsParams(otsType);
        return LMS.treeHeight(lmsType) != 0 && w != 0;
    }

    function _policyAction(ExposureBudget.Policy calldata policy, bool base) private pure returns (bytes32) {
        return keccak256(abi.encode(POLICY_TYPEHASH, policy.periodLimit, policy.cap, policy.periodLength, base));
    }
}
