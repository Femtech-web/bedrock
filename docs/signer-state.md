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
| Crash between choosing a leaf and finishing | Write-ahead reservation: `next` is advanced and fsynced, file and directory, before signing; a crash burns the leaf | `TestCrashAfterReserveBurnsLeaf`, `TestCrashAfterSignNeverReleasesAndNeverReuses` |
| Crash after the signature exists | Signatures are persisted before release; asking for the same digest again returns the identical bytes and uses no new leaf | `TestCrashAfterPersistReturnsCachedSignature`, `TestSameDigestReturnsSameSignatureWithoutNewLeaf` |
| Signatures piling up unlanded | At most `outstanding` leaves above the chain's high-water mark (`BedrockCore.recoveryNextLeaf`) | `TestOutstandingWindowAndReclaim` |
| Crashes filling that window | `reclaim` rewinds only past leaves that were never persisted. Unpersisted leaves were never released, so signing one again reveals nothing | `TestOutstandingWindowAndReclaim` |
| State lost (seed-only backup) | Signing refuses until `restore`, which resumes at chain high-water + `outstanding` and records that point as a floor | `TestLostStateRequiresRestorePastWindow` |
| Chain ahead of local state | Signing skips forward to the chain's mark; the contract accepts forward skips | `TestChainAheadSkipsForward`, `test_recoveryMaySkipLeavesForward` |
| Leaf exhaustion | The last `reserved-tail` leaves (8) sign only recovery-key rotations | `TestReservedTailOnlyForRotation` |
| One key used for a second contract | The outstanding window is measured against one contract's `recoveryNextLeaf`, so leaves that landed on another contract count as unlanded and signing stops. The deploy tools refuse a key that has signed before: one recovery key per deployment | observed on diana, `docs/results/run-2a-aborted/` |
| Weak or shared entropy | `I` and the seed come from the OS CSPRNG, independent of every account mnemonic and every ML-DSA key | `TestKeysComeFromFreshEntropy` |

On chain, `BedrockCore` adds a second line of defence. It accepts a recovery signature only if its leaf is at least `recoveryNextLeaf`, and then moves the mark past it. A reused leaf whose first signature already landed is rejected even if the signer misbehaves.

### What it cannot guarantee

- **Full rollback.** If someone restores the whole key directory (seed, state and journal together) from an old copy, the signer cannot tell. It may then reuse a leaf whose earlier signature has not landed. This is the scenario SP 800-208 addresses with non-exportable hardware.
- **A second state loss before anything lands.** `restore` skips one window. Losing state again before landing a signature needs a manual skip of the same size on top. The operator procedure is to land a signature immediately after any restore.

## Why LMS rather than SLH-DSA

SLH-DSA (FIPS 205) is stateless: it has no leaves to track, so the risks above disappear. The trade-off on QoreChain's EVM:

| | LMS H10/W4 (Bedrock) | SLH-DSA-SHA2-128s | SLH-DSA categories 3 and 5 |
|---|---|---|---|
| Public key | 56 B | 32 B | 48 / 64 B |
| Signature | 2,508 B | 7,856 B | 16,224 / 29,792 B (s variants) |
| Hash needed | SHA-256 only (precompile 0x02) | SHA-256 only | SHA-512, which has no EVM precompile |
| Verification gas | 157k–199k execution, measured over 32 signatures | about 0.5–0.7M, an estimate (~2,000 SHA-256 calls plus 126k calldata), not measured | impractical without a SHA-512 precompile |
| Signer state | required | none | none |

LMS was chosen for the recovery root for four reasons:

1. Verification costs a fraction of SLH-DSA's gas, and the signature is about a third of the size.
2. It is an approved, conservative, hash-only construction (RFC 8554, SP 800-208, and part of NSA CNSA 2.0's signature guidance).
3. Recovery keys sign rarely, so the state burden is small and well bounded.
4. Bedrock's on-chain leaf monotonicity turns most state mistakes into rejected transactions rather than forgeries.

An SLH-DSA recovery root is the natural option when the signer cannot be trusted with state. The ERC-7913 seam makes it a contained change, and it is listed in the [native-diversity proposal](native-diversity-proposal.md).
