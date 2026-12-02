# The Bedrock Continuity Invariant

Bedrock lets an application keep operating, and keep what it owes, when the signature family behind its authority fails. This document defines that claim precisely, says where the code enforces each part, and names the evidence. It covers only what the code enforces; anything not enforced is listed as a non-guarantee at the end.

## Setting

A Bedrock application has two authority roots:

| Root | Family | Verified by | Stored as |
|---|---|---|---|
| Primary | ML-DSA-87 (FIPS 204), or any ERC-7913 signer | `MLDSAVerifier`, which calls QoreChain's `pqcVerify` precompile (0x0a01) | verifier address + key hash |
| Recovery | LMS, RFC 8554 (`LMS_SHA256_M32_H10` / `LMOTS_SHA256_N32_W4`) | `LMS` library compiled into the contract, using only the SHA-256 precompile (0x02) | key hash, next leaf |

The two families share no mathematical assumption. ML-DSA rests on module-lattice problems and on SHAKE (SHA-3); LMS rests only on properties of SHA-256 (SHA-2). A correlated failure means every key of one family, or that family's verifier, becomes untrustworthy at once. Examples are a cryptanalytic result, an implementation defect, or a verifier that accepts or rejects the wrong inputs. Under such a failure the other family's root is unaffected.

The application has two modes:

- **Normal**: both roots are available.
- **Recovery**: the primary has been retired, and its verifier is never called.

It also has an **epoch** counter, incremented by every incident.

An authorization is a set of signatures over one EIP-712 digest:

```
Authorization(uint8 signers, bytes32 action, uint64 epoch,
              uint64 primaryNonce, uint64 recoveryNonce, uint64 deadline)
```

The domain is (`"Bedrock"`, `"1"`, chain id, contract address). `signers` is the set of roots that signed: 1 primary, 2 recovery, 3 both.

## The invariant

> For every reachable state, and for any adversary who controls the primary family (one of its keys, or forgeries or refusals by its verifier) but not the recovery root:
>
> 1. That adversary's total value commitment between two dual-signed checkpoints is at most the policy cap.
> 2. The recovery root can always retire the adversary's family.
> 3. Retirement voids every authority grant that had not yet become binding.
> 4. Retirement leaves every user entitlement and every binding commitment intact.
> 5. After retirement, the application keeps operating under the surviving family.
> 6. The retired family can never act again.

The roots are deliberately asymmetric. The recovery root is the root of trust: it signs rarely, its key stays offline, and its family rests only on SHA-256. An adversary who controls it is outside the invariant. That covers theft of its key, a break of SHA-256, or a defect in Bedrock's LMS verifier; see the non-guarantees.

The properties below make each clause concrete.

| # | Property | Enforced in | Evidence |
|---|---|---|---|
| P1 | **Bounded single-family exposure.** Value committed by a single root (payouts, obligations, delegations) is charged to that root's own budget: at most `periodLimit` per window and at most `cap` between dual checkpoints. Windows restart at the first charge after the previous window ends, so any interval of `periodLength` sees at most 2 × `periodLimit`; `cap` is the hard bound. Only both roots together can reset the caps. | `ExposureBudget.charge`, `BedrockCore._charge`, `checkpoint` | `invariant_singleFamilyExposureBounded`; `test_primaryAloneCannotExceedCapAcrossPeriods`; `test_longOwnerAbsenceIsBoundedByCap` (a year of absence yields exactly the cap); live on diana, five periods with nobody responding: the cap held where a period limit alone kept paying (`docs/results/g4-exposure-live.json`) |
| P2 | **Recovery liveness.** From any reachable state, a valid recovery-root signature can declare an incident. No action by the primary alone can stale, block or out-spend it: nonces are separate per root, tightening is undone by the incident, and the recovery budget is separate. | `_authorize` (per-root nonces), `declareIncident` (restores base policy) | `invariant_recoveryRootCanAlwaysDeclare`; `test_primaryActivityNeverStalesRecoverySignature`; `test_primaryCannotStarveRecoveryByTightening`; `test_recoveryAloneHasItsOwnBudget` |
| P3 | **Pending authority is voided.** A commitment stamped with epoch *e* and maturing at `readyAt` is binding iff it matured before epoch *e* ended, or *e* is current and it has matured. Delegations are valid only in their own epoch. An incident ends the epoch. | `_isEstablished`, `BedrockVault.isVoid`, `operatorPayout` | S1, S2; `invariant_reservesMatchObligations`; mutation "void obligations stay binding" is caught |
| P4 | **Legitimate state is preserved.** User balances and withdrawal requests have no authority path at all. Claims are permissionless and pay the owner. Binding obligations survive incidents. | `BedrockVault` user functions take no authorization | `invariant_userEntitlementsExact`; `invariant_solvent`; S1–S3 `_assertLegitimateStateIntact`; live: a copied key refused a user's deposit (`InsufficientTreasury`) and the user withdrew it (`docs/results/g4-exposure-response.json`) |
| P5 | **Operation continues without the failed verifier.** In Recovery mode, any authorization carrying a primary signature is refused before verification. The recovery root alone can pay, schedule and restore within its budget. | `_authorize` (`PrimaryUnavailable`) | `test_S2_recoveryModeMakesNoCallToPrimaryVerifier` (zero calls to the verifier); S2, S3 |
| P6 | **No reverse authority.** A retired primary cannot sign anything that verifies: the epoch inside the digest changed, the key hash was replaced or cleared, and in Recovery mode primary signatures are refused outright. Only the recovery root declares incidents. | `declareIncident`, `_digest` | `test_S8_retiredAuthorityCannotReverse`; `test_primaryCannotDeclareIncident`; live: a replaced key refused, also when reinstating itself (`docs/results/g4-exposure-response.json`) |
| P7 | **Root integrity.** The recovery key changes only with both roots (Normal) or the recovery root (Recovery). Loosening policy and resetting caps need both roots. A newly installed primary counts toward "both" only after `DUAL_ACTIVATION_DELAY`. | `rotateRecoveryKey`, `setPolicy`, `checkpoint`, `primaryDualAfter` | `invariant_recoveryRootFixed`; S5; `test_successorCountsTowardDualOnlyAfterDelay`; live: a successor's budget restored by a both-roots checkpoint after the delay (`docs/results/g4-exposure-response.json`) |
| P8 | **Replay and binding.** Each authorization is single use, bound to the action, contract, chain, epoch, signer set and deadline. Recovery leaves strictly increase on chain. | `_digest`, `_checkRecovery` | `test_authorizationIsSingleUse`; `test_signatureBoundTo*`; `test_recoveryLeafCannotBeReused`; S4 |
| P9 | **Monotone counters, consistent mode.** The epoch and the recovery leaf never decrease. Recovery mode holds exactly when no primary verifier is set. | `declareIncident`, `_checkRecovery` | `invariant_monotoneCounters`, `invariant_modeConsistent` |
| P10 | **Verifier correctness.** The LMS verifier accepts exactly what RFC 8554 accepts on the supported parameter sets, and never reverts on malformed input. | `LMS`, `HSS` | RFC 8554 Test Cases 1 and 2; 371/371 verdicts agree with lms-go; six fuzzed properties. Valid signatures tested at every height, H5 to H25, at the last leaf. H5 to H20 also with full lms-go keys; H25 only with lms-go one-time signatures on random authentication paths (`test/review/CryptoReview.t.sol`) |

