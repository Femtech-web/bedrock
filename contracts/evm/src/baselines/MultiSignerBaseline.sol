// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {MultiSignerERC7913} from "@openzeppelin/contracts/utils/cryptography/signers/MultiSignerERC7913.sol";

/// Baseline D: signature-family diversity without Bedrock's rules. OpenZeppelin
/// 5.6.1's MultiSignerERC7913, unmodified, holds an ML-DSA signer and one or two
/// LMS signers. As in OpenZeppelin's multisig accounts, one threshold governs
/// every operation, and signer, threshold and limit changes are calls the
/// account makes to itself. The daily limit stands in for a spending-limit
/// module. A comparison design; do not use it to hold real value.
contract MultiSignerBaselineVault is MultiSignerERC7913 {
    struct Call {
        address target;
        uint256 value;
        bytes data;
    }

    uint256 public nonce;
    uint256 public dailyLimit;
    uint256 public spentToday;
    uint256 public day;

    error OnlySelf();
    error InvalidSignature();
    error LimitExceeded();
    error CallFailed(uint256 index);

    modifier onlySelf() {
        if (msg.sender != address(this)) revert OnlySelf();
        _;
    }

    constructor(bytes[] memory signers, uint64 threshold_, uint256 dailyLimit_)
        MultiSignerERC7913(signers, threshold_)
    {
        dailyLimit = dailyLimit_;
    }

    receive() external payable {}

    function digest(Call[] calldata calls) public view returns (bytes32) {
        return keccak256(abi.encode(block.chainid, address(this), nonce, calls));
    }

    /// One authorization for a batch of calls, as in ERC-7579's batch mode.
    function execute(Call[] calldata calls, bytes calldata signature) external {
        if (!_rawSignatureValidation(digest(calls), signature)) revert InvalidSignature();
        nonce++;
        for (uint256 i = 0; i < calls.length; ++i) {
            _spend(calls[i].value);
            (bool ok,) = calls[i].target.call{value: calls[i].value}(calls[i].data);
            if (!ok) revert CallFailed(i);
        }
    }

    function addSigners(bytes[] memory signers) external onlySelf {
        _addSigners(signers);
    }

    function removeSigners(bytes[] memory signers) external onlySelf {
        _removeSigners(signers);
    }

    function setThreshold(uint64 threshold_) external onlySelf {
        _setThreshold(threshold_);
    }

    function setDailyLimit(uint256 limit) external onlySelf {
        dailyLimit = limit;
    }

    function _spend(uint256 value) internal {
        if (value == 0) return;
        uint256 today = block.timestamp / 1 days;
        if (today != day) (day, spentToday) = (today, 0);
        spentToday += value;
        if (spentToday > dailyLimit) revert LimitExceeded();
    }
}
