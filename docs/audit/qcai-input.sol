// SPDX-License-Identifier: MIT
pragma solidity =0.8.28 ^0.8.28;

// src/core/ExposureBudget.sol

/// @title ExposureBudget
/// @notice How much one signature family may commit on its own: at most
/// `periodLimit` per window of `periodLength` seconds, and at most `cap` in
/// total until both families sign a checkpoint. A window opens at the first
/// charge after the previous one ended, so any interval of `periodLength`
/// seconds sees at most 2 * periodLimit; `cap` is the hard bound.
library ExposureBudget {
    struct Policy {
        uint128 periodLimit;
        uint128 cap;
        uint64 periodLength;
    }

    struct Usage {
        uint128 periodSpent;
        uint128 capSpent;
        uint64 periodStart;
    }

    error ExposureExceeded(uint256 requested, uint256 available);

    function available(Usage memory usage, Policy memory policy) internal view returns (uint256) {
        uint256 periodSpent = _windowEnded(usage, policy) ? 0 : usage.periodSpent;
        uint256 inPeriod = policy.periodLimit > periodSpent ? policy.periodLimit - periodSpent : 0;
        uint256 inCap = policy.cap > usage.capSpent ? policy.cap - usage.capSpent : 0;
        return inPeriod < inCap ? inPeriod : inCap;
    }

    function charge(Usage storage usage, Policy memory policy, uint256 amount) internal {
        if (_windowEnded(usage, policy)) {
            usage.periodStart = uint64(block.timestamp);
            usage.periodSpent = 0;
        }
        uint256 limit = available(usage, policy);
        if (amount > limit) revert ExposureExceeded(amount, limit);
        // amount <= cap <= type(uint128).max, so the casts are exact.
        // forge-lint: disable-next-line(unsafe-typecast)
        usage.periodSpent += uint128(amount);
        // forge-lint: disable-next-line(unsafe-typecast)
        usage.capSpent += uint128(amount);
    }

    /// @notice True when `next` allows nothing that `current` forbids.
    function isTighter(Policy memory next, Policy memory current) internal pure returns (bool) {
        return
            next.periodLimit <= current.periodLimit && next.cap <= current.cap
                && next.periodLength >= current.periodLength;
    }

    function isValid(Policy memory policy) internal pure returns (bool) {
        return policy.periodLength != 0 && policy.periodLimit <= policy.cap;
    }

    function _windowEnded(Usage memory usage, Policy memory policy) private view returns (bool) {
        return block.timestamp >= uint256(usage.periodStart) + policy.periodLength;
    }
}

// src/interfaces/IERC7913SignatureVerifier.sol

/// @notice ERC-7913: verifier for keys that have no Ethereum address.
/// Returns this function's selector when the signature is valid.
interface IERC7913SignatureVerifier {
    function verify(bytes calldata key, bytes32 hash, bytes calldata signature) external view returns (bytes4);
}

// src/interfaces/IQorePQC.sol

/// @notice QoreChain x/pqc precompiles, as published in qorechain/build-before-qday.
/// pqcVerify is at 0x0a01 and pqcKeyStatus at 0x0a02; both are live on the diana testnet.
interface IQorePQC {
    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message)
        external
        view
        returns (bool valid);

    function pqcKeyStatus(address account)
        external
        view
        returns (bool registered, uint8 algorithmId, bytes memory pubkey, bool possessionProven);
}

// src/verify/VerifyStatus.sol

/// @notice Outcome of a hash-based signature check. Anything other than
/// Valid is a rejection; the code says which RFC 8554 rule failed.
enum VerifyStatus {
    Valid,
    PublicKeyLength,
    UnsupportedLmsType,
    UnsupportedOtsType,
    SignatureLength,
    OtsTypeMismatch,
    LmsTypeMismatch,
    LeafOutOfRange,
    RootMismatch,
    UnsupportedLevels,
    LevelMismatch
}

// src/verify/LMS.sol

