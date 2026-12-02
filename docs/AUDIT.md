# Audit record

The fest requires a two-stage review with QoreChain's QCAI auditor. This file records both stages, verbatim findings and responses.

| Stage | Scope (commit) | Date | Report | Status |
|---|---|---|---|---|
| 1. Initial review | working tree before the first commit | 2026-12-01 | [`qcai-stage-1-2026-12-01.pdf`](audit/qcai-stage-1-2026-12-01.pdf) | done: score 75/100, risk Medium, 5 findings |
| 2. Re-review after fixes | `qcai-input.sol` from commit 1172d29, with the F3 fix (sha256 `35bd2191…`) | 2026-12-02 | [`qcai-stage-2-2026-12-02.pdf`](audit/qcai-stage-2-2026-12-02.pdf) | done: score 85/100, risk Medium, 5 findings, the same five as Stage 1 |

Both stages review [`docs/audit/qcai-input.sol`](audit/qcai-input.sol) with the setting **Ethereum (EVM/Solidity)**.

## Scope

- `contracts/evm/src/verify/` (LMS, HSS, LMSVerifier, MLDSAVerifier)
- `contracts/evm/src/core/` (BedrockCore, ExposureBudget, IBedrock)
- `contracts/evm/src/examples/` (BedrockVault, BedrockDirectory)

## Post-quantum design (for the reviewer)

QCAI's EVM settings do not score quantum readiness, so this section records where Bedrock uses QoreChain's PQC precompiles, what each call protects and which tests cover it.

| Call | Where | What it protects | Tests |
|---|---|---|---|
| `pqcVerify` (0x0a01) | `MLDSAVerifier.verify`, the primary root's ERC-7913 verifier | every primary-root authorization: payouts, obligations, delegations, policy and checkpoints. The signed message is always the 32-byte EIP-712 digest. Wrong-sized keys or signatures never reach the precompile; a revert, missing precompile, short, long or non-canonical return is a rejection. `BedrockCore` in turn accepts the adapter's answer only as the exact zero-padded ERC-7913 selector | `test/verify/MLDSAVerifier.t.sol` (5 tests, 2 fuzzed; 2 planted defects caught); `test_F3_onlyTheCanonicalVerifierAnswerIsAccepted`; live: `docs/results/g1-g2-live.json` |
| `pqcKeyStatus` (0x0a02) | `BedrockCore` constructor, when `registryAccount` is set | the primary key must equal the account's ML-DSA-87 key registered in x/pqc with proven possession, so the contract cannot be deployed against a key the owner never registered | `test_enrollmentRequiresProvenRegisteredKey` |
| none (by design) | `LMS` library, the recovery root | the recovery root verifies RFC 8554 LMS with the SHA-256 precompile only, so it keeps working if `pqcVerify` misbehaves. In Recovery mode a primary signature is refused before any call to `pqcVerify` | `test/verify/LMSVectors.t.sol`, `LMSProperties.t.sol`, `test_S2_recoveryModeMakesNoCallToPrimaryVerifier`, `test_S3_verifierRejectsValidSignatures` |

## Findings and responses

### Stage 1 (2026-12-01)

QCAI's titles, severities and locations are quoted as reported. Each finding has a test in [`test/audit/QcaiStage1.t.sol`](../contracts/evm/test/audit/QcaiStage1.t.sol).

| # | QCAI finding | Our assessment | Action | Evidence |
|---|---|---|---|---|
| F1 | **Missing Access Control on Critical Functions** (High), `src/core/BedrockCore.sol:130`: "ensure only authorized parties can declare incidents" | **By design; not a vulnerability.** `declareIncident` is authorized by the recovery root's LMS signature over an EIP-712 digest bound to the chain, the contract, the epoch, both nonces and a deadline. Unsigned and primary-only calls revert (`NoSignature`, `RecoveryRequired`). Who submits is left open on purpose, so an unrelated relayer can deliver recovery. Restricting `msg.sender` would make recovery depend on one sender's key, which is the dependency Bedrock removes. Line 130 is `rotateRecoveryKey`'s check, which is signature-gated the same way | NatSpec on `declareIncident` now states this | `testFuzz_F1_onlyTheRecoverySignatureDeclaresWhoeverSubmits` (512 random callers), `test_primaryCannotDeclareIncident`, `test_S4_replayAndInvalidRecovery`; live: relayer-submitted incident in `docs/results/g3-live-drill.json` |
| F2 | **Potential Overflow in Exposure Budget Calculation** (Medium), `src/core/ExposureBudget.sol:25` | **Not reachable.** Solidity 0.8 checks all arithmetic and there are no `unchecked` blocks. Both subtractions are guarded by comparisons. A charge is admitted only if `amount <= available`, so `periodSpent + amount <= periodLimit` and `capSpent + amount <= cap`, both below 2^128. The window end is computed in `uint256` | Tests over the full `uint128` range | `testFuzz_F2_chargeFitsOrIsRefusedNeverOverflows` (any valid policy, amounts and gaps: either fits or reverts with `ExposureExceeded`, never a panic), `test_F2_largestPolicyChargesExactlyToItsBound` |
| F3 | **Unchecked Return Values from External Calls** (Medium), `src/verify/MLDSAVerifier.sol:25` | **`MLDSAVerifier` already checks** the call's success, an exact 32-byte return and the canonical value `true`. **Working through the finding found the same class of gap one layer up.** `BedrockCore._checkPrimary` compared only the first 4 bytes of the primary verifier's 32-byte answer, so the selector followed by non-zero padding was accepted. Our own severity: Low, since the verifier is chosen by the roots and a misbehaving verifier is a failure Bedrock contains, but the rule should be uniform | **Fixed:** the whole word must equal the zero-padded selector, the comparison OpenZeppelin's `SignatureChecker` makes for ERC-7913. Redeployed; drill and challenge rerun | `test_F3_onlyTheCanonicalVerifierAnswerIsAccepted` (fails on the old code: mutation-checked), `test/verify/MLDSAVerifier.t.sol` |
| F4 | **Unbounded Loop in HSS Library** (Low), `src/verify/HSS.sol:25` | **Already bounded.** The level count must be 1–8 (`MAX_LEVELS`, the RFC 8554 limit) and the signature's `Nspk` must equal levels − 1. Both are checked before the loop, so it runs at most 7 times. No deployed contract calls HSS | Test for the bound | `testFuzz_F4_levelCountsAboveEightAreRefusedBeforeAnyHashing` (refused for under 20k gas), `test_hssLevelCountOverflowIsAStatus` |
| F5 | **Potential Race Condition in Recovery Key Rotation** (Info), `src/core/BedrockCore.sol:155` | **Not applicable.** The EVM runs each transaction alone and atomically. `rotateRecoveryKey` makes only static calls (the verifier and the SHA-256 precompile), so nothing can re-enter. Each authorization consumes the nonces it was signed against | Test | `test_F5_twoRotationsSignedTogetherCannotBothApply` |

