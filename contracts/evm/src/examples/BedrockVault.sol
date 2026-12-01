// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {BedrockCore} from "../core/BedrockCore.sol";
import {ExposureBudget} from "../core/ExposureBudget.sol";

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