/// @title LMS
/// @notice Leighton-Micali signature verification, RFC 8554 Section 5.4.2,
/// for the SHA-256 parameter sets: LMS types 5-9 (M32, H5..H25) and
/// LM-OTS types 1-4 (N32, W1..W8). SHA-256 comes from the 0x02 precompile.
/// @dev Every length, type and leaf index is checked before any hashing.
/// Verification is stateless: it cannot see leaf reuse. Callers that accept
/// these signatures must track used leaves themselves.
library LMS {
    uint256 internal constant PUBLIC_KEY_LENGTH = 56;

    uint256 private constant D_PBLC = 0x8080;
    uint256 private constant D_MESG = 0x8181;
    uint256 private constant D_LEAF = 0x8282;
    uint256 private constant D_INTR = 0x8383;

    /// @return h Merkle tree height, or 0 if the type is not supported.
    function treeHeight(uint256 lmsType) internal pure returns (uint256 h) {
        if (lmsType >= 5 && lmsType <= 9) h = (lmsType - 4) * 5;
    }

    /// @return w Winternitz width, p chain count, ls checksum shift; w is 0 if unsupported.
    function otsParams(uint256 otsType) internal pure returns (uint256 w, uint256 p, uint256 ls) {
        if (otsType == 1) return (1, 265, 7);
        if (otsType == 2) return (2, 133, 6);
        if (otsType == 3) return (4, 67, 4);
        if (otsType == 4) return (8, 34, 0);
    }

    /// @notice Byte length of the LMS signature at the start of `data`, read
    /// from its embedded types; 0 if the types are unsupported or truncated.
    function encodedLength(bytes calldata data) internal pure returns (uint256) {
        if (data.length < 8) return 0;
        (uint256 w, uint256 p,) = otsParams(uint32(bytes4(data[4:8])));
        if (w == 0) return 0;
        uint256 lmsTypeOffset = 40 + 32 * p;
        if (data.length < lmsTypeOffset + 4) return 0;
        uint256 h = treeHeight(uint32(bytes4(data[lmsTypeOffset:lmsTypeOffset + 4])));
        if (h == 0) return 0;
        return lmsTypeOffset + 4 + 32 * h;
    }

    function verify(bytes calldata publicKey, bytes memory message, bytes calldata signature)
        internal
        view
        returns (VerifyStatus)
    {
        (VerifyStatus status, uint256 q, uint256 h, uint256 otsType) = _parse(publicKey, signature);
        if (status != VerifyStatus.Valid) return status;
        bytes32 root = _candidateRoot(publicKey, message, signature, q, h, otsType);
        return root == bytes32(publicKey[24:56]) ? VerifyStatus.Valid : VerifyStatus.RootMismatch;
    }

    /// @dev RFC 8554 Algorithm 6a steps 1-2 and the length checks of 6a step 2.
    function _parse(bytes calldata publicKey, bytes calldata signature)
        private
        pure
        returns (VerifyStatus, uint256 q, uint256 h, uint256 otsType)
    {
        if (publicKey.length != PUBLIC_KEY_LENGTH) return (VerifyStatus.PublicKeyLength, 0, 0, 0);
        uint256 lmsType = uint32(bytes4(publicKey[0:4]));
        otsType = uint32(bytes4(publicKey[4:8]));
        h = treeHeight(lmsType);
        if (h == 0) return (VerifyStatus.UnsupportedLmsType, 0, 0, 0);
        (uint256 w, uint256 p,) = otsParams(otsType);
        if (w == 0) return (VerifyStatus.UnsupportedOtsType, 0, 0, 0);

        if (signature.length < 8) return (VerifyStatus.SignatureLength, 0, 0, 0);
        if (uint32(bytes4(signature[4:8])) != otsType) return (VerifyStatus.OtsTypeMismatch, 0, 0, 0);
        uint256 lmsTypeOffset = 40 + 32 * p;
        if (signature.length < lmsTypeOffset + 4) return (VerifyStatus.SignatureLength, 0, 0, 0);
        if (uint32(bytes4(signature[lmsTypeOffset:lmsTypeOffset + 4])) != lmsType) {
            return (VerifyStatus.LmsTypeMismatch, 0, 0, 0);
        }
        q = uint32(bytes4(signature[0:4]));
        if (q >> h != 0) return (VerifyStatus.LeafOutOfRange, 0, 0, 0);
        if (signature.length != lmsTypeOffset + 4 + 32 * h) return (VerifyStatus.SignatureLength, 0, 0, 0);
        return (VerifyStatus.Valid, q, h, otsType);
    }

    function _candidateRoot(
        bytes calldata publicKey,
        bytes memory message,
        bytes calldata signature,
        uint256 q,
        uint256 h,
        uint256 otsType
    ) private view returns (bytes32) {
        (uint256 w, uint256 p, uint256 ls) = otsParams(otsType);
        (uint256 buf, bytes32 digest) = _messageDigest(publicKey, message, signature, q);
        uint256 y = _offset(signature) + 40;
        bytes32 kc = _otsPublicKey(buf, digest, y, q, w, p, ls);
        return _merkleRoot(buf, kc, y + 32 * p + 4, q, h);
    }

    /// @notice Leaf index of a signature that has already passed verify().
    function leafIndex(bytes calldata signature) internal pure returns (uint32) {
        return uint32(bytes4(signature[0:4]));
    }

    function _offset(bytes calldata data) private pure returns (uint256 offset) {
        assembly {
            offset := data.offset
        }
    }

    // RFC 8554 Algorithms 4b and 6a, split in three steps. They share one
    // scratch buffer past the free pointer whose first 16 bytes stay I.
    // Input lengths have been checked by verify().

    /// @dev Q = H(I || u32 q || D_MESG || C || message).
    function _messageDigest(bytes calldata publicKey, bytes memory message, bytes calldata signature, uint256 q)
        private
        view
        returns (uint256 buf, bytes32 digest)
    {
        assembly ("memory-safe") {
            buf := mload(0x40)
            mstore(buf, calldataload(add(publicKey.offset, 8)))
            mstore(add(buf, 16), shl(208, or(shl(16, q), D_MESG)))
            calldatacopy(add(buf, 22), add(signature.offset, 8), 32)
            let len := mload(message)
            mcopy(add(buf, 54), add(message, 32), len)
            if iszero(staticcall(gas(), 0x02, buf, add(54, len), 0x00, 0x20)) { revert(0, 0) }
            digest := mload(0x00)
        }
    }

    /// @dev Runs each Winternitz chain from its coefficient to the end, hashing
    /// I || u32 q || u16 i || u8 j || tmp in place (55 bytes at buf), and
    /// returns Kc = H(I || u32 q || D_PBLC || z[0] .. z[p-1]) built at buf + 64.
    function _otsPublicKey(uint256 buf, bytes32 digest, uint256 y, uint256 q, uint256 w, uint256 p, uint256 ls)
        private
        view
        returns (bytes32 kc)
    {
        assembly ("memory-safe") {
            mstore(add(buf, 64), mload(buf))
            mstore(add(buf, 80), shl(208, or(shl(16, q), D_PBLC)))
            let mask := sub(shl(w, 1), 1)
            // Sum of (2^w - 1 - coef) over the digest; becomes the shifted checksum.
            let sum := 0
            for { let i := 0 } lt(i, p) { i := add(i, 1) } {
                let a
                switch lt(i, div(256, w))
                case 1 {
                    a := and(shr(sub(256, mul(add(i, 1), w)), digest), mask)
                    sum := add(sum, sub(mask, a))
                }
                default {
                    if eq(i, div(256, w)) { sum := shl(ls, sum) }
                    a := and(shr(sub(16, mul(add(sub(i, div(256, w)), 1), w)), sum), mask)
                }
                mstore(add(buf, 16), shl(200, or(shl(24, q), shl(8, i))))
                calldatacopy(add(buf, 23), add(y, mul(i, 32)), 32)
                for { let j := a } lt(j, mask) { j := add(j, 1) } {
                    mstore8(add(buf, 22), j)
                    if iszero(staticcall(gas(), 0x02, buf, 55, add(buf, 23), 0x20)) { revert(0, 0) }
                }
                mstore(add(buf, add(86, mul(i, 32))), mload(add(buf, 23)))
            }
            if iszero(staticcall(gas(), 0x02, add(buf, 64), add(22, mul(p, 32)), 0x00, 0x20)) {
                revert(0, 0)
            }
            kc := mload(0x00)
        }
    }

    /// @dev Climbs from leaf 2^h + q to the root with the authentication path.
    function _merkleRoot(uint256 buf, bytes32 kc, uint256 path, uint256 q, uint256 h)
        private
        view
        returns (bytes32 root)
    {
        assembly ("memory-safe") {
            let node := add(shl(h, 1), q)
            mstore(add(buf, 16), shl(208, or(shl(16, node), D_LEAF)))
            mstore(add(buf, 22), kc)
            if iszero(staticcall(gas(), 0x02, buf, 54, 0x00, 0x20)) { revert(0, 0) }
            for { let i := 0 } lt(i, h) { i := add(i, 1) } {
                let sibling := calldataload(add(path, mul(i, 32)))
                let tmp := mload(0x00)
                let odd := and(node, 1)
                node := shr(1, node)
                mstore(add(buf, 16), shl(208, or(shl(16, node), D_INTR)))
                switch odd
                case 0 {
                    mstore(add(buf, 22), tmp)
                    mstore(add(buf, 54), sibling)
                }
                default {
                    mstore(add(buf, 22), sibling)
                    mstore(add(buf, 54), tmp)
                }
                if iszero(staticcall(gas(), 0x02, buf, 86, 0x00, 0x20)) { revert(0, 0) }
            }
            root := mload(0x00)
        }
    }
}

