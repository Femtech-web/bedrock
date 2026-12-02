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

The cryptographic context points the same way, without any standard being broken. In 2026 Anthropic published a quantum algorithm for some module-lattice problems over power-of-two cyclotomic rings, with a Lean 4 formalization whose README states that "the algorithms are not practical for the parameter sets of ML-KEM and ML-DSA" [10]. The Cryptography Incident Review Group's initial assessment (30 November 2026, 21 signatories in a personal capacity) calls the cost against NIST parameters "galactic". It considers it "reasonable to expect that the attack will be improved", and recommends combining schemes "based on different mathematical foundations" and building agile systems [9]. Bedrock is one way to follow that recommendation at the application layer today. It also covers the far likelier events: a leaked key, an implementation flaw, or a verifier fault.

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
- On 371 differential cases (21 valid, 350 mutated), Bedrock's verdicts equal those of Trail of Bits' lms-go. The valid cases cover H5, H10 and H15 with W1–W8. A separate H20/W1 set, with one valid signature at the last of 2^20 leaves and 17 mutations, agrees too (`fixtures/lmsgo/tall.json`). A review set (`contracts/evm/test/review/`) adds 9,245 lms-go verdicts over all 20 supported parameter pairs, including valid signatures at the last leaf of H20 and H25. Its trees pair lms-go's one-time signatures with random authentication paths and the root they imply, because generating a full H25 key takes hours; lms-go accepts every one.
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

**Cumulative cap, live.** Two vaults, identical except the cap, shared one ML-DSA-87 key with a 0.02 QOR limit per 180-second period (`docs/results/g4-exposure-live.json`). A test account holding a copy of the key took the most each vault allowed, once per period, for five periods, and nobody responded. The vault with a period limit only lost 0.02 QOR every period, 0.10 in all, and would keep paying until empty. The vault with a 0.05 QOR cap lost 0.02, 0.02 and the remaining 0.01, and then refused every payout. The same key found no other way past the cap: an obligation and a delegation are charged to the same budget and were refused, a checkpoint and a raised policy need both roots, and a "tightening" that raised the cap was refused. The periods are short so that the run fits in fifteen minutes; the contract applies the same rules to a day.

Then the capped vault's owner responded (`docs/results/g4-exposure-response.json`). One LMS signature, submitted by the relayer, installed a new ML-DSA-87 key. The copied key was refused from then on, including when it signed an incident to reinstate itself. The new key started with the cap the copied key had spent, so a payout by the new key alone was refused. Its budget returned only when both roots signed a checkpoint, which the contract accepts once the activation delay has passed; the new key then paid 0.02 QOR alone. On the uncapped vault, which nobody repaired, a user deposited 0.1 QOR. The copied key asked for the treasury plus part of that deposit and was refused with `InsufficientTreasury`: the treasury the vault reports excludes deposits, and that check runs before the budget's, which would also have refused the amount. The user then withdrew the whole deposit. The tool process stopped once during the response, while waiting out the activation delay. The events recorded before the stop are kept, and `--resume` ran the last two steps after checking the chain; the file says so.

### Kinds of evidence

| Kind | What it covers here |
|---|---|
| Existing standards, used as specified | LMS/HSS (RFC 8554 [1]), ML-DSA-87 (FIPS 204 [3]) through QoreChain's precompile, ERC-7913 key verification [5], EIP-712 digests |
| Existing work we compare against | OpenZeppelin 5.6.1 `MultiSignerERC7913` (baseline D, unmodified) [6], guardians, hybrid signatures (§7) |
| Bedrock's contribution | The authority rules: a cumulative single-family cap, incident declaration reserved to the recovery family, epoch voiding of immature grants, operation without the failed verifier. Also the Solidity LMS verifier and the operator and SDK tooling |
| Checked against independent references | RFC 8554 Test Cases 1 and 2; 371 / 371 verdicts agree with Trail of Bits' lms-go [7], and 9,245 more in the review set, H5 to H25. H20 and H25 are checked at their last leaf, with lms-go one-time signatures on random authentication paths; no full H25 key was generated |
| Tested, not proven | The invariant and properties P1–P10: Foundry invariant campaigns, scenarios, mutation checks, the baselines. Passing runs are evidence, not proof |
| Reviewed, not audited | Two QCAI stages (automated); an AI-assisted review of the signer (9 findings, docs/signer-state.md); an AI-assisted review of the verifier and contracts with bounded symbolic checks (docs/AUDIT.md); the multi-charge budget checks have no verdict. No professional audit |
| Local simulation | Every Foundry result, the SDK's anvil cycle, and the baseline matrix |
| Live testnet experiments | The diana deployment, the 12-transaction drill and the public challenge, each with transaction hashes that `make verify-live` re-reads |
| Assumptions | SHA-256 is secure; the LMS key is held under the operating model in docs/signer-state.md; QoreChain consensus and admission are sound (§8) |

## 7. Related work