**Effect on the live deployment.** The F3 fix changed `BedrockCore`'s bytecode, so the vault deployed earlier no longer matched the source. We redeployed, reran the drill (13/13) and rebuilt the challenge. The earlier run is archived in [`docs/results/run-1/`](results/run-1/). The redeploy also surfaced an operational rule, one recovery key per deployment ([details](results/README.md#runs)).

### Stage 2 (2026-12-02)

The score rose from 75 to 85. QCAI raised the same five findings again, with the same titles and recommendations except the last. Two severities changed: the HSS loop went from Low to Info, and the rotation finding went from Info to Low and now describes front-running. QCAI's line numbers are approximate, as in Stage 1.

| # | QCAI finding (Stage 2) | Change from Stage 1 | Our assessment | Evidence |
|---|---|---|---|---|
| F1 | **Missing Access Control on Critical Functions** (High), `BedrockCore.sol:150` | location only | Stage 1 response stands: `declareIncident` is authorized by the recovery root's signature, not by `msg.sender`, so that any relayer can deliver it | Stage 1 tests |
| F2 | **Potential Overflow in Exposure Budget Calculation** (Medium), `ExposureBudget.sol:25` | none | Stage 1 response stands: not reachable | Stage 1 tests |
| F3 | **Unchecked Return Values from External Calls** (Medium), `MLDSAVerifier.sol:25` | none | Stage 1 response stands. The adapter checks success, an exact 32-byte return and the value `true`. The Core-level fix this finding led to is in the reviewed file | Stage 1 tests |
| F4 | **Unbounded Loop in HSS Library** (Info), `HSS.sol:25` | Low → Info | Stage 1 response stands: at most 7 iterations, checked before the loop | Stage 1 tests |
| F5 | **Potential Front-Running in Recovery Key Rotation** (Low), `BedrockCore.sol:170`: "consider implementing a time lock … or use a commit-reveal scheme" | Info → Low; "race condition" became "front-running" | **Not exploitable; no change.** The authorization signs the new key's hash, together with the contract, chain, epoch, nonces and deadline. Anyone who copies a pending rotation can only apply the key the roots signed, and whichever copy lands second reverts. Only a key holder can reorder in a way that matters. A thief with the primary key can spend the primary nonce first and so stale a dual-signed rotation. It cannot stale an incident, which uses only the recovery nonce, and an incident is the response to that thief. A time lock would not help in the remaining case, theft of the recovery key itself: the owner's only counter is that same key. That case is a stated non-guarantee ([threat model](threat-model.md), A5) | `test_F5_frontRunnerCanOnlyApplyTheSignedRotation` (new; fails when the signature is not bound to the new key), `test_F5_twoRotationsSignedTogetherCannotBothApply`, `test_primaryActivityNeverStalesRecoverySignature` |

**Effect on the live deployment.** Stage 2 led to no contract change. The new test is test-only, so the run 2 deployment is unchanged, and `pnpm manifest check` still matches its code to this source.

## Internal review so far

These findings come from Bedrock's own testing, not from an external audit:

| Finding | Severity | Fix | Regression test |
|---|---|---|---|
| HSS level count `uint32(Nspk) + 1` overflowed and reverted instead of rejecting | Low (denial of verification on malformed input) | widen before adding | `test_hssLevelCountOverflowIsAStatus` (fails on the old code) |
| Signer: leaves burned by crashes filled the outstanding window, blocking all signing | Medium (liveness of recovery) | `reclaim` rewinds past never-persisted leaves only | `TestOutstandingWindowAndReclaim` |
| Signer: after `restore` the window was measured from the chain mark, so signing was impossible | Medium (liveness) | restore point stored as a floor | `TestLostStateRequiresRestorePastWindow` |