// src/verify/HSS.sol

/// @title HSS
/// @notice Hierarchical signature verification over LMS, RFC 8554 Section 6.3.
/// Public key: u32 L || LMS public key. Signature: u32 Nspk || (LMS signature
/// || child LMS public key) * Nspk || LMS signature.
library HSS {
    uint256 internal constant MAX_LEVELS = 8;
    uint256 internal constant PUBLIC_KEY_LENGTH = 4 + LMS.PUBLIC_KEY_LENGTH;

    function verify(bytes calldata publicKey, bytes memory message, bytes calldata signature)
        internal
        view
        returns (VerifyStatus)
    {
        if (publicKey.length != PUBLIC_KEY_LENGTH) return VerifyStatus.PublicKeyLength;
        uint256 levels = uint32(bytes4(publicKey[0:4]));
        if (levels == 0 || levels > MAX_LEVELS) return VerifyStatus.UnsupportedLevels;
        if (signature.length < 4) return VerifyStatus.SignatureLength;
        if (uint256(uint32(bytes4(signature[0:4]))) + 1 != levels) return VerifyStatus.LevelMismatch;

        bytes calldata key = publicKey[4:];
        uint256 offset = 4;
        for (uint256 i = 1; i < levels; ++i) {
            bytes calldata rest = signature[offset:];
            uint256 sigLen = LMS.encodedLength(rest);
            if (sigLen == 0 || rest.length < sigLen + LMS.PUBLIC_KEY_LENGTH) return VerifyStatus.SignatureLength;
            bytes calldata child = rest[sigLen:sigLen + LMS.PUBLIC_KEY_LENGTH];
            VerifyStatus status = LMS.verify(key, child, rest[:sigLen]);
            if (status != VerifyStatus.Valid) return status;
            key = child;
            offset += sigLen + LMS.PUBLIC_KEY_LENGTH;
        }
        return LMS.verify(key, message, signature[offset:]);
    }
}