- **Smart-account recovery.** Guardians, social recovery and time-locked key rotation address key loss and theft. OpenZeppelin's `MultiSignerERC7913` accounts can already hold signers of different schemes. In OpenZeppelin 5.6.1, however, one threshold governs every operation, and installing or removing modules is open to any validly signed operation. A stolen daily key with enough weight to act alone can therefore remove the other signer or a spending-limit module; baseline D (§6) measures this. Bedrock differs in its rules, not its families: single-root power is capped in total, loosening needs both roots, and an incident voids pending grants inside the application.
- **Hash-based authority on blockchains.** Quip Network uses WOTS+ hash-based signatures for asset custody on EVM chains. Within this fest, Cutaway describes an SLH-DSA reserve beside an ML-DSA key, with a daily limit and a canary registry. We have not reviewed its code.
- **Hybrid signatures.** Requiring two families on every operation protects against one family failing, but doubles the cost of every action and fails closed on an outage. Bedrock uses one family day to day and keeps the second for bounded action and recovery.
- **ERC-7913** gives a standard way to verify keys that have no address. Bedrock uses it for the primary root and exposes its LMS verifier through it.
- **Stateful hash-based signatures** (RFC 8554, NIST SP 800-208) are approved for uses where signing is rare and state can be managed, such as firmware signing. A recovery root fits that profile.

### Reproducing Bedrock with existing tools

Existing frameworks are customisable, and each part of Bedrock can be built on them. Where they already suffice, we say so: a same-family guardian (baseline B) contains a single stolen key as well as Bedrock does, and a 2-of-2 or 2-of-3 multi-signer across families (D2, D3) loses nothing if an LMS signature on every payout is acceptable. To get Bedrock's full set of guarantees with OpenZeppelin 5.6.1's `MultiSignerERC7913` account, an integrator would add:

1. **Per-operation thresholds.** Signer and module changes need both families, while payouts need one. OpenZeppelin applies one threshold to everything, so this means custom validation keyed on the call.
2. **A cumulative single-family cap.** A per-period spending limit lets a stolen key spend its limit every period. Bedrock also caps the total, and only both roots can reset that cap (`checkpoint`). The limit's configuration must itself need the other family.
3. **An incident operation.** A recovery-only action must, in one step, retire the primary signer and void every grant it left pending: delayed transactions, allowances, sessions. That needs an epoch stamp on every grant, across every module.
4. **Operation without the failed verifier.** After an incident, the account must stop calling the primary's verifier altogether, so that a reverting or rejecting `pqcVerify` cannot freeze it.
5. **User entitlements outside every authority path.** This is application design, not an account feature; Bedrock's vault keeps balances and withdrawal requests unreachable by either root.

Bedrock packages these five as one inheritable contract with tests, an SDK and a live drill. That packaging, rather than a new primitive, is the contribution.

## 8. Limitations

- **Consensus.** QoreChain validators sign blocks with ed25519. Bedrock cannot protect against a break there.
- **Network admission.** On QoreChain, admitting an EVM transaction requires an ML-DSA-87 key and a hybrid-signed window. Bedrock's recovery is therefore independent at the application level only. We propose protocol changes that would close the gap ([native-diversity-proposal.md](native-diversity-proposal.md)).
- **Compromise of the recovery family.** The recovery root is the root of trust. Theft of its key, a break of SHA-256, or a defect in our LMS verifier gives bounded power immediately, and full power after the successor's activation delay. The owner cannot race it: the incident and a recovery-key rotation fit in one transaction. The verifier's conformance evidence (§6) is what stands between a defect and this case.
- **Integration discipline.** Applications must route every value path through the authorization and charging hooks. Bedrock cannot check code it does not see.
- **Audit and verification status.** Bedrock is unaudited new code. Property-based testing is not formal verification. A professional cryptographic and smart-contract audit is needed before production use.
- **Signer state.** The software keystore cannot detect a full rollback of its directory, and it does not meet SP 800-208's hardware requirement [2]. Production use needs a hardware module that implements SP 800-208 state management.

## 9. Conclusion

A second key of the same family is redundancy; a second family is diversity. Bedrock makes that diversity cheap enough to use in an ordinary contract, about 176k gas of execution per recovery signature. It makes it safe to hold, because the daily family's power is bounded and recovery cannot be locked out. And it makes it testable, through vectors, invariants, baselines and a live drill.

## References

1. D. McGrew, M. Curcio, S. Fluhrer. *Leighton-Micali Hash-Based Signatures.* RFC 8554, IRTF CFRG, 2019. https://www.rfc-editor.org/rfc/rfc8554
2. NIST. *Recommendation for Stateful Hash-Based Signature Schemes.* SP 800-208, 2020. https://csrc.nist.gov/pubs/sp/800/208/final
3. NIST. *Module-Lattice-Based Digital Signature Standard.* FIPS 204, 2024. https://csrc.nist.gov/pubs/fips/204/final
4. NIST. *Stateless Hash-Based Digital Signature Standard.* FIPS 205, 2024. https://csrc.nist.gov/pubs/fips/205/final
5. ERC-7913: *Signature Verifiers.* https://eips.ethereum.org/EIPS/eip-7913
6. OpenZeppelin Contracts 5.6.1. https://www.npmjs.com/package/@openzeppelin/contracts/v/5.6.1
7. Trail of Bits. *lms-go.* https://github.com/trailofbits/lms-go
8. QoreChain documentation: x/pqc, EVM windows, `pqcVerify`. https://docs.qorechain.io
9. Cryptography Incident Review Group. *Initial Assessment of Anthropic's Findings on Lattice Cryptography*, 30 November 2026. https://cirg.org/statements/1/
10. Anthropic. Lean 4 formalization of the lattice results. https://github.com/anthropics/formal-math/tree/main/lattices
