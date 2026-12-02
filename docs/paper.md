# Bedrock: Application-Level Cryptographic Continuity Under Correlated Signature-Family Failure

*Femtech-web · December 2026 · working paper accompanying the Bedrock repository*

## Abstract

Post-quantum blockchains replace one signature family with another, but usually keep a single family in charge. On QoreChain, every account key, key rotation and on-chain verification uses ML-DSA-87. A failure that affects that family or its verifier would affect every contract at once. Such a failure could be cryptanalytic, an implementation defect, or a verifier regression.

We present Bedrock, a contract-level construction with two authority roots from mathematically independent families: ML-DSA-87 for daily use, and the hash-based LMS (RFC 8554) for recovery. Bedrock bounds what the daily family can do alone, lets only the recovery family declare an incident, voids authority that had not matured, and keeps operating without the failed verifier. We state the guarantee as an invariant with ten properties and test it in several ways:

- against RFC 8554's published vectors and an independent implementation;
- with property-based invariants and mutation checks;
- against three other designs, including OpenZeppelin's multi-signer;
- in a drill on QoreChain's testnet.

The comparison shows where Bedrock adds nothing. An independent guardian of the same family handles single-key compromise equally well. A multi-signer that requires both families on every operation loses nothing at all, at the price of a hash-based signature on every payout. Among the designs whose routine payouts need only ML-DSA, Bedrock is the only one that bounds the loss under family-wide forgery.

## 1. Introduction

Key compromise is a well-studied problem; guardians, multisig and time-locked recovery address it. Those mechanisms share an assumption: the second key is independent of the first. When both keys are ML-DSA keys checked by the same verifier, they are independent against theft, but not against a problem with ML-DSA or its verifier.

The concern is concrete. On QoreChain's diana testnet, the `pqcVerify` precompile rejected a valid ML-DSA-87 signature over an empty message at block 10,654,790 and accepted it at block 10,654,810. Another fest participant, Rivet, reported this, and we reproduced it with historical calls (`pnpm empty-message`, `docs/results/pqcverify-empty-message.json`). The episode was a verifier regression, not a cryptographic break, and it was resolved. Still, every contract relying on that verifier saw its behaviour change between two blocks. Bedrock asks what an application can do in advance so that such an event, or a rarer and worse one, is an incident with a procedure rather than a loss.

## 2. Model

**Families.** A signature family *F* is a scheme together with the verifier the application calls. ML-DSA-87 through `pqcVerify` is one family. LMS with SHA-256 through the EVM's SHA-256 precompile is another. The two share no hardness assumption.

**Failures.**

- A *key compromise* gives the adversary one key of *F*.
- A *forgery failure* lets the adversary produce signatures that *F*'s verifier accepts for any key.
- An *outage* makes *F*'s verifier reject valid signatures.

A *correlated* failure is a forgery failure or an outage. It affects every key of *F* at once.

**Adversary.** The adversary controls the primary family: one of its keys, or a forgery failure or outage of its verifier. They may also reorder and delay transactions, relay anything, and wait indefinitely, so the owner may be absent for a long time. The roots are deliberately asymmetric: the recovery family is the root of trust, used rarely and kept offline. An adversary who controls it is outside the model: one who steals its key, breaks SHA-256 or finds a defect in our LMS verifier. So are consensus (ed25519 on QoreChain) and network admission. All three are discussed in §8.

## 3. Design

**Two roots.** The primary root is an ERC-7913 signer: a verifier address plus a key, which is `pqcVerify` for ML-DSA-87. The recovery root is an LMS public key. Its verifier is linked into the contract, so no runtime configuration can replace it.

**Bounded single-family power.** Every value-committing action is charged to the budget of the root that authorized it: at most `periodLimit` per window and at most `cap` until both roots sign a checkpoint. Both roots together are unbounded. Only both together may loosen policy, reset caps, or rotate the recovery key while the primary is healthy. Either root may tighten the active policy, and an incident restores the dual-approved base policy.

**Incidents.** Only the recovery root may declare an incident. An incident increments an epoch and either installs a successor primary (key compromise) or enters Recovery mode (correlated failure). In Recovery mode, any authorization containing a primary signature is refused before verification. A successor primary counts toward dual authority only after an activation delay.

**Epoch invalidation.** Authority grants carry the epoch they were created in and a maturity time. A grant is binding if it matured before its epoch ended, or its epoch is current and it has matured. User-owned state (balances, withdrawal requests) has no authority path.

