# Recovery signer: state, hardware, and the SLH-DSA alternative

LMS is a stateful scheme. Every leaf is a one-time key; signing two different messages with the same leaf can let an observer forge signatures for that leaf. Running an LMS root safely is therefore mostly about state. This document describes what Bedrock's software keystore does, what it cannot do, and why LMS was chosen over the stateless SLH-DSA anyway.

## What NIST SP 800-208 requires

SP 800-208 approves LMS and XMSS, including `LMS_SHA256_M32_H10` with `LMOTS_SHA256_N32_W4`, the parameter set Bedrock uses. It requires stateful key generation and signing to take place in hardware cryptographic modules validated at FIPS 140 Security Level 3 or higher. Those modules must not allow the private keying material to be exported, even encrypted, so that the state cannot be cloned or rolled back.

**Bedrock's keystore is software and does not meet this requirement.** Nothing in this repository should be read as a claim of SP 800-208 conformance. The keystore is the testnet operator's tool. A production deployment should hold the recovery key in a module that implements SP 800-208 state management, and feed Bedrock its signatures.

## What the software keystore guarantees

`signer/internal/keystore`, driven by `bedrock-lms`:

| Failure | Defence | Test |
|---|---|---|
| Two signer processes at once | Exclusive `flock` on the key directory; a second instance is refused | `TestSecondInstanceIsRefused`, `TestConcurrentOpenersNeverShareALeaf` (8 workers) |
| Concurrent signing inside one process | A mutex serialises `Sign`, `Restore` and `Reclaim` on one handle | `TestReview_SharedKeystoreConcurrentSignReusesLeaf` (F1) |
| Crash between choosing a leaf and finishing | Write-ahead reservation: `next` is advanced and fsynced, file and directory, before signing; a crash burns the leaf | `TestCrashAfterReserveBurnsLeaf`, `TestCrashAfterSignNeverReleasesAndNeverReuses` |
| Crash after the signature exists | Signatures are persisted before release; asking for the same digest again returns the identical bytes and uses no new leaf | `TestCrashAfterPersistReturnsCachedSignature`, `TestSameDigestReturnsSameSignatureWithoutNewLeaf` |
| Signatures piling up unlanded | At most `outstanding` leaves above the chain's high-water mark (`BedrockCore.recoveryNextLeaf`) | `TestOutstandingWindowAndReclaim` |
| Crashes filling that window | `reclaim` rewinds only past leaves that were never persisted. Unpersisted leaves were never released, so signing one again reveals nothing | `TestOutstandingWindowAndReclaim` |
| State lost (seed-only backup) | Signing refuses until `restore`, which resumes at max(chain high-water, highest journalled leaf + 1) + `outstanding` and records that point as a floor | `TestLostStateRequiresRestorePastWindow`, `TestReview_RestoreIgnoresSurvivingJournal` (F4) |
| `state.json` alone rolled back, or the journal alone lost | State and journal are cross-checked: signing starts above both, and `state.json` records the highest persisted leaf (`released`), so neither file alone can rewind | `TestReview_StaleStateFileWithIntactJournalReusesLeaf` (F2), `TestReview_ReclaimAfterJournalLossReusesReleasedLeaf` (F3) |
| State or journal from another key | Both carry the key's identifier `I`; a mismatch is refused | `TestReview_StateNotBoundToKeyIdentity` (F5) |
| Stray or torn files in the journal | Only record-named files are read; a complete record left as `.tmp` by a crash still counts as used | `TestReview_TornJournalEntryBreaksIdempotentRetryAndReclaim` (F8), `TestReview_CrashMatrixWithRestartNeverReissuesALeaf` |
| A mistyped high-water mark | `restore` refuses a mark beyond the tree instead of wrapping | `TestReview_RestoreHighWaterOverflowWraps` (F7) |
| Two key generations into one directory | `keygen` takes the directory lock; the second is refused | `TestReview_CreateIsNotExclusive` (F9) |
| Chain ahead of local state | Signing skips forward to the chain's mark; the contract accepts forward skips | `TestChainAheadSkipsForward`, `test_recoveryMaySkipLeavesForward` |
| Leaf exhaustion | The last `reserved-tail` leaves (8) sign only recovery-key rotations | `TestReservedTailOnlyForRotation` |
| One key used for a second contract | The outstanding window is measured against one contract's `recoveryNextLeaf`, so leaves that landed on another contract count as unlanded and signing stops. The deploy tools refuse a key that has signed before: one recovery key per deployment | observed on diana, `docs/results/run-2a-aborted/` |
| Weak or shared entropy | `I` and the seed come from the OS CSPRNG, independent of every account mnemonic and every ML-DSA key | `TestKeysComeFromFreshEntropy` |

On chain, `BedrockCore` adds a second line of defence. It accepts a recovery signature only if its leaf is at least `recoveryNextLeaf`, and then moves the mark past it. A reused leaf whose first signature already landed is rejected even if the signer misbehaves.

### What it cannot guarantee

- **Full rollback.** If someone restores the whole key directory (seed, state and journal together) from an old copy, the signer cannot tell. It may then reuse a leaf whose earlier signature has not landed. This is the scenario SP 800-208 addresses with non-exportable hardware.
- **A second loss of both state and journal before anything lands.** `restore` skips one window above what it can see. Losing state and journal again before landing a signature needs a manual skip of the same size on top.
- **Copies of the key on two machines.** Nothing inside one directory can see another directory. Two copies are two signers with independent state.

