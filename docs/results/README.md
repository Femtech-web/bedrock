# Results

Every file here is produced by a command in this repository. Local and live results are kept apart.

| File | Kind | Produced by | Contents |
|---|---|---|---|
| `g1-lms-gas.json` | local (Foundry EVM) | `make gas` | LMS verification gas per parameter set: min/mean/max over 32 lms-go signatures, execution only, measured in a fresh call frame so the figures do not depend on the checkout path |
| `baselines.json` | local (Foundry EVM) | `forge test --match-contract BaselineComparisonTest` | A/B/C/D1–D3 × key compromise / forgeries / outage: attacker take, owner control, legitimate payout; for D, the LMS signatures one routine payout needs |
| `diana-evm-probe.json` | **live, diana** (read-only) | `pnpm probe` | which post-London opcodes diana executes, checked against the opcodes in Bedrock's bytecode |
| `g1-g2-live.json` | **live, diana** | `pnpm contracts:deploy` | LMS H10/W4 and ML-DSA-87 (`pqcVerify`) verifications in real transactions; enrollment through `pqcKeyStatus` |
| `g3-live-drill.json` | **live, diana** | `pnpm drill` | the incident drill: every transaction hash, gas, block and check |
| `challenge-live.json` | **live, diana** | `pnpm challenge status/attempt/respond` | the public challenge: every attempt, refusal, response and balance snapshot, with block numbers |
| `g4-exposure-live.json` | **live, diana** | `pnpm exposure run` | the cumulative cap across five periods: two vaults identical except the cap, one copied ML-DSA key, nobody responding; every payout, refusal and other route tried, with block numbers |
| `g4-exposure-response.json` | **live, diana** | `pnpm exposure respond` | the same pair afterwards: a user withdraws from the uncapped vault while the copied key is live; the capped vault's LMS root installs a new ML-DSA key, and both roots restore its budget |
| `windows-live.json` | **live, diana** (read-only) | `pnpm window history` | every role's ML-DSA-87 key registration and EVM window, read from the chain's transaction index, with each scoped window's targets named |
| `pqcverify-empty-message.json` | **live, diana** (read-only) | `pnpm empty-message` | Rivet's empty-message finding replayed by `eth_call` at blocks 10,654,790 and 10,654,810 and the latest block, with a positive and a negative control |
| `mutants.json` | local (Foundry) | `make mutants` | three deliberate defects, each applied alone; which tests catch it |
| `review-2026-12-02.json` | local (Foundry, Halmos, solc CHC) | see each entry's `command` | the separate AI-assisted review: every check with its status, outcome and bound, findings R1–R4 with decisions, and what it did not establish. Not an audit |
| `verify-live.json` | **live, diana** (read-only) | `make verify-live` | every transaction recorded here and every one the docs cite, re-read from the chain: status, gas and block; the docs' gas figures; the challenge vaults' balances, mode, and a primary signature refused now |

Conventions:

- Compromise is always simulated by giving a test role a copy of a key, or by a mock verifier in local tests. No result here claims that ML-DSA, LMS or any other scheme has been broken.
- Gas measured locally excludes intrinsic and calldata gas unless stated. Live receipts include everything.
- On diana, a transaction is charged at least half its gas limit (feemarket `min_gas_multiplier` 0.5). The tools set every gas limit from an estimate, so receipts show real gas. Three receipts in `run-1/` predate that and show the floor instead: the MLDSAVerifier and LMSVerifier deploys (3,500,000 each, limit 7,000,000) and the drill's 0.5 QOR treasury transfer (30,000, limit 60,000).

## Runs

The files above are from **run 2**, deployed from the current source after the [QCAI Stage 1 fix](../AUDIT.md). Two earlier attempts are kept as they were recorded:

| Folder | What happened |
|---|---|
| `run-1/` | The first live run (10:27–10:40 UTC), from source before the Stage 1 fix. Drill 13/13 and the same challenge outcome. Its deployed code no longer matches this source, which is why the run was repeated. In its `challenge-live.json`, the first refusal of C's full take reads "Execution reverted for an unknown reason" because the tool did not decode reverts yet; the same call 28 blocks later decoded as `ExposureExceeded`. |
| `run-2a-aborted/` | A redeploy from the fixed source that reused run 1's recovery key. The drill stopped at its first recovery signature: the keystore refused ("too many signatures not yet landed on chain"). Leaves 0–2 had landed on the run 1 vault, which the new vault's `recoveryNextLeaf` cannot see. The safety check was right, so we did not override it. Instead, every deployment now gets its own recovery key, and `pnpm contracts:deploy` and `pnpm challenge deploy` refuse a key that has signed before. The aborted vault keeps its test funds. |
