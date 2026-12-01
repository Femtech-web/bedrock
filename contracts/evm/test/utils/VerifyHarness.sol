// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {HSS} from "../../src/verify/HSS.sol";
import {LMS} from "../../src/verify/LMS.sol";
import {VerifyStatus} from "../../src/verify/VerifyStatus.sol";

/// Exposes the libraries over calldata, the way deployed callers use them.
contract VerifyHarness {
    function lms(bytes calldata publicKey, bytes calldata message, bytes calldata signature)
        external
        view
        returns (VerifyStatus)
    {
        return LMS.verify(publicKey, message, signature);
    }

    function hss(bytes calldata publicKey, bytes calldata message, bytes calldata signature)
        external
        view
        returns (VerifyStatus)
    {
        return HSS.verify(publicKey, message, signature);
    }

    function lmsGas(bytes calldata publicKey, bytes calldata message, bytes calldata signature)
        external
        view
        returns (VerifyStatus status, uint256 gasUsed)
    {
        uint256 start = gasleft();
        status = LMS.verify(publicKey, message, signature);
        gasUsed = start - gasleft();
    }
}
