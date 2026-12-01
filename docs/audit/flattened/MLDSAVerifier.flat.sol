// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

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
