// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IBedrock} from "../../src/core/IBedrock.sol";
import {BedrockVault} from "../../src/examples/BedrockVault.sol";

/// A primary verifier that never answers: it burns all gas, or returns a large
/// returndata blob so the caller pays to copy it.
contract HostileVerifier {
    bool public bomb;

    function setBomb(bool b) external {
        bomb = b;
    }

    fallback(bytes calldata) external returns (bytes memory) {
        if (!bomb) {
            while (true) {}
        }
        assembly {
            return(0, 0x40000)
        }
    }
}

/// Receives funds from the vault and re-enters it once with a prepared call.
contract ReentrantReceiver {
    BedrockVault public immutable vault;
    bytes internal next;
    uint256 public attempts;
    uint256 public successes;

    constructor(BedrockVault v) {
        vault = v;
    }

    function arm(bytes calldata data) external {
        next = data;
    }

    function deposit() external payable {
        vault.deposit{value: msg.value}();
    }

    function requestWithdrawal(uint256 amount) external returns (uint256) {
        return vault.requestWithdrawal(amount);
    }

    function operatorPayout(address to, uint256 amount) external {
        vault.operatorPayout(to, amount);
    }

    receive() external payable {
        bytes memory data = next;
        if (data.length == 0) return;
        delete next;
        ++attempts;
        (bool ok,) = address(vault).call(data);
        if (ok) ++successes;
    }
}

contract RevertingReceiver {
    receive() external payable {
        revert("no");
    }
}

/// Holder of a stolen recovery key: retires the primary and replaces the
/// recovery key in one transaction, leaving the owner no block to react in.
contract AtomicLockout {
    function run(
        BedrockVault v,
        bytes32 reason,
        IBedrock.Authorization calldata incident,
        bytes calldata newKey,
        IBedrock.Authorization calldata rotation
    ) external {
        v.declareIncident(address(0), bytes32(0), reason, incident);
        v.rotateRecoveryKey(newKey, rotation);
    }
}
