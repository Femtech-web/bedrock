# Threat model

Scope: Bedrock Core, Bedrock Verify, the reference Bedrock Vault, the LMS keystore and the operator tooling, deployed on QoreChain's diana testnet. The guarantees this model refers to are in [guarantees.md](guarantees.md).

## Assets

| Asset | Owner | Who may move it |
|---|---|---|
| User balances and withdrawal requests | users | the user; claims are permissionless and pay the user |
| Binding obligations | beneficiaries | permissionless settlement, paid to the beneficiary |
| Treasury | the application | primary or recovery alone within budget; both together without limit |
| Authority configuration (keys, policy, mode) | the application | the rules in P6 and P7 |
| Recovery key and its leaf state | the operator | offline keystore |

## Adversaries and outcomes

| Id | Adversary | What they can do | Bound | Evidence |
|---|---|---|---|---|
| A1 | Holds one primary ML-DSA-87 key (theft, leaked backup, shared mnemonic) | Sign anything as the primary | Single-family budget until the recovery root declares an incident; pending grants void afterwards | S1 |
| A2 | Can forge any ML-DSA-87 signature, or the ML-DSA verifier accepts forgeries | Same as A1, for every ML-DSA key at once, including any guardian of the same family | Same as A1. The LMS root is untouched, so the incident still succeeds | S2, S5; baseline B loses everything here |
| A3 | The ML-DSA verifier rejects valid signatures (outage, a regression such as the empty-message behaviour Rivet reported in pqcVerify, or a removed precompile) | Freeze the primary | Recovery mode keeps the application operating; a fixed verifier can be installed later | S3 |
| A4 | Front-runner or hostile relayer | Reorder, delay, or replay transactions it sees | Authorizations are single use and bound to contract, chain, epoch, signer set and deadline; recovery nonces cannot be advanced by the primary; any account can relay | S4, S6, P2 |
| A5 | Steals the recovery key, or can forge LMS signatures (a SHA-256 break, or a defect in Bedrock's LMS verifier) | Recovery-root power: incidents and its own budget at once; full power after installing a primary and waiting out `DUAL_ACTIVATION_DELAY` | Users can always exit with what they own; every step is public on chain | Out of scope for prevention; see guarantees, non-guarantees |
| A6 | Corrupts or rolls back the signer's disk, runs two signer instances, or crashes it mid-signature | Induce leaf reuse | Lock, write-ahead reservation, journal, outstanding window, restore floor; on-chain leaf monotonicity rejects a reused leaf whose first signature landed | `signer/internal/keystore` tests, `test_recoveryLeafCannotBeReused` |
| A7 | Breaks consensus signatures (ed25519) or x/pqc admission | Rewrite or censor the chain | None. Out of scope | — |

## Bypass checklist

The review asked whether an authority could move value around the budget. Each route was checked.

| Route | Status in the reference vault |
|---|---|
| Approvals and allowances | Delegations are charged to the budget in full at grant time and die with the epoch |
| Delegated or arbitrary calls | No `call`/`delegatecall` path exists; value leaves only through `payout`, `settleObligation`, `operatorPayout` and user claims |
| Upgrades | The vault is not upgradeable |
| Ownership changes | There is no owner. Authority is the two roots, governed by P6 and P7 |
| Indirect transfers via obligations | Charged when scheduled; only binding after `OBLIGATION_DELAY`, or immediately if both roots signed |
| Cancelling withdrawals or obligations | No authority function touches withdrawal requests; binding obligations cannot be cancelled |
| Disabling recovery | The recovery key hash, the recovery nonce and the leaf counter are writable only by recovery-signed actions; the LMS verifier is compiled in |
| Starving recovery | Tightening is undone by every incident; the recovery budget is separate; the primary's nonce does not appear in recovery digests |
| Reentrancy | All transfers come after state updates; a reentering call still needs a fresh authorization |

An integrator who adds a new value path must route it through `_authorize` and `_charge`, or the bound no longer holds. Bedrock cannot enforce that for code it does not see.

## Network-level admission

On diana, an EVM transaction is admitted only if its sender holds a registered ML-DSA-87 key and has an open EVM window. That window is opened by a hybrid (secp256k1 + ML-DSA-87) native-lane message. The QoreChain SDK documents this; the drill's tooling follows it.

Consequences:

- **Application-level independence holds.** The recovery authorization is an LMS signature over a digest, and the relayer holds no authority. The drill uses a relayer account with no role in the vault.
- **Network-level independence does not hold.** Every relayer still needs ML-DSA-87 for admission. If ML-DSA-87 failed as a family, the chain's own admission control would be affected too, and that is outside Bedrock's reach.
- The [native-diversity proposal](native-diversity-proposal.md) suggests protocol changes that would let QoreChain close this gap.

## Residual risks

- New code, not production-audited.
- Gas figures from local runs can differ on diana; the live measurements are in `docs/results/g1-g2-live.json`.
- The software keystore does not satisfy NIST SP 800-208's hardware requirement ([signer-state.md](signer-state.md)).
- The H10 recovery key has 1,016 ordinary leaves, with 8 reserved for rotation. Rotation should happen long before exhaustion.