## How strong the evidence is

- **Property-based testing, not formal verification.** The invariants run as Foundry invariant tests: 48 random sequences of 40 calls each with `fail-on-revert`. The handler covers deposits, withdrawals, payouts by every signer set, over-budget attempts, obligations, settlement, release, delegations, tightening, checkpoints, incidents of both kinds, and time jumps. A passing run is evidence, not proof.
- **Mutation checks.** `make mutants` applies three deliberate defects one at a time, and the suite catches each ([results](results/mutants.json)):
  - the recovery root not charged;
  - a withdrawal paid to the caller;
  - voided obligations staying binding. Only the scenario tests catch this one; the invariants do not model epoch voiding.
- **Independent oracles.** The verifier is checked against data Bedrock did not produce: the RFC's own test vectors, and the verdicts of Trail of Bits' lms-go. The test-only LMS signer is itself checked by reproducing RFC Test Case 2's published key from its published seed.
- **Not audited.** Bedrock is new code. The two-stage QCAI review and a separate AI-assisted review of the verifier and contracts are recorded in [AUDIT.md](AUDIT.md). Nothing here should be read as a production audit.

## Non-guarantees

- **Consensus.** QoreChain validators sign blocks with ed25519. A break of that layer is outside any application's reach, and Bedrock does not claim to survive it.
- **Network admission.** On diana, every EVM transaction needs a sender with a registered ML-DSA-87 key and an EVM window opened with a hybrid signature. Bedrock's recovery is independent at the application level: any account can relay it, and the relayer holds no authority. It is not independent of x/pqc at the network level. See [threat-model.md](threat-model.md#network-level-admission).
- **Recovery-root compromise.** The recovery root is the root of trust. If its private key is stolen, or LMS signatures can be forged (a SHA-256 break, or a defect in Bedrock's LMS verifier), the adversary has the recovery root's bounded power at once. After `DUAL_ACTIVATION_DELAY` they can install a primary of their own and gain full power. The delay is not a response window: retiring the primary and rotating the recovery key fit in one transaction, after which the owner's copy of the key matches nothing (`test_stolenRecoveryKey_lockoutTakesOneTransaction`). Recommended safeguards, and the k-of-n recovery root planned for the next version, are in [AUDIT.md](AUDIT.md#reassessment-of-the-findings). Users can always withdraw what they own. Keep the recovery key offline; see [signer-state.md](signer-state.md).
- **Single-key compromise is not unique to Bedrock.** An independent ML-DSA guardian contains one stolen key just as well (baseline B). Bedrock's advantage is specific to a failure of the whole family or its verifier.
- **Bedrock is not the lowest-loss design.** A multi-signer that needs both families on every operation loses nothing to a stolen or forged ML-DSA key (baselines D2 and D3). It needs an LMS signature on every payout instead. Bedrock bounds the loss while routine payouts need ML-DSA alone.
- **Software signer state.** The keystore prevents leaf reuse across crashes, concurrent use and lost state. It cannot detect a full rollback of its directory. NIST SP 800-208 requires hardware for this reason, and the software signer does not meet that requirement.