**Lockout resistance.** Authorizations bind the signer set, the action, the epoch, a per-root nonce and a deadline under an EIP-712 domain. Because nonces are per root, the primary cannot invalidate a recovery signature by advancing a shared nonce. Recovery leaf indices must strictly increase on chain.

## 4. The invariant

For every reachable state and an adversary controlling the primary family:

1. that family's value commitments between dual checkpoints total at most `cap`;
2. the recovery family can always declare an incident;
3. the incident voids every unmatured grant;
4. user entitlements and matured commitments survive;
5. the application operates under the surviving family;
6. the retired family can never act again.

[guarantees.md](guarantees.md) refines these into ten properties (P1–P10), each mapped to code and tests.

## 5. Implementation

**Verifier.** The LMS verifier parses exactly: lengths, types and leaf range are checked before any hashing, and each failing rule is returned as a named status. The hash chains run in assembly over the SHA-256 precompile. Each chain step hashes a 55-byte buffer in place, rewriting only the one-byte chain index between steps. For `LMS_SHA256_M32_H10` / `LMOTS_SHA256_N32_W4`, verification costs 157k–199k gas of execution (32 signatures; min 157,283, mean 175,858, max 199,143), measured in a fresh call frame. A full transaction on diana, including intrinsic and calldata gas, used 248,285 gas; an ML-DSA-87 check through `pqcVerify` used 230,352. W8 costs about seven times more; W2 is cheaper to execute but has 1.8 times larger signatures.

**Signer.** LMS is stateful. The keystore uses:

- an exclusive lock;
- write-ahead reservation with fsync;
- persisted signatures, so a repeated request returns identical bytes;
- a bound on unlanded signatures above the chain's high-water mark;
- a restore procedure for lost state;
- a reclaim procedure for leaves burned by crashes, applied only to leaves that were never persisted and therefore never revealed.

It does not meet NIST SP 800-208's hardware requirement and cannot detect a full rollback of its directory.

## 6. Evaluation

**Conformance.**

- RFC 8554 Test Cases 1 and 2 verify, both per level and as full HSS signatures.
- On 371 differential cases (21 valid, 350 mutated), Bedrock's verdicts equal those of Trail of Bits' lms-go.
- The test-only Solidity signer reproduces Test Case 2's published key from its published seed.

**Properties.** Six fuzzed properties hold over 512 runs each:

- every byte of the key, digest and signature is bound;
- malformed input yields a status, never a revert.

Code review during this work found an unchecked 32-bit addition in HSS parsing that reverted on malformed input; it is fixed, and a regression test fails on the old code.

**Invariants.** Eight invariants each held over 1,920 random calls (48 sequences of 40 calls, fail-on-revert). The calls mix deposits, withdrawals, payouts by every signer set, obligations, delegations, tightening, checkpoints, incidents and time jumps.

**Planted defects.** `make mutants` applies three defects one at a time and runs the whole suite (`docs/results/mutants.json`). Each was caught:

- the recovery root not being charged: fails the invariant campaign and a unit test;
- a withdrawal paid to the caller: fails the invariant campaign and three scenarios;
- void grants staying binding: caught by three scenario tests, but **not** by the invariants, which do not yet model epoch voiding.

**Baselines.** The same attacks were run against four designs, each holding a 20-unit treasury. D is OpenZeppelin 5.6.1's `MultiSignerERC7913`, unmodified, holding the same mock ML-DSA verifier and Bedrock's LMS verifier, with a daily limit that, like an OpenZeppelin account module, the account changes by calling itself:

| | LMS signatures per routine payout | Key compromise | Forgery failure | Outage |
|---|---|---|---|---|
| A: one ML-DSA key | 0 | 20 lost, control lost | 20 lost, control lost | frozen |
| B: ML-DSA + ML-DSA guardian | 0 | 2 lost, recovered | 20 lost, control lost | frozen |
| C: Bedrock | 0 | 2 lost, recovered | 2 lost, recovered | operating |
| D1: multi-signer, 1-of-2 | 0 | 20 lost, control lost | 20 lost, control lost | operating |
| D2: multi-signer, 2-of-2 | 1 | 0 lost, recovered | 0 lost, recovered | frozen |
| D3: multi-signer, 2-of-3 (two LMS keys) | 1 | 0 lost, recovered | 0 lost, recovered | operating |

