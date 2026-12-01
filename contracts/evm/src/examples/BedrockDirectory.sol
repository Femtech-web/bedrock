// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {BedrockCore} from "../core/BedrockCore.sol";
import {ExposureBudget} from "../core/ExposureBudget.sol";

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