// src/core/IBedrock.sol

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

// src/verify/MLDSAVerifier.sol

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

// src/verify/LMSVerifier.sol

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

// src/core/BedrockCore.sol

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

// src/examples/BedrockDirectory.sol

/// @title BedrockDirectory
/// @notice Second reference application: a name -> value registry (a signer
/// directory, an oracle set, protocol parameters) governed by Bedrock. It
/// moves no value, so it uses Bedrock for authority continuity only:
///  - an update signed by one root takes effect after UPDATE_DELAY, and is
///    void if an incident is declared before then;
///  - an update signed by both roots takes effect at once.
contract BedrockDirectory is BedrockCore {
    struct Pending {
        bytes32 value;
        uint64 epoch;
        uint64 readyAt;
    }

    bytes32 internal constant UPDATE_TYPEHASH = keccak256("Update(bytes32 name,bytes32 value)");

    uint64 public immutable UPDATE_DELAY;

    mapping(bytes32 name => bytes32) internal _values;
    mapping(bytes32 name => Pending) public pending;

    event UpdateProposed(bytes32 indexed name, bytes32 value, uint64 readyAt, Signers signers);
    event Updated(bytes32 indexed name, bytes32 value);

    error NothingToActivate();

    constructor(
        address primaryVerifier_,
        bytes memory primaryKey,
        address registryAccount,
        bytes memory recoveryKey,
        uint64 dualActivationDelay,
        uint64 updateDelay
    )
        BedrockCore(
            primaryVerifier_,
            primaryKey,
            registryAccount,
            recoveryKey,
            ExposureBudget.Policy({periodLimit: 0, cap: 0, periodLength: 1}),
            dualActivationDelay
        )
    {
        UPDATE_DELAY = updateDelay;
    }

    function propose(bytes32 name, bytes32 value, Authorization calldata auth) external {
        Signers signers = _authorize(updateAction(name, value), auth);
        if (signers == Signers.Both) {
            delete pending[name];
            _values[name] = value;
            emit Updated(name, value);
            return;
        }
        uint64 readyAt = uint64(block.timestamp) + UPDATE_DELAY;
        pending[name] = Pending(value, epoch, readyAt);
        emit UpdateProposed(name, value, readyAt, signers);
    }

    /// @notice Anyone may apply a pending update once it is binding.
    function activate(bytes32 name) external {
        Pending memory p = pending[name];
        if (p.readyAt == 0 || !_isEstablished(p.epoch, p.readyAt)) revert NothingToActivate();
        delete pending[name];
        _values[name] = p.value;
        emit Updated(name, p.value);
    }

    function valueOf(bytes32 name) external view returns (bytes32) {
        return _values[name];
    }

    function updateAction(bytes32 name, bytes32 value) public pure returns (bytes32) {
        return keccak256(abi.encode(UPDATE_TYPEHASH, name, value));
    }
}