`TestResidual_RollbackOfEverythingReusesLeaves` reproduces the first two, so the limits stated here stay true.

### The operating model this keystore supports

1. One key directory, on one machine, on one volume. Never copy it while it is in use, and never run two copies.
2. Back up the seed (`key.json`) only, offline. Never restore `state.json` or `journal/` from a backup.
3. After any `restore`, land a recovery signature on chain before signing anything else.
4. Pass the contract's current `recoveryNextLeaf` as `--chain-high-water` (the SDK's instructions carry it).
5. A failed or never-mined submission keeps its leaf. Each retry with a new deadline uses a new leaf; after `outstanding` of them, land one before continuing.
6. For anything beyond a testnet, hold the key in hardware that implements SP 800-208 state management.

### Independent review, 2026-12-02

A separate reviewer, working from RFC 8554, SP 800-208 and this document rather than from the existing tests, wrote 12 tests against the keystore at commit `3f2a8ce`. Nine found defects, seven of them ways to sign two messages with one leaf:

| | Finding | Severity | Status |
|---|---|---|---|
| F1 | Goroutines sharing one keystore handle signed the same leaf (no in-process lock). `bedrock-lms` runs one signature per process, so the recorded runs were not exposed; a library user would have been | High | Fixed |
| F2 | Rolling back `state.json` alone re-issued a released, unlanded leaf and overwrote its journal record | High | Fixed |
| F3 | `reclaim` after losing the journal alone rewound into released leaves | High | Fixed |
| F4 | `restore` ignored a surviving journal | High | Fixed |
| F5 | State and journal were not bound to the key, so restoring one key's seed over another key's state was accepted | Medium | Fixed |
| F6 | Full rollback, or losing state and journal twice before landing | Residual | Documented above; needs state outside the directory |
| F7 | `restore` with a high-water near 2^32 wrapped below released leaves | Low | Fixed |
| F8 | A stray or torn file in `journal/` broke idempotent retries and `reclaim` | Low | Fixed |
| F9 | Concurrent `keygen` into one directory could both succeed | Low | Fixed |

The tests are in `signer/internal/keystore/review_*_test.go`. They failed before the fix and pass after it. Keystores written before the fix (the live deployments') open and sign unchanged; `TestLegacyKeystoreWithoutKeyBindingStillSigns` checks that. This is a review, not an audit: a professional review of the signer is still needed before production use.

## Why LMS rather than SLH-DSA

SLH-DSA (FIPS 205) is stateless: it has no leaves to track, so the risks above disappear. The trade-off on QoreChain's EVM:

| | LMS H10/W4 (Bedrock) | SLH-DSA-SHA2-128s | SLH-DSA categories 3 and 5 |
|---|---|---|---|
| Public key | 56 B | 32 B | 48 / 64 B |
| Signature | 2,508 B | 7,856 B | 16,224 / 29,792 B (s variants) |
| Hash needed | SHA-256 only (precompile 0x02) | SHA-256 only | SHA-512, which has no EVM precompile |
| Verification gas | 157k–199k execution, measured over 32 signatures | about 0.76M execution plus about 0.13M calldata: an estimate (below), not a measurement | impractical without a SHA-512 precompile |
| Signer state | required | none | none |

How the SLH-DSA figure is estimated. No SLH-DSA verifier was built, so this is a calibrated count, not a measurement:

- Bedrock's LMS H10/W4 verification makes about 516 SHA-256 calls on average: 67 Winternitz chains of 7.5 steps on average, plus the message hash, the public-key hash, the leaf and 10 path nodes. It measures 176k execution gas on average, about 341 gas per call including loop and parsing overhead.
- SLH-DSA-SHA2-128s verification (FIPS 205: k = 14, a = 12, d = 7, h' = 9, 35 chains per WOTS+ key) makes about 2,090 hash calls: 182 for FORS, and about 272 per layer across 7 hypertree layers.
- Each SLH-DSA call also hashes a 64-byte padded `PK.seed` block that a native implementation would precompute and the EVM precompile cannot, which adds about 24 gas.
- So about 2,090 × 365 ≈ 0.76M execution gas. The 7,856-byte signature adds about 0.13M calldata gas, against about 0.04M for LMS's 2,508 bytes.

That is roughly four times LMS: the price of not managing state. If the signer cannot be trusted with state, an SLH-DSA recovery root behind the same ERC-7913 seam is the right trade; it should be built and measured against FIPS 205's test vectors before it is offered.

LMS was chosen for the recovery root for four reasons:

1. Verification costs a fraction of SLH-DSA's gas, and the signature is about a third of the size.
2. It is an approved, conservative, hash-only construction (RFC 8554, SP 800-208, and part of NSA CNSA 2.0's signature guidance).
3. Recovery keys sign rarely, so the state burden is small and well bounded.
4. Bedrock's on-chain leaf monotonicity turns most state mistakes into rejected transactions rather than forgeries.

An SLH-DSA recovery root is the natural option when the signer cannot be trusted with state. The ERC-7913 seam makes it a contained change, and it is listed in the [native-diversity proposal](native-diversity-proposal.md).
