# bedrock-continuity

TypeScript SDK and CLI for contracts built on [Bedrock](https://github.com/Femtech-web/bedrock). A Bedrock contract has two authority roots from independent signature families: an ML-DSA-87 key for daily use (through QoreChain's `pqcVerify`) and an RFC 8554 LMS key for recovery.

The package covers inspecting a contract, preparing what each root must sign, checking those instructions offline, delivering them through any account, and watching for incidents. It also ships the Solidity sources.

It never holds the LMS private key. Recovery signatures come from the stateful `bedrock-lms` keystore (Go, in the same repository), ideally on an offline machine. The SDK carries digests to that keystore and signatures back.

- Version 0.1.0, for `bedrock-core/0.1.0` contracts.
- Networks: QoreChain testnet (diana, EVM chain 9800). It also works on any EVM chain for local testing with a mock primary verifier.
- Not audited. The contracts have had two automated QCAI reviews and an AI-assisted review with symbolic checks, and the signer an AI-assisted review; none is a professional audit. See [docs/AUDIT.md](https://github.com/Femtech-web/bedrock/blob/main/docs/AUDIT.md).

## Install

Not yet published to npm. Until it is, build the package from the repository and install the tarball:

```sh
git clone https://github.com/Femtech-web/bedrock && cd bedrock/sdk
pnpm install && pnpm pack        # builds dist/ and bundles the Solidity sources
cd /path/to/your-project && npm install /path/to/bedrock/sdk/bedrock-continuity-0.1.0.tgz viem
```

[`scripts/fresh-project.sh`](scripts/fresh-project.sh) does exactly this in an empty project outside the repository, then uses the library, the CLI and the Solidity sources against diana (read-only). Once the package is published, `npm install bedrock-continuity viem` will replace the first three lines.

To use the Solidity sources from the package (Hardhat, or Foundry with `node_modules`):

```solidity
import {BedrockCore} from "bedrock-continuity/contracts/core/BedrockCore.sol";
```

Foundry users can instead run `forge install Femtech-web/bedrock` and add the remapping `bedrock/=lib/bedrock/contracts/evm/src/` ([integration guide](https://github.com/Femtech-web/bedrock/blob/main/docs/integration.md)).

## Read a contract

```ts
import { createPublicClient, http, formatEther } from "viem";
import { createVault, diana } from "bedrock-continuity";

const client = createPublicClient({ chain: diana, transport: http() });
const vault = createVault({ client, address: "0x0e1c072332178bdd904967b2d322747bad6d8e8e" }); // the drill vault

const m = await vault.manifest();
m.mode;              // "Recovery": its ML-DSA root was retired by an LMS-signed incident
m.epoch;             // 1n
m.recoveryNextLeaf;  // the LMS leaf the contract will accept next
m.primaryAvailable;  // what the primary may still commit alone (period limit and cumulative cap)
m.recoveryAvailable;

await vault.totals();                          // balance, deposits, pending withdrawals, reserved, treasury
await vault.withdrawals({ owner: "0x…" });     // a user's withdrawal requests
await vault.obligations();                     // each with `binding` and `void` (voided by an incident)
```

`createBedrock` gives the same core surface for any contract that inherits `BedrockCore`. `createVault` adds the reference vault's user state.

## Prepare, check, sign, submit

Every privileged call is an `Operation`. `prepare` reads the live epoch and nonces and computes the digest locally. It checks that digest against the contract's own `authorizationDigest` before returning an `Instruction`, which is plain JSON.

```ts
import { reason } from "bedrock-continuity";

const ins = await vault.prepare(
  { type: "declareIncident", reason: reason("ML-DSA verifier failure") },
  { signers: "recovery", ttlSeconds: 1800 },
);
```

On the signing machine, `checkInstruction(ins)` recomputes the action and the digest from the operation itself, without network. It throws if anything was altered, and returns a plain-language summary, so the signer never signs a digest it was merely handed. Then sign with the keystore:

```sh
bedrock-continuity check incident.json
bedrock-lms sign --dir <keystore> --digest <ins.digest> --chain-high-water <ins.recoveryNextLeaf> > sig.json
```

Anyone can deliver the result. The authority is the signatures, not the sender, so an unrelated relayer works:

```ts
const result = await vault.submit(ins, { recoveryKey, recoverySignature }, relayerWallet);
// { ok: true, hash, blockNumber, gasUsed }
// or { ok: false, stage: "stale" | "simulation" | "reverted", error: { name, explanation } }
```

`submit` re-checks the instruction and confirms the epoch and nonces have not moved. It simulates the call before sending, and returns contract errors by name with an explanation, for example `PrimaryUnavailable`, `ExposureExceeded` or `RecoveryLeafUsed`. On QoreChain the sending account needs an open EVM window; QoreX opens one when you approve a transaction.

Supported operations: `declareIncident` (with or without a successor primary), `rotateRecoveryKey`, `tightenPolicy`, `setPolicy`, `checkpoint`, and the vault's `payout`, `scheduleObligation` and `delegate`. `actionHash` and `authorizationDigest` are exported for contracts with their own actions. The digest is EIP-712 typed data with the domain `("Bedrock", "1", chainId, contract)`.

## Users

User functions need no authority, and `vault.userCalls` returns ready transaction requests that any wallet can send:

```ts
const tx = vault.userCalls.deposit(parseEther("0.01"));   // { to, data, value }
await window.qorex.evm.request({ method: "eth_sendTransaction", params: [{ from, ...tx, value: toHex(tx.value) }] });
```

## Watch

```ts
const stop = vault.watch({
  transition: (before, after) => alert(`${before.mode} → ${after.mode}, epoch ${after.epoch}`),
  event: (e) => console.log(e.name, e.args),
});
```

`history({ fromBlock })` fetches events in 10,000-block ranges, diana's `eth_getLogs` limit.

## Check published evidence

```ts
import { checkReceipts, recordedTransactions, codeHash } from "bedrock-continuity";
const results = await checkReceipts(client, recordedTransactions(json)); // status, gas and block against the record
```

## Check a contract

`inspectContinuity` (CLI: `report`) says what can be established about one contract's continuity, and how. It never scores. Each property carries its basis:

| Basis | Meaning |
|---|---|
| `read` | returned by the contract's own view functions; says nothing about what its code does |
| `recognized` | the runtime code is an unmodified build of the published source (immutables zeroed), so its tests and reviews apply |
| `evidence` | recorded transactions in a results file you supplied, re-read from the chain and matched |
| `unknown` | cannot be established from the chain and the evidence supplied |
| `unsupported` | Bedrock does not provide it (a failure of the hash family; stopping a stolen recovery key) |

```ts
import { inspectContinuity } from "bedrock-continuity";
const r = await inspectContinuity(client, "0x…", { evidence: [{ name: "drill.json", json }] });
r.recognizedAs;  // "BedrockVault (bedrock-core/0.1.0)", or null
r.properties;    // [{ property: "family diversity", value: "lattice primary, hash-based recovery", basis: "recognized" }, …]
```

A contract that inherits `BedrockCore` with its own functions is not a published build, so its interface and state are `read` and its semantics `unknown`: whether every value path goes through `_authorize` cannot be read from the chain. A contract without `manifest()` gets a single `unknown`.

## CLI

```
bedrock-continuity inspect  <contract> [--vault]
bedrock-continuity history  <contract> --from <block>
bedrock-continuity prepare  <contract> incident --reason "…" --signers recovery --out incident.json
bedrock-continuity check    incident.json
bedrock-continuity submit   incident.json --recovery-key @pub.json --recovery-signature @sig.json [--dry-run]
bedrock-continuity receipts docs/results/g3-live-drill.json
bedrock-continuity report   <contract> [--evidence results.json]...
```

`submit` reads the sending account's key from `BEDROCK_SUBMITTER_KEY`, never from a flag. `--rpc` selects another network (default: diana).

## Tests

- `pnpm test` runs the full cycle on a local anvil chain, about 6 s. It deploys a vault with a mock primary verifier and a throwaway LMS keystore signed by the repository's Go signer. It then checks:
  - action hashes and digests against the contract's own;
  - a primary payout within budget, and a refusal beyond it;
  - that tampered instructions fail the offline check;
  - a user deposit and withdrawal request;
  - an LMS-signed incident delivered by an unrelated account through the CLI;
  - refusal of the retired primary;
  - the user's withdrawal paying out after the incident;
  - a recovery payout, a refused signature replay, and the event history.
- `pnpm test:live` runs read-only checks on diana, against the drill vault, its recorded receipts, and challenge vault C.

## License

MIT