// src/examples/BedrockVault.sol

/// @title BedrockVault
/// @notice Reference application for Bedrock Core: a native-QOR vault with
/// user deposits and a protocol treasury.
///
/// What survives an incident, and what does not:
///  - User balances and withdrawal requests belong to users. No authority,
///    healthy or compromised, can touch them; claims are permissionless.
///  - Obligations the authority scheduled become binding once their delay has
///    passed. Ones still inside their delay when an incident is declared are
///    void, and their reserved funds return to the treasury.
///  - Delegations are stamped with the epoch and die with it.
///  - Treasury payouts, obligations and delegations by a single root are
///    charged to that root's exposure budget when they are created.
/// The vault is not upgradeable and has no arbitrary-call path, so there is
/// no route for value to leave other than the functions below.
contract BedrockVault is BedrockCore {
    struct Withdrawal {
        address owner;
        uint128 amount;
        uint64 claimableAt;
        bool claimed;
    }

    struct Obligation {
        address beneficiary;
        uint128 amount;
        uint64 epoch;
        uint64 readyAt;
        uint64 unlockAt;
        bool closed;
    }

    struct Delegation {
        uint128 remaining;
        uint64 epoch;
        uint64 expiry;
    }

    bytes32 internal constant PAYOUT_TYPEHASH = keccak256("Payout(address to,uint256 amount)");
    bytes32 internal constant OBLIGATION_TYPEHASH =
        keccak256("ScheduleObligation(address beneficiary,uint256 amount,uint64 unlockAt)");
    bytes32 internal constant DELEGATION_TYPEHASH =
        keccak256("Delegate(address operator,uint256 allowance,uint64 expiry)");

    uint64 public immutable WITHDRAWAL_DELAY;
    uint64 public immutable OBLIGATION_DELAY;

    mapping(address => uint256) public balanceOf;
    uint256 public totalDeposits;
    uint256 public totalPendingWithdrawals;
    uint256 public totalReserved;
    Withdrawal[] public withdrawals;
    Obligation[] public obligations;
    mapping(address operator => Delegation) public delegations;

    event Deposited(address indexed user, uint256 amount);
    event WithdrawalRequested(uint256 indexed id, address indexed user, uint256 amount, uint64 claimableAt);
    event WithdrawalClaimed(uint256 indexed id, address indexed user, uint256 amount);
    event TreasuryFunded(address indexed from, uint256 amount);
    event Paid(address indexed to, uint256 amount, Signers signers);
    event ObligationScheduled(uint256 indexed id, address indexed beneficiary, uint256 amount, uint64 readyAt);
    event ObligationSettled(uint256 indexed id, address indexed beneficiary, uint256 amount);
    event ObligationVoided(uint256 indexed id, uint256 amount);
    event Delegated(address indexed operator, uint256 allowance, uint64 expiry, uint64 epoch);
    event OperatorPaid(address indexed operator, address indexed to, uint256 amount);

    error ZeroAmount();
    error InsufficientBalance();
    error InsufficientTreasury(uint256 requested, uint256 treasury);
    error NotClaimable();
    error NotVoid();
    error DelegationInvalid();
    error TransferFailed();
    error DelayTooShort();
    error AmountTooLarge();

    constructor(
        address primaryVerifier_,
        bytes memory primaryKey,
        address registryAccount,
        bytes memory recoveryKey,
        ExposureBudget.Policy memory policy,
        uint64 dualActivationDelay,
        uint64 withdrawalDelay,
        uint64 obligationDelay
    ) BedrockCore(primaryVerifier_, primaryKey, registryAccount, recoveryKey, policy, dualActivationDelay) {
        if (obligationDelay == 0) revert DelayTooShort();
        WITHDRAWAL_DELAY = withdrawalDelay;
        OBLIGATION_DELAY = obligationDelay;
    }

    receive() external payable {
        emit TreasuryFunded(msg.sender, msg.value);
    }

    // ---------------------------------------------------------------------
    // Users: outside every authority's reach
    // ---------------------------------------------------------------------

    function deposit() external payable {
        if (msg.value == 0) revert ZeroAmount();
        balanceOf[msg.sender] += msg.value;
        totalDeposits += msg.value;
        emit Deposited(msg.sender, msg.value);
    }

    function requestWithdrawal(uint256 amount) external returns (uint256 id) {
        if (amount == 0) revert ZeroAmount();
        if (amount > balanceOf[msg.sender]) revert InsufficientBalance();
        balanceOf[msg.sender] -= amount;
        totalDeposits -= amount;
        totalPendingWithdrawals += amount;
        uint64 claimableAt = uint64(block.timestamp) + WITHDRAWAL_DELAY;
        id = withdrawals.length;
        withdrawals.push(Withdrawal(msg.sender, _toUint128(amount), claimableAt, false));
        emit WithdrawalRequested(id, msg.sender, amount, claimableAt);
    }

    /// @notice Anyone may complete a matured withdrawal; funds go to its owner.
    function claimWithdrawal(uint256 id) external {
        Withdrawal storage w = withdrawals[id];
        if (w.claimed || block.timestamp < w.claimableAt) revert NotClaimable();
        w.claimed = true;
        totalPendingWithdrawals -= w.amount;
        emit WithdrawalClaimed(id, w.owner, w.amount);
        _send(w.owner, w.amount);
    }

    // ---------------------------------------------------------------------
    // Authority: treasury, obligations, delegations
    // ---------------------------------------------------------------------

    function payout(address to, uint256 amount, Authorization calldata auth) external {
        Signers signers = _authorize(payoutAction(to, amount), auth);
        _commit(signers, amount);
        emit Paid(to, amount, signers);
        _send(to, amount);
    }

    /// @notice Reserves treasury funds for `beneficiary`, claimable from
    /// `unlockAt`. A single root's obligation binds only after
    /// OBLIGATION_DELAY; one signed by both roots binds at once.
    function scheduleObligation(address beneficiary, uint256 amount, uint64 unlockAt, Authorization calldata auth)
        external
        returns (uint256 id)
    {
        Signers signers = _authorize(obligationAction(beneficiary, amount, unlockAt), auth);
        _commit(signers, amount);
        totalReserved += amount;
        uint64 readyAt = signers == Signers.Both ? uint64(block.timestamp) : uint64(block.timestamp) + OBLIGATION_DELAY;
        id = obligations.length;
        obligations.push(Obligation(beneficiary, _toUint128(amount), epoch, readyAt, unlockAt, false));
        emit ObligationScheduled(id, beneficiary, amount, readyAt);
    }

    /// @notice Anyone may settle a binding, unlocked obligation to its beneficiary.
    function settleObligation(uint256 id) external {
        Obligation storage o = obligations[id];
        if (o.closed || !_isEstablished(o.epoch, o.readyAt) || block.timestamp < o.unlockAt) revert NotClaimable();
        o.closed = true;
        totalReserved -= o.amount;
        emit ObligationSettled(id, o.beneficiary, o.amount);
        _send(o.beneficiary, o.amount);
    }

    /// @notice Anyone may return a voided obligation's reserve to the treasury.
    function releaseObligation(uint256 id) external {
        Obligation storage o = obligations[id];
        if (o.closed || !isVoid(id)) revert NotVoid();
        o.closed = true;
        totalReserved -= o.amount;
        emit ObligationVoided(id, o.amount);
    }

    function delegate(address operator, uint256 allowance, uint64 expiry, Authorization calldata auth) external {
        Signers signers = _authorize(delegationAction(operator, allowance, expiry), auth);
        if (allowance == 0) revert ZeroAmount();
        _charge(signers, allowance);
        delegations[operator] = Delegation(_toUint128(allowance), epoch, expiry);
        emit Delegated(operator, allowance, expiry, epoch);
    }

    function operatorPayout(address to, uint256 amount) external {
        Delegation storage d = delegations[msg.sender];
        if (d.epoch != epoch || block.timestamp > d.expiry || amount > d.remaining) revert DelegationInvalid();
        d.remaining -= _toUint128(amount);
        _requireTreasury(amount);
        emit OperatorPaid(msg.sender, to, amount);
        _send(to, amount);
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    /// @notice Funds no user, request or obligation has a claim on.
    function treasury() public view returns (uint256) {
        return address(this).balance - totalDeposits - totalPendingWithdrawals - totalReserved;
    }

    function isVoid(uint256 id) public view returns (bool) {
        Obligation storage o = obligations[id];
        return o.epoch < epoch && !_isEstablished(o.epoch, o.readyAt);
    }

    function isBinding(uint256 id) external view returns (bool) {
        Obligation storage o = obligations[id];
        return _isEstablished(o.epoch, o.readyAt);
    }

    function withdrawalCount() external view returns (uint256) {
        return withdrawals.length;
    }

    function obligationCount() external view returns (uint256) {
        return obligations.length;
    }

    function payoutAction(address to, uint256 amount) public pure returns (bytes32) {
        return keccak256(abi.encode(PAYOUT_TYPEHASH, to, amount));
    }

    function obligationAction(address beneficiary, uint256 amount, uint64 unlockAt) public pure returns (bytes32) {
        return keccak256(abi.encode(OBLIGATION_TYPEHASH, beneficiary, amount, unlockAt));
    }

    function delegationAction(address operator, uint256 allowance, uint64 expiry) public pure returns (bytes32) {
        return keccak256(abi.encode(DELEGATION_TYPEHASH, operator, allowance, expiry));
    }

    // ---------------------------------------------------------------------

    function _commit(Signers signers, uint256 amount) private {
        if (amount == 0) revert ZeroAmount();
        _requireTreasury(amount);
        _charge(signers, amount);
    }

    function _requireTreasury(uint256 amount) private view {
        uint256 available = treasury();
        if (amount > available) revert InsufficientTreasury(amount, available);
    }

    function _toUint128(uint256 amount) private pure returns (uint128) {
        if (amount > type(uint128).max) revert AmountTooLarge();
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint128(amount);
    }

    function _send(address to, uint256 amount) private {
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}

// cache/QcaiInput.sol
