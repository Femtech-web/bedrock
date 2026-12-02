# Bedrock

![Bedrock: two authority roots from independent signature families](docs/assets/featured.png)

**Digital ownership should outlive the cryptography that protects it.**

Bedrock gives a smart contract on QoreChain two authority roots from independent signature families:
- ML-DSA-87 for daily operations, verified through QoreChain's `pqcVerify` precompile;
- an offline RFC 8554 LMS key for recovery, built only on SHA-256.

If the ML-DSA keys are stolen, or that family or its verifier fails, the LMS root retires them. The contract keeps running, and users keep their balances, withdrawal requests and matured obligations.

> Two ML-DSA keys are redundancy. ML-DSA plus a hash-based key is diversity.

| | |
|---|---|
| **Demo video** | [youtu.be/JmxKH4CF3IA](https://youtu.be/JmxKH4CF3IA) |
| **Live site** | [bedrock-rose.vercel.app](https://bedrock-rose.vercel.app): the live challenge, the recorded drill, and every live claim re-checked in your browser |
| **Bedrock Vault** | [Try it with QoreX](https://bedrock-rose.vercel.app/use): deposit, request a withdrawal and claim it, while the vault runs in Recovery mode after its daily key was retired |
| **SDK and CLI** | [`bedrock-continuity`](https://www.npmjs.com/package/bedrock-continuity) on npm · `npm install bedrock-continuity viem` |
| **Paper** | [Application-level cryptographic continuity under correlated signature-family failure](docs/paper.md) |
| **Status** | Version 0.1.0 on QoreChain's diana testnet · `make verify` [passes on GitHub Actions](https://github.com/Femtech-web/bedrock/actions/workflows/verify.yml) · not audited · MIT |

## For judges: three minutes

1. **See the result.** Open the [live challenge](https://bedrock-rose.vercel.app/challenge). Three vaults had every ML-DSA secret key published. The two without Bedrock were emptied. Bedrock's vault lost only its 0.05 QOR budget, then its LMS root locked the published key out. The balances on the page are read from diana as you watch.
2. **Check it.** Open [Verify](https://bedrock-rose.vercel.app/verify). Your browser re-reads every recorded transaction, cited gas figure and challenge state from diana's public RPC, sending nothing. Or run `make verify-live`.
3. **Read what it claims.** [docs/guarantees.md](docs/guarantees.md) states the invariant as ten properties. Each property names the code that enforces it and the test that checks it. [What Bedrock does not claim](#limits) is listed just as plainly.
4. **Run everything else.** `make verify` runs the RFC vectors, the 112 Foundry tests, the signer tests under `-race` and the SDK on a local chain. The same suite runs on a clean runner in the [verify workflow](https://github.com/Femtech-web/bedrock/actions/workflows/verify.yml).
5. **Try Bedrock Vault, if you have QoreX.** The drill's vault has been in Recovery mode since 2026-12-01. On [its page](https://bedrock-rose.vercel.app/use), with QoreX on testnet and its Ethereum (coin 60) account, deposit test QOR, request a withdrawal and claim it. None of these needs either root.

## Why

QoreChain made post-quantum signatures native: ML-DSA-87 keys in x/pqc, hybrid-signed EVM windows, a verification precompile. That is a strong base. It also means every account and every contract rests on one signature family and one verifier.

That dependency is concrete. On diana, `pqcVerify` returned `false` for a valid signature over an empty message at block 10,654,790 and `true` at 10,654,810. Rivet found it. `pnpm empty-message` replays the before and after read-only, with a positive and a negative control ([result](docs/results/pqcverify-empty-message.json)). No cryptography was broken; a verifier behaved differently than expected. Bedrock is designed for that kind of event, and for the rarer ones behind it. It treats the failure of a whole family or its verifier as an operational incident with a tested procedure.

## How it works

Every privileged action carries signatures from one or both roots. The contract checks who signed, and that decides what the action may do.

```mermaid
flowchart TB
  PK["<b>ML-DSA-87 key</b><br/>primary root · daily · online"]
  RK["<b>LMS key</b> · RFC 8554<br/>recovery root · offline"]
  U(["Users"])

  subgraph contract["Your contract, inheriting BedrockCore"]
    AUTH{"<b>Authorize</b><br/>which roots signed?"}
    BUD["<b>Exposure budget</b><br/>periodLimit per window<br/>cap until both roots checkpoint"]
    FULL["<b>Full authority</b><br/>no budget · loosen policy<br/>checkpoint · rotate recovery key"]
    INC["<b>declareIncident</b><br/>epoch + 1<br/>ML-DSA root retired or replaced"]
    APP["<b>Privileged actions</b><br/>payouts · grants · obligations"]
    USR["<b>Deposits and withdrawals</b><br/>no root involved"]
  end

  PK -->|"pqcVerify 0x0a01<br/>refused in Recovery mode"| AUTH
  RK -->|"verified in the contract<br/>SHA-256 only"| AUTH
  AUTH -->|"one root alone"| BUD
  AUTH -->|"both roots"| FULL
  AUTH ==>|"LMS root alone"| INC
  BUD --> APP
  FULL --> APP
  INC -.->|"voids pending grants"| APP
  U --> USR

  classDef mldsa fill:#22394a,stroke:#93b5d3,color:#eef0f2
  classDef lms fill:#4f3a2a,stroke:#d9a878,color:#eef0f2
  classDef core fill:#161a20,stroke:#808993,color:#eef0f2
  classDef user fill:#1d3328,stroke:#8fd0ad,color:#eef0f2
  class PK mldsa
  class RK,INC lms
  class AUTH,BUD,FULL,APP core
  class U,USR user
  style contract fill:transparent,stroke:#808993,stroke-dasharray:5 4
  linkStyle 0 stroke:#93b5d3
  linkStyle 1,4 stroke:#d9a878
```

One LMS signature takes the contract from Normal to Recovery mode. With a successor ML-DSA key, the same incident replaces the daily key instead, and the contract stays in Normal mode under it.

```mermaid
flowchart LR
  N["<b>Normal mode</b><br/>ML-DSA alone · bounded<br/>LMS alone · bounded<br/>both roots · unbounded"]
  R["<b>Recovery mode</b><br/>ML-DSA refused, never verified<br/>LMS alone · bounded"]
  N ==>|"declareIncident<br/>LMS signature<br/>anyone may relay"| R

  classDef normal fill:#161a20,stroke:#93b5d3,color:#eef0f2
  classDef recovery fill:#4f3a2a,stroke:#d9a878,color:#eef0f2
  class N normal
  class R recovery
  linkStyle 0 stroke:#d9a878
```

- **Bounded single-family power.** Either root alone can commit at most `periodLimit` per window and `cap` until both roots sign a checkpoint. A thief of the ML-DSA key who is never noticed takes the cap, not the treasury.
- **Only the recovery root declares incidents.** The primary has no way to stale, block or out-spend it: nonces are separate per root, tightening is undone by the incident, and each root has its own budget.
- **Epoch invalidation.** Grants are stamped with the epoch. An incident ends the epoch, so anything that had not matured is void in O(1). Users' balances and withdrawal requests have no authority path at all.
- **Recovery without the failed verifier.** In Recovery mode, any primary signature is refused before verification, and the application runs under the LMS root.

## Why not an existing multi-signer?

Combining signature families is not new: ERC-7913 verifiers and OpenZeppelin's `MultiSignerERC7913` accounts already mix schemes. We ran OpenZeppelin's own code (5.6.1, unmodified) with the same two verifiers as baseline D:
- at 1-of-2, one stolen ML-DSA key removes the LMS signer and takes everything;
- at 2-of-2 or 2-of-3, ML-DSA alone takes nothing, but every payout needs an LMS signature, and 2-of-2 freezes when the ML-DSA verifier fails.

Bedrock sits between them. Routine payouts need only the ML-DSA key, and still:
- a failed ML-DSA root can never take more than a fixed total, even if nobody responds;
- it cannot remove, out-spend or undo the recovery root;
- one recovery signature voids every grant it left pending, while users' balances, withdrawal requests and matured obligations keep paying.

The [comparison](https://bedrock-rose.vercel.app/compare) shows where another design does better, first.

## Evidence

Each result says how it was established. Live results come from QoreChain's diana testnet; local results come from Foundry and Go on a laptop.

| Result | How it was established | Record |
|---|---|---|
| **Public challenge.** Every ML-DSA key published. A and B lost 0.3 of 0.3 QOR; Bedrock's vault C lost its 0.05 QOR budget, then its LMS root retired the published key | On chain, re-read by `make verify-live` | [`challenge-live.json`](docs/results/challenge-live.json) |
| **Recovery drill.** An attacker holding the ML-DSA key queued payments to itself; one LMS-signed incident, delivered by an unrelated relayer, voided them and paid the user. 13/13 checks over 12 transactions | On chain | [`g3-live-drill.json`](docs/results/g3-live-drill.json) |
| **Cumulative cap.** One copied key, five periods, nobody responding. A period limit alone lost 0.10 QOR and keeps paying; Bedrock's 0.05 cap stopped there and refused every other route. 9/9 checks, then 8/8 for the response | On chain | [`g4-exposure-live.json`](docs/results/g4-exposure-live.json) |
| **LMS conformance.** RFC 8554 Test Cases 1 and 2 verify; 371 / 371 verdicts agree with Trail of Bits' independent lms-go | Matched an independent reference | [`fixtures/lmsgo/`](fixtures/lmsgo/) |
| **Continuity invariant.** 8 invariants, each over 1,920 random calls; 3 of 3 planted defects caught | Reproduced locally | [`test/invariants/`](contracts/evm/test/invariants/), [`mutants.json`](docs/results/mutants.json) |
| **Live checks.** Every recorded transaction, cited gas figure and challenge state re-read from diana, sending nothing | On chain | [`verify-live.json`](docs/results/verify-live.json) |

<details>
<summary><b>All results</b></summary>

| What | Result | Where |
|---|---|---|
| RFC 8554 conformance | Test Cases 1 and 2 verify (per level and full HSS); tampered inputs fail | `test/verify/LMSVectors.t.sol` |
| Independent oracle | Agrees with Trail of Bits' lms-go on the fixture set above (H5, H10, H15). A separate H20 set agrees too: 18 / 18, with a valid signature at the last of 2^20 leaves. The 2026-12-02 review adds 9,245 lms-go verdicts over all 20 parameter pairs, H25 included at its last leaf; those trees have lms-go's one-time signatures but random authentication paths, since a full H25 key takes hours to generate | `fixtures/lmsgo/vectors.json`, `tall.json`, `test/review/` |
| LMS verification gas (H10/W4) | 157k / 176k / 199k execution (min / mean / max, 32 signatures, local) | `docs/results/g1-lms-gas.json` |
| Planted defects | 3 of 3 caught (`make mutants`). Two fail the invariant campaign; "void grants stay binding" is caught only by the scenario tests | `docs/results/mutants.json` |
| Evidence scenarios | key compromise, family forgery, verifier outage, replay, root tampering, interrupted recovery, no reversal: all pass | `test/scenarios/Continuity.t.sol` |
| Four designs, three failures | Single ML-DSA key loses 20/20 QOR to one stolen key. An ML-DSA guardian contains a stolen key as well as Bedrock does, but loses 20/20 when the family is forgeable. OpenZeppelin's multi-signer (unmodified 5.6.1) with our verifiers: 1-of-2 loses 20/20 to one ML-DSA key; 2-of-2 and 2-of-3 lose 0 but need an LMS signature on every payout, and 2-of-2 freezes in an outage. Bedrock pays with ML-DSA alone, loses 2 (the budget) and recovers in every case | `docs/results/baselines.json` |
| Signer state safety | Lock, crash at every stage, concurrency, lost state, exhaustion. An independent review on 2026-12-02 found 9 defects, 7 of them ways to sign two messages with one leaf (rollback of one file, journal loss, another key's state, in-process concurrency). 8 are fixed with regression tests; full rollback stays a documented residual, pinned by a test. All pass under `-race` | [docs/signer-state.md](docs/signer-state.md#independent-review-2026-12-02) |
| SDK | 9 end-to-end tests on a local chain: real LMS signatures from the Go keystore, an incident delivered by an unrelated account through the CLI, the retired key refused, users paid. Read-only checks on diana. The packed package, and the published 0.1.0 installed from npm, work from an empty project (library, CLI and Solidity sources) | `sdk/`, `make sdk`, `make sdk-fresh`, `make sdk-registry` |
| Live on diana | LMS H10/W4 verification 248,285 gas and ML-DSA-87 through `pqcVerify` 230,352 gas, each in a real transaction | `docs/results/g1-g2-live.json` |
| Cumulative cap, live | Two vaults identical except the cap, one copied ML-DSA key, five periods, nobody responding. Period limit only: lost 0.10 QOR, 0.02 every period, and keeps paying. With Bedrock's 0.05 cap: lost 0.05, then every payout was refused, and so were an obligation, a delegation, a checkpoint, a raised policy and a disguised tightening by the same key. 9/9 checks. Then the response: one LMS signature installed a new ML-DSA key, the copied key was refused (also when it tried to reinstate itself), and the new key's budget returned only when both roots signed a checkpoint after the activation delay. On the uncapped vault, a user withdrew a full deposit while the copied key was still live, and the key could not reach it. 8/8 checks | `docs/results/g4-exposure-live.json`, `g4-exposure-response.json` (`pnpm exposure`) |
| Scoped EVM windows | 25 windows from the four roles, read from the chain. All 16 opened by the relayer, attacker and user are scoped to our contracts; the owner's 6 unscoped windows are the deployment sessions (a scoped window cannot create contracts) | `docs/results/windows-live.json` (`pnpm window history`) |
| `pqcVerify` behaviour change | Rivet's empty-message finding replayed read-only: `false` at block 10,654,790, `true` at 10,654,810 and today; a valid control is accepted and a tampered control rejected at every block | `docs/results/pqcverify-empty-message.json` (`pnpm empty-message`) |

</details>

<details>
<summary><b>The public challenge, transaction by transaction</b></summary>

Three vaults on diana with **every ML-DSA secret key published**, simulating an ML-DSA family failure in the open: a single-key vault (A), an ML-DSA-guardian vault (B), and a Bedrock vault (C) whose LMS key stays secret. Anyone can try to drain them. A and B should empty. C should lose at most its budget and then be locked against the published key by its recovery root.

We made the first attempt on 2026-12-01. A lost 0.3 of 0.3 QOR ([`0x8257272c…`](https://explore.qore.network/tx/0x8257272c42fbd5703fb0cbd8bd216be1a4a9890a00984275d36b7c6475bfecf8)) and B lost 0.3 of 0.3 ([`0x14e8e4f3…`](https://explore.qore.network/tx/0x14e8e4f3998c65d2ac4935e6afa94f5759151e5efb2909b6a8ac93957119a4f4)). C refused the full take (`ExposureExceeded`) and paid out only its 0.05 QOR budget ([`0x017d0dc2…`](https://explore.qore.network/tx/0x017d0dc2ea04b91ebc4a3da471fb485a4927039be2fa492f1d316899056f434a)). Its LMS root then retired the published key ([`0xd155bff3…`](https://explore.qore.network/tx/0xd155bff301ea9b0d05a2cc0af4f171942d85ee52abedaa0d5945b09e43b5f5be)), and the key has been refused since (`PrimaryUnavailable`). C still holds 0.25 QOR, and the claim is still open: [challenge/](challenge/README.md).

</details>

<details>
<summary><b>Live deployments and transactions on diana</b></summary>

**The drill (2026-12-01).**

| | Address or transaction | Gas |
|---|---|---|
| Bedrock Vault | [`0x0e1c072332178bdd904967b2d322747bad6d8e8e`](https://explore.qore.network/address/0x0e1c072332178bdd904967b2d322747bad6d8e8e) | 4,607,033 to deploy |
| ML-DSA-87 payout through `pqcVerify` | [`0x85783d84…`](https://explore.qore.network/tx/0x85783d849d3c6ccf46d1bf8c45ecd8d6eca16708137773ca04ac32dd101aebc4) | 341,595 |
| LMS-signed incident, submitted by an unrelated relayer | [`0x2977970d…`](https://explore.qore.network/tx/0x2977970d6a0be707af03695f39b96a5ddb26fd614dbb59f129722181aa70dd7d) | 302,729 |
| LMS-signed payout in Recovery mode, no `pqcVerify` | [`0xc9872316…`](https://explore.qore.network/tx/0xc9872316e95d2373277ebebeff25e09818a7250b997fa4346a403ee6a5b65c11) | 314,246 |
| User's pre-incident withdrawal, paid after the incident | [`0x5dcb1bff…`](https://explore.qore.network/tx/0x5dcb1bffbb0f91ca9388200b32591248c77ba0b3484d6eb8a1db11e1d05a9a32) | 43,173 |

Every other hash is in `docs/results/`. `pnpm manifest check` confirms the deployed code matches this source and the vault's own `manifest()`. This is the second live run. The first ran on code from before the QCAI Stage 1 fix, with the same outcome, and is kept in `docs/results/run-1/` ([why](docs/results/README.md#runs)).

**The cumulative cap (2026-12-02).** Two vaults, identical except the cap, with one ML-DSA-87 key that a test account holds a copy of. Five three-minute periods, then B's response.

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

</details>

## Build with Bedrock

```sh
npm install bedrock-continuity viem                  # SDK and CLI; also ships the Solidity sources
forge install Femtech-web/bedrock                    # or the contracts alone, for Foundry
```

A contract inherits `BedrockCore`, authorizes each action with `_authorize`, and charges its value to the signers' budgets with `_charge`. The [integration guide](docs/integration.md) has a complete example that compiles in a fresh project, and the rules that keep the guarantee intact.

The SDK and CLI prepare what each root must sign, check it offline before signing, deliver it through any account, and watch for incidents. `bedrock-continuity report <contract>` (Bedrock Check) says what can be established about a deployed contract's continuity, and how: read from the contract, recognized from its code, shown by recorded evidence, unknown, or unsupported. It never scores. See [sdk/README.md](sdk/README.md).

The parts:
- **Bedrock Verify**: an RFC 8554 verifier behind an ERC-7913 interface.
- **Bedrock Core**: two-root authority with continuity rules, inherited by any contract.
- **Bedrock SDK and CLI**: `bedrock-continuity` on npm, including Bedrock Check.
- **bedrock-lms**: a stateful Go keystore that never signs two messages with one leaf.
- **Bedrock Vault** and **Bedrock Directory**: two reference applications.

## Security review

Bedrock has not had a professional audit.
- **QCAI**, QoreChain's AI auditor, reviewed the contracts twice: 75/100, then 85/100 after one fix. Every finding has a response and a test in [docs/AUDIT.md](docs/AUDIT.md).
- **A separate AI-assisted review** (2026-12-02) tested the verifier against 9,245 lms-go verdicts, and the contracts against hostile verifiers, re-entry and a stolen recovery key. It found four informational issues and changed no contract code.
- **Bounded symbolic checks (Halmos).** These hold within their stated bounds: 7 of 7 core properties for one call, 1 of 1 vault property for one call, and 2 of 2 budget properties for one charge.
- **Open checks.** The multi-charge budget checks have no verdict. Several of their solver queries passed the 300-second limit, so they cannot end as a pass. The solc CHC model checker run has no result either. Both are recorded as incomplete, not proven.

Every check, its status and its bound are in [`review-2026-12-02.json`](docs/results/review-2026-12-02.json) and on the [verify page](https://bedrock-rose.vercel.app/verify#limits). AI usage is described in [AI_USAGE.md](AI_USAGE.md).

## Limits

- **The LMS key is the root of trust.** Whoever controls it, by stealing it or through a defect in our LMS verifier, gains full power after `DUAL_ACTIVATION_DELAY`. Keep it offline.
- **Consensus is out of scope.** QoreChain validators sign with ed25519; no application can survive a break there.
- **Network admission still depends on ML-DSA.** Every EVM sender on diana needs a registered ML-DSA-87 key and a hybrid-signed window. Bedrock's recovery is independent at the application level only.
- **The software LMS signer does not meet NIST SP 800-208**, which requires hardware for stateful keys. A full rollback of its directory cannot be detected.
- **Not audited.** QCAI, QoreChain's AI auditor, scored the contracts 75/100 and then 85/100 after the fix. Both reports and our responses are in [docs/AUDIT.md](docs/AUDIT.md), with a separate AI-assisted review of the verifier and contracts (2026-12-02: four informational findings, no code change). Neither AI review nor passing tests is an audit.

## Run it yourself

```sh
make verify        # RFC vectors via lms-go, 112 Foundry tests, signer tests under -race, tool typecheck, SDK on a local chain
make verify-live   # re-read every live claim from diana; sends nothing
make sdk-registry  # install the published SDK from npm into an empty project and use it against diana
```

Requirements: Foundry, Go ≥ 1.24, Node ≥ 20 with pnpm, Python 3. To run the drill live, see [docs/integration.md § Prove it](docs/integration.md#4-prove-it-the-drill).

## Repository

```
contracts/evm/src/verify     LMS, HSS, ERC-7913 adapters (LMSVerifier, MLDSAVerifier)
contracts/evm/src/core       BedrockCore, ExposureBudget, IBedrock
contracts/evm/src/examples   BedrockVault (value), BedrockDirectory (configuration)
contracts/evm/test           vectors, properties, core rules, scenarios, invariants, baselines, review
signer/                      bedrock-lms: lms-go adapter, stateful keystore, vector generators
tools/                       accounts, windows, deploy, drill, challenge, exposure, continuity manifest (TypeScript)
sdk/                         bedrock-continuity: SDK, CLI and Bedrock Check (TypeScript, on npm)
fixtures/                    RFC 8554 vectors (hash-pinned), lms-go corpora
docs/                        paper, guarantees, threat model, signer state, ADRs, integration, proposal, results
web/                         the site: challenge, drill, comparison, research, browser verification, QoreX vault page
.github/workflows/verify.yml make verify on a clean runner, started by hand
```

## Documents

- [Paper](docs/paper.md): the full argument, method and results
- [Guarantees](docs/guarantees.md): the Bedrock Continuity Invariant and its non-guarantees
- [Threat model](docs/threat-model.md): adversaries, the bypass checklist, network-level admission
- [Signer state](docs/signer-state.md): NIST SP 800-208, the software signer's limits, LMS vs SLH-DSA
- [ADRs](docs/adr/): the four design decisions
- [Integration](docs/integration.md): building on Bedrock Core
- [Native-diversity proposal](docs/native-diversity-proposal.md): suggestions for QoreChain's PQC layer
- [Audit record](docs/AUDIT.md) and [AI usage](AI_USAGE.md)

## Credits

- QoreChain's `build-before-qday` workshops: the window, registration and precompile patterns behind `tools/`.
- `@qorechain/sdk` and `@qorechain/evm`.
- Trail of Bits' [lms-go](https://github.com/trailofbits/lms-go): the independent oracle and the signer's LMS implementation.
- RFC 8554 (McGrew, Curcio, Fluhrer) for the scheme and its test vectors.
- Rivet, for finding the empty-message `pqcVerify` behaviour.
- forge-std, and OpenZeppelin Contracts 5.6.1 for baseline D (an unmodified subset, checksums in `contracts/evm/lib/openzeppelin-contracts/`).

## License

MIT. See [LICENSE](LICENSE).
