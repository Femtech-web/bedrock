// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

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
