# Bedrock

![Bedrock: two authority roots from independent signature families](docs/assets/featured.png)

**Application-level cryptographic continuity for QoreChain.** Bedrock gives a contract two authority roots from independent signature families:

- ML-DSA-87, through QoreChain's `pqcVerify`, for daily use;
- an RFC 8554 hash-based LMS key for recovery.

If the ML-DSA keys or their verifier fail, the LMS root retires them. The contract keeps operating, and users' balances, withdrawal requests and matured obligations stay intact.

> Two ML-DSA keys are redundancy. ML-DSA plus a hash-based key is diversity.

**Site:** [bedrock-rose.vercel.app](https://bedrock-rose.vercel.app). The live challenge, the drill, the comparison, the live checks run in your browser, and the drill vault to use with QoreX.

Combining signature families is not new: ERC-7913 verifiers and OpenZeppelin's `MultiSignerERC7913` accounts already mix schemes. Baseline D runs OpenZeppelin's own code with our verifiers:

- At 1-of-2, one stolen ML-DSA key removes the LMS signer and takes everything.
- At 2-of-2 or 2-of-3, ML-DSA alone takes nothing, but every payout needs an LMS signature. 2-of-2 also freezes when the ML-DSA verifier fails.

Bedrock sits between them. Day-to-day payouts need only the ML-DSA key, and still:

- a failed ML-DSA root can never take more than a fixed total, even if nobody responds;
- it cannot remove, out-spend or undo the recovery root;
- one recovery signature voids every grant it left pending, while users' balances, withdrawal requests and matured obligations keep paying.

Bedrock is infrastructure:

- **Bedrock Verify**: an RFC 8554 verifier behind an ERC-7913 interface.
- **Bedrock Core**: two-root authority with continuity rules, inherited by any contract.
- **Bedrock Drill**: tooling that demonstrates recovery live.
- **Bedrock SDK**: [`bedrock-continuity`](sdk/README.md), a TypeScript library and CLI on npm (`npm install bedrock-continuity viem`). It inspects any Bedrock contract and prepares what each root must sign. It checks those instructions offline before signing, delivers them through any account, and watches for incidents. Its `report` command (Bedrock Check) says what can be established about a contract's continuity and how: read from the contract, recognized from its code, shown by recorded evidence, unknown, or unsupported.
- **Bedrock Vault** and **Bedrock Directory**: two reference applications.

## Why

QoreChain made post-quantum signatures native: ML-DSA-87 keys in x/pqc, hybrid-signed EVM windows, a verification precompile. That is a strong base. It also means every account and every contract rests on one signature family and one verifier.

That dependency is concrete. On diana, `pqcVerify` returned `false` for a valid signature over an empty message at block 10,654,790 and `true` at 10,654,810. Rivet found it. `pnpm empty-message` replays the before and after read-only, with a positive and a negative control ([result](docs/results/pqcverify-empty-message.json)). No cryptography was broken; a verifier behaved differently than expected. Bedrock is designed for that kind of event, and for the rarer ones behind it. It treats the failure of a whole family or its verifier as an operational incident with a tested procedure.

## Results at a glance

| What | Result | Where |
|---|---|---|
| RFC 8554 conformance | Test Cases 1 and 2 verify (per level and full HSS); tampered inputs fail | `test/verify/LMSVectors.t.sol` |
| Independent oracle | 371 / 371 verdicts agree with Trail of Bits' lms-go (H5, H10, H15). A separate H20 set agrees too: 18 / 18, with a valid signature at the last of 2^20 leaves. The 2026-12-02 review adds 9,245 lms-go verdicts over all 20 parameter pairs, H25 included at its last leaf; those trees have lms-go's one-time signatures but random authentication paths, since a full H25 key takes hours to generate | `fixtures/lmsgo/vectors.json`, `tall.json`, `test/review/` |
| LMS verification gas (H10/W4) | 157k / 176k / 199k execution (min / mean / max, 32 signatures, local) | `docs/results/g1-lms-gas.json` |
| Continuity invariant | 8 invariants, each over 1,920 random calls | `test/invariants/` |
| Planted defects | 3 of 3 caught (`make mutants`). Two fail the invariant campaign; "void grants stay binding" is caught only by the scenario tests | `docs/results/mutants.json` |
| Evidence scenarios | key compromise, family forgery, verifier outage, replay, root tampering, interrupted recovery, no reversal: all pass | `test/scenarios/Continuity.t.sol` |
| Four designs, three failures | Single ML-DSA key loses 20/20 QOR to one stolen key. An ML-DSA guardian contains a stolen key as well as Bedrock does, but loses 20/20 when the family is forgeable. OpenZeppelin's multi-signer (unmodified 5.6.1) with our verifiers: 1-of-2 loses 20/20 to one ML-DSA key; 2-of-2 and 2-of-3 lose 0 but need an LMS signature on every payout, and 2-of-2 freezes in an outage. Bedrock pays with ML-DSA alone, loses 2 (the budget) and recovers in every case | `docs/results/baselines.json` |
| Signer state safety | Lock, crash at every stage, concurrency, lost state, exhaustion. An independent review on 2026-12-02 found 9 defects, 7 of them ways to sign two messages with one leaf (rollback of one file, journal loss, another key's state, in-process concurrency). 8 are fixed with regression tests; full rollback stays a documented residual, pinned by a test. All pass under `-race` | [docs/signer-state.md](docs/signer-state.md#independent-review-2026-12-02) |
| SDK | 9 end-to-end tests on a local chain: real LMS signatures from the Go keystore, an incident delivered by an unrelated account through the CLI, the retired key refused, users paid. Read-only checks on diana. The packed package, and the published 0.1.0 installed from npm, work from an empty project (library, CLI and Solidity sources) | `sdk/`, `make sdk`, `make sdk-fresh`, `make sdk-registry` |
| Live on diana | LMS H10/W4 verification 248,285 gas and ML-DSA-87 through `pqcVerify` 230,352 gas, each in a real transaction. Drill: 13/13 checks over 12 transactions. Challenge: A and B emptied with the published keys; C lost its 0.05 QOR budget and was then locked by its LMS root | `docs/results/g1-g2-live.json`, `g3-live-drill.json`, `challenge-live.json` |
| Cumulative cap, live | Two vaults identical except the cap, one copied ML-DSA key, five periods, nobody responding. Period limit only: lost 0.10 QOR, 0.02 every period, and keeps paying. With Bedrock's 0.05 cap: lost 0.05, then every payout was refused, and so were an obligation, a delegation, a checkpoint, a raised policy and a disguised tightening by the same key. 9/9 checks. Then the response: one LMS signature installed a new ML-DSA key, the copied key was refused (also when it tried to reinstate itself), and the new key's budget returned only when both roots signed a checkpoint after the activation delay. On the uncapped vault, a user withdrew a full deposit while the copied key was still live, and the key could not reach it. 8/8 checks | `docs/results/g4-exposure-live.json`, `g4-exposure-response.json` (`pnpm exposure`) |
| Scoped EVM windows | 25 windows from the four roles, read from the chain. All 16 opened by the relayer, attacker and user are scoped to our contracts; the owner's 6 unscoped windows are the deployment sessions (a scoped window cannot create contracts) | `docs/results/windows-live.json` (`pnpm window history`) |
| `pqcVerify` behaviour change | Rivet's empty-message finding replayed read-only: `false` at block 10,654,790, `true` at 10,654,810 and today; a valid control is accepted and a tampered control rejected at every block | `docs/results/pqcverify-empty-message.json` (`pnpm empty-message`) |

All local results come from Foundry and Go on a laptop. Live results come from QoreChain's diana testnet and are labelled as such.

### Live on diana (2026-12-01)

| | Address or transaction | Gas |
|---|---|---|
| Bedrock Vault | [`0x0e1c072332178bdd904967b2d322747bad6d8e8e`](https://explore.qore.network/address/0x0e1c072332178bdd904967b2d322747bad6d8e8e) | 4,607,033 to deploy |
| ML-DSA-87 payout through `pqcVerify` | [`0x85783d84…`](https://explore.qore.network/tx/0x85783d849d3c6ccf46d1bf8c45ecd8d6eca16708137773ca04ac32dd101aebc4) | 341,595 |
| LMS-signed incident, submitted by an unrelated relayer | [`0x2977970d…`](https://explore.qore.network/tx/0x2977970d6a0be707af03695f39b96a5ddb26fd614dbb59f129722181aa70dd7d) | 302,729 |
| LMS-signed payout in Recovery mode, no `pqcVerify` | [`0xc9872316…`](https://explore.qore.network/tx/0xc9872316e95d2373277ebebeff25e09818a7250b997fa4346a403ee6a5b65c11) | 314,246 |
| User's pre-incident withdrawal, paid after the incident | [`0x5dcb1bff…`](https://explore.qore.network/tx/0x5dcb1bffbb0f91ca9388200b32591248c77ba0b3484d6eb8a1db11e1d05a9a32) | 43,173 |

Every other hash is in `docs/results/`. `pnpm manifest check` confirms the deployed code matches this source and the vault's own `manifest()`. This is the second live run. The first ran on code from before the QCAI Stage 1 fix, with the same outcome, and is kept in `docs/results/run-1/` ([why](docs/results/README.md#runs)).

### Live on diana (2026-12-02): the cumulative cap

Two vaults, identical except the cap, with one ML-DSA-87 key that a test account holds a copy of. Five three-minute periods, then B's response.

| | Address or transaction | Gas |
|---|---|---|
| Vault P, period limit only | [`0x7ca464728ba021998c170b4af33f504760ed0c59`](https://explore.qore.network/address/0x7ca464728ba021998c170b4af33f504760ed0c59) | 4,599,081 to deploy |
| Vault B, period limit and cap | [`0x4b558473b96a5d37039170f15e3530acc810a1da`](https://explore.qore.network/address/0x4b558473b96a5d37039170f15e3530acc810a1da) | 4,598,949 to deploy |
| P: the copied key's fifth 0.02 QOR payout | [`0xa4f3d5cb…`](https://explore.qore.network/tx/0xa4f3d5cb9b81e3723c655a5029e830f77fdd2a7f3f11aedaab0a8ffa967cb2c7) | 290,079 |
| B: the copied key's last payout, the 0.01 QOR left under the cap | [`0x9c0121df…`](https://explore.qore.network/tx/0x9c0121df0faf9378861ccf51c27d78e43033a4dadcb66d86da30329c5f5d3a6f) | 290,251 |
| B: LMS-signed incident installing a new ML-DSA key, submitted by the relayer | [`0x56bec564…`](https://explore.qore.network/tx/0x56bec564abc695beb4b9347e48020742e3ca7bc4686b6401f468c9a8491cdd3a) | 336,555 |
| B: checkpoint signed by the new key and the LMS key, after the activation delay | [`0xad782bd3…`](https://explore.qore.network/tx/0xad782bd3f0588820998581635c2b6a6471c8a3d33c6b4c333f7942725fd7dbc2) | 489,757 |
| B: the new key pays alone again | [`0x0aec998b…`](https://explore.qore.network/tx/0x0aec998ba2cc9c18113ce00594a0174a83b46647108239022be0b348473b24ea) | 292,639 |

Refusals are simulated calls, so they have no hash; each is recorded with its reason in `docs/results/g4-exposure-live.json` and `g4-exposure-response.json`.

## The public challenge

Three vaults on diana with **every ML-DSA secret key published**, simulating an ML-DSA family failure in the open:

- a single-key vault (A);
- an ML-DSA-guardian vault (B);
- a Bedrock vault (C), whose LMS key stays secret.

Anyone can try to drain them. A and B should empty. C should lose at most its budget and then be locked against the published key by its recovery root.

We made the first attempt on 2026-12-01. A lost 0.3 of 0.3 QOR ([`0x8257272c…`](https://explore.qore.network/tx/0x8257272c42fbd5703fb0cbd8bd216be1a4a9890a00984275d36b7c6475bfecf8)) and B lost 0.3 of 0.3 ([`0x14e8e4f3…`](https://explore.qore.network/tx/0x14e8e4f3998c65d2ac4935e6afa94f5759151e5efb2909b6a8ac93957119a4f4)). C refused the full take (`ExposureExceeded`) and paid out only its 0.05 QOR budget ([`0x017d0dc2…`](https://explore.qore.network/tx/0x017d0dc2ea04b91ebc4a3da471fb485a4927039be2fa492f1d316899056f434a)). Its LMS root then retired the published key ([`0xd155bff3…`](https://explore.qore.network/tx/0xd155bff301ea9b0d05a2cc0af4f171942d85ee52abedaa0d5945b09e43b5f5be)), and the key has been refused since (`PrimaryUnavailable`). C still holds 0.25 QOR, and the claim is still open: [challenge/](challenge/README.md).

## Three minutes for judges

1. **The claim:** read [docs/guarantees.md](docs/guarantees.md). It has ten properties, each tied to the code that enforces it and the test that checks it.
2. **The honest comparison:** see the baseline matrix above. Where an ML-DSA guardian or a two-family multi-signer does better, we say so.
3. **The live drill:** in `docs/results/g3-live-drill.json` (13/13 checks on diana), a copy of the owner's ML-DSA key is given to an "attacker" role (a simulation; nothing is broken). The attacker queues a malicious obligation and a delegation. An independent relayer then submits an LMS-signed incident. The malicious grants are void, the user's withdrawal and the pre-incident obligation pay out, the surviving root pays without `pqcVerify`, and the retired root cannot undo any of it.
4. **Run it yourself:** `make verify` for every offline check, and `make verify-live` to re-read every live claim from diana. It sends nothing ([last result](docs/results/verify-live.json)). The same live checks run in the browser at [bedrock-rose.vercel.app/verify](https://bedrock-rose.vercel.app/verify).

## How it works

```
                 Normal mode                              Recovery mode
  ML-DSA-87 alone ── bounded budget ──┐          LMS alone ── bounded budget ──┐
  LMS alone ──────── bounded budget ──┼─► app     ML-DSA: refused, verifier     ├─► app
  both together ──── unbounded ───────┘           never called                 │
                                                                               │
  LMS: declareIncident ─► epoch + 1, pending grants void, ML-DSA retired ──────┘
       (or: install a successor ML-DSA key and stay in Normal mode)
```

- **Bounded single-family power.** Either root alone can commit at most `periodLimit` per window and `cap` until both roots sign a checkpoint. A thief of the ML-DSA key who is never noticed takes the cap, not the treasury.
- **Only the recovery root declares incidents.** The primary has no way to stale, block or out-spend it: nonces are separate per root, tightening is undone by the incident, and each root has its own budget.
- **Epoch invalidation.** Grants are stamped with the epoch. An incident ends the epoch, so anything that had not matured is void in O(1). Users' balances and withdrawal requests have no authority path at all.
- **Recovery without the failed verifier.** In Recovery mode, any primary signature is refused before verification, and the application runs under the LMS root.

## Quick start

```sh
make verify        # RFC vectors via lms-go, 112 Foundry tests, signer tests under -race, tool typecheck, SDK on a local chain
```

Requirements: Foundry, Go ≥ 1.24, Node ≥ 20 with pnpm, Python 3.

To run it live, see [docs/integration.md § Prove it](docs/integration.md#4-prove-it-the-drill). To use Bedrock in your own Foundry project, see [§ Install](docs/integration.md#0-install).

## Repository

```
contracts/evm/src/verify     LMS, HSS, ERC-7913 adapters (LMSVerifier, MLDSAVerifier)
contracts/evm/src/core       BedrockCore, ExposureBudget, IBedrock
contracts/evm/src/examples   BedrockVault (value), BedrockDirectory (configuration)
contracts/evm/test           vectors, properties, core rules, scenarios, invariants, baselines
signer/                      bedrock-lms: lms-go adapter, stateful keystore, vector generators
tools/                       accounts, windows, deploy, drill, continuity manifest (TypeScript)
sdk/                         bedrock-continuity: SDK and CLI for any Bedrock contract (TypeScript)
fixtures/                    RFC 8554 vectors (hash-pinned), lms-go corpora
docs/                        guarantees, threat model, signer state, ADRs, integration, proposal, results
web/                         the site: live challenge, drill, comparison, invariant, verify-live in the browser, QoreX vault page
```

## Documents

- [Guarantees](docs/guarantees.md): the Bedrock Continuity Invariant and its non-guarantees
- [Threat model](docs/threat-model.md): adversaries, the bypass checklist, network-level admission
- [Signer state](docs/signer-state.md): NIST SP 800-208, the software signer's limits, LMS vs SLH-DSA
- [ADRs](docs/adr/): the four design decisions
- [Integration](docs/integration.md): building on Bedrock Core
- [Native-diversity proposal](docs/native-diversity-proposal.md): suggestions for QoreChain's PQC layer
- [Audit record](docs/AUDIT.md) and [AI usage](AI_USAGE.md)

## Limits

- **The LMS key is the root of trust.** Whoever controls it, by stealing it or through a defect in our LMS verifier, gains full power after `DUAL_ACTIVATION_DELAY`. Keep it offline.
- **Consensus is out of scope.** QoreChain validators sign with ed25519; no application can survive a break there.
- **Network admission still depends on ML-DSA.** Every EVM sender on diana needs a registered ML-DSA-87 key and a hybrid-signed window. Bedrock's recovery is independent at the application level only.
- **The software LMS signer does not meet NIST SP 800-208**, which requires hardware for stateful keys. A full rollback of its directory cannot be detected.
- **Not audited.** QCAI, QoreChain's AI auditor, scored the contracts 75/100 and then 85/100 after the fix. Both reports and our responses are in [docs/AUDIT.md](docs/AUDIT.md), with a separate AI-assisted review of the verifier and contracts (2026-12-02: four informational findings, no code change). Neither AI review nor passing tests is an audit.

## Credits

- QoreChain's `build-before-qday` workshops: the window, registration and precompile patterns behind `tools/`.
- `@qorechain/sdk` and `@qorechain/evm`.
- Trail of Bits' [lms-go](https://github.com/trailofbits/lms-go): the independent oracle and the signer's LMS implementation.
- RFC 8554 (McGrew, Curcio, Fluhrer) for the scheme and its test vectors.
- Rivet, for finding the empty-message `pqcVerify` behaviour.
- forge-std, and OpenZeppelin Contracts 5.6.1 for baseline D (an unmodified subset, checksums in `contracts/evm/lib/openzeppelin-contracts/`).

## License

MIT. See [LICENSE](LICENSE).