B equals C under key compromise. D2 and D3 beat C under key compromise and forgery: they lose nothing. They pay for it on every operation, because an ML-DSA signature alone moves nothing. Each payout spends a leaf of a stateful key (an H10 key has 1,024), so the hash-based key must be online and managed for daily use rather than kept offline. D1 pays with ML-DSA alone, as C does, and loses everything, because one threshold governs every operation: an ML-DSA signature can remove the LMS signer and lift the limit. Bedrock's contribution is the third point: routine payouts need one family, and a failure of that family still costs at most the budget.

**Live drill.** The drill ran on diana on 2026-12-01 and passed 13 of 13 checks over 12 transactions. It ran twice, before and after the fix from the first QCAI review, with the same outcome; the figures below are from the second run. Every hash and gas figure is in `docs/results/g3-live-drill.json`:

1. An attacker role holding a copy of the owner's ML-DSA key queues a malicious obligation and a delegation.
2. An unrelated relayer submits an LMS-signed incident.
3. The attacker's grants are void.
4. A pre-incident withdrawal and a pre-incident obligation pay out.
5. The surviving root pays without `pqcVerify`.
6. The retired root cannot reverse the incident.

The LMS-signed incident used 302,729 gas and the LMS-signed payout 314,246; the ML-DSA-87 payout before the incident used 341,595. LMS verification cost varies with the signature, so the two LMS transactions differ by more than their calldata.

**Public challenge.** We published every ML-DSA-87 secret key of three vaults on diana, each funded with 0.3 QOR, and attacked them with those keys (`docs/results/challenge-live.json`). A and B lost everything; B's guardian signed as readily as its primary. C refused the full take, paid out its 0.05 QOR budget, and its LMS root then retired the published key. C keeps 0.25 QOR, and the published key has been refused since.

## 7. Related work

- **Smart-account recovery.** Guardians, social recovery and time-locked key rotation address key loss and theft. OpenZeppelin's `MultiSignerERC7913` accounts can already hold signers of different schemes. In OpenZeppelin 5.6.1, however, one threshold governs every operation, and installing or removing modules is open to any validly signed operation. A stolen daily key with enough weight to act alone can therefore remove the other signer or a spending-limit module; baseline D (§6) measures this. Bedrock differs in its rules, not its families: single-root power is capped in total, loosening needs both roots, and an incident voids pending grants inside the application.
- **Hash-based authority on blockchains.** Quip Network uses WOTS+ hash-based signatures for asset custody on EVM chains. Within this fest, Cutaway describes an SLH-DSA reserve beside an ML-DSA key, with a daily limit and a canary registry. We have not reviewed its code.
- **Hybrid signatures.** Requiring two families on every operation protects against one family failing, but doubles the cost of every action and fails closed on an outage. Bedrock uses one family day to day and keeps the second for bounded action and recovery.
- **ERC-7913** gives a standard way to verify keys that have no address. Bedrock uses it for the primary root and exposes its LMS verifier through it.
- **Stateful hash-based signatures** (RFC 8554, NIST SP 800-208) are approved for uses where signing is rare and state can be managed, such as firmware signing. A recovery root fits that profile.

## 8. Limitations

- **Consensus.** QoreChain validators sign blocks with ed25519. Bedrock cannot protect against a break there.
- **Network admission.** On QoreChain, admitting an EVM transaction requires an ML-DSA-87 key and a hybrid-signed window. Bedrock's recovery is therefore independent at the application level only. We propose protocol changes that would close the gap ([native-diversity-proposal.md](native-diversity-proposal.md)).
- **Compromise of the recovery family.** The recovery root is the root of trust. Theft of its key, a break of SHA-256, or a defect in our LMS verifier gives bounded power immediately, and full power after the successor's activation delay. The verifier's conformance evidence (§6) is what stands between a defect and this case.
- **Integration discipline.** Applications must route every value path through the authorization and charging hooks. Bedrock cannot check code it does not see.
- **Audit and verification status.** Bedrock is unaudited new code. Property-based testing is not formal verification.

## 9. Conclusion

A second key of the same family is redundancy; a second family is diversity. Bedrock makes that diversity cheap enough to use in an ordinary contract, about 176k gas of execution per recovery signature. It makes it safe to hold, because the daily family's power is bounded and recovery cannot be locked out. And it makes it testable, through vectors, invariants, baselines and a live drill.
