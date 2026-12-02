// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {BedrockVault} from "../../../src/examples/BedrockVault.sol";
import {ExposureBudget} from "../../../src/core/ExposureBudget.sol";
import {IBedrock} from "../../../src/core/IBedrock.sol";
import {VerifyStatus} from "../../../src/verify/VerifyStatus.sol";
import {OracleVerifier} from "./BedrockCoreSymbolic.t.sol";

contract VaultHarness is BedrockVault {
    bool public recoveryAccept;

    constructor(address pv, bytes memory pk, bytes memory rk, ExposureBudget.Policy memory p)
        BedrockVault(pv, pk, address(0), rk, p, 0, 1 days, 1 days)
    {}

    function _isRecoveryKey(bytes memory key) internal pure override returns (bool) {
        return key.length != 0;
    }

    function _checkRecovery(bytes32, bytes calldata key, bytes calldata) internal view override {
        if (keccak256(key) != recoveryKeyHash) revert RecoveryKeyMismatch();
        if (!recoveryAccept) revert RecoverySignatureInvalid(VerifyStatus.RootMismatch);
    }

    function setRecoveryAccept(bool a) external {
        recoveryAccept = a;
    }
}

/// P4, one call deep: a user holds a balance and a pending withdrawal; any
/// other caller makes one call to any vault entry point with arbitrary
/// arguments and any signer set / verifier verdicts. The user's balance and
/// withdrawal record never change (a claim only marks it claimed and pays the
/// user). Run:
///   halmos --root contracts/evm --match-contract "^BedrockVaultSymbolic$" --solver z3 --solver-timeout-assertion 120s
contract BedrockVaultSymbolic is Test {
    address internal constant USER = address(0xA11CE);
    address internal constant SINK = address(0x51C);
    bytes internal constant PK = hex"aa01";
    bytes internal constant RK = hex"bb01";

    OracleVerifier internal verifier;
    VaultHarness internal vault;

    function setUp() public {
        verifier = new OracleVerifier();
        vault = new VaultHarness(address(verifier), PK, RK, ExposureBudget.Policy(100 ether, 1000 ether, 1 days));
    }

    struct In {
        uint128 deposit;
        uint128 withdrawn;
        uint128 treasury;
        address caller;
        uint8 which;
        uint256 amount;
        uint256 id;
        bool toUser;
        bool byPrimary;
        bool primaryAccept;
        bool byRecovery;
        bool recoveryAccept;
        uint64 t;
    }

    function _data(In memory x) internal returns (bytes memory) {
        verifier.setAccept(x.primaryAccept);
        vault.setRecoveryAccept(x.recoveryAccept);
        IBedrock.Authorization memory a;
        a.deadline = type(uint64).max;
        a.primaryKey = PK;
        a.recoveryKey = RK;
        a.primarySignature = x.byPrimary ? bytes(hex"01") : bytes("");
        a.recoverySignature = x.byRecovery ? bytes(hex"02") : bytes("");
        address to = x.toUser ? USER : SINK;
        uint8 w = x.which;
        if (w == 0) return abi.encodeCall(BedrockVault.claimWithdrawal, (x.id));
        if (w == 1) return abi.encodeCall(BedrockVault.payout, (to, x.amount, a));
        if (w == 2) return abi.encodeCall(BedrockVault.scheduleObligation, (to, x.amount, x.t, a));
        if (w == 3) return abi.encodeCall(BedrockVault.settleObligation, (x.id));
        if (w == 4) return abi.encodeCall(BedrockVault.releaseObligation, (x.id));
        if (w == 5) return abi.encodeCall(BedrockVault.delegate, (x.caller, x.amount, x.t, a));
        if (w == 6) return abi.encodeCall(BedrockVault.operatorPayout, (to, x.amount));
        if (w == 7) return abi.encodeCall(BedrockVault.requestWithdrawal, (x.amount));
        if (w == 8) return abi.encodeCall(IBedrock.declareIncident, (address(0), bytes32(0), bytes32(0), a));
        if (w == 9) return abi.encodeCall(IBedrock.checkpoint, (a));
        return abi.encodeCall(IBedrock.rotateRecoveryKey, (hex"bb02", a));
    }

    function check_userEntitlementUntouchable(In memory x) public {
        vm.assume(x.caller != USER && x.caller != address(vault) && x.caller != address(this));
        vm.assume(x.deposit != 0 && x.withdrawn != 0 && x.withdrawn <= x.deposit);
        vm.deal(USER, x.deposit);
        vm.prank(USER);
        vault.deposit{value: x.deposit}();
        vm.prank(USER);
        vault.requestWithdrawal(x.withdrawn);
        vm.deal(address(this), x.treasury);
        (bool funded,) = payable(address(vault)).call{value: x.treasury}("");
        assert(funded);
        vm.warp(x.t);

        uint256 balBefore = vault.balanceOf(USER);
        uint256 ethBefore = USER.balance;
        bytes memory data = _data(x);
        vm.prank(x.caller);
        (bool ok,) = address(vault).call(data);

        assert(vault.balanceOf(USER) == balBefore);
        (address owner, uint128 wAmount,, bool claimed) = vault.withdrawals(0);
        assert(owner == USER && wAmount == x.withdrawn);
        if (claimed) assert(ok && x.which == 0 && USER.balance == ethBefore + x.withdrawn);
        else if (!x.toUser) assert(USER.balance == ethBefore);
    }
}
