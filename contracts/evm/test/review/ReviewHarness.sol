// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {HSS} from "../../src/verify/HSS.sol";
import {LMS} from "../../src/verify/LMS.sol";
import {VerifyStatus} from "../../src/verify/VerifyStatus.sol";

/// Review-only harness: calls the libraries over calldata, and probes how
/// they treat memory they do not own.
contract ReviewHarness {
    struct Case {
        bytes key;
        bytes message;
        bytes sig;
    }

    function lms(bytes calldata key, bytes calldata message, bytes calldata sig) external view returns (VerifyStatus) {
        return LMS.verify(key, message, sig);
    }

    function hss(bytes calldata key, bytes calldata message, bytes calldata sig) external view returns (VerifyStatus) {
        return HSS.verify(key, message, sig);
    }

    /// Two verifications in one frame, with a live allocation before them and
    /// every byte past the free pointer set to 0xff first.
    function memoryProbe(Case calldata a, Case calldata b)
        external
        view
        returns (VerifyStatus first, VerifyStatus second, bool guardIntact, bool freePointerKept)
    {
        bytes memory guard = new bytes(512);
        for (uint256 i = 0; i < guard.length; ++i) {
            guard[i] = bytes1(uint8(i * 7 + 1));
        }
        bytes32 before = keccak256(guard);
        uint256 fmp0;
        assembly ("memory-safe") {
            fmp0 := mload(0x40)
            for { let i := 0 } lt(i, 0x6000) { i := add(i, 32) } { mstore(add(fmp0, i), not(0)) }
        }
        first = LMS.verify(a.key, a.message, a.sig);
        second = LMS.verify(b.key, b.message, b.sig);
        uint256 fmp1;
        assembly ("memory-safe") {
            fmp1 := mload(0x40)
        }
        guardIntact = keccak256(guard) == before;
        freePointerKept = fmp1 >= fmp0;
    }

    /// The message lives in memory followed by non-zero bytes it does not own.
    function dirtyTail(bytes calldata key, bytes calldata message, bytes calldata sig)
        external
        view
        returns (VerifyStatus)
    {
        bytes memory m = bytes.concat(message, bytes32(type(uint256).max), bytes32(type(uint256).max));
        uint256 len = message.length;
        assembly ("memory-safe") {
            mstore(m, len)
        }
        return LMS.verify(key, m, sig);
    }
}
