# The Bedrock challenge: every ML-DSA key is public

Three vaults on QoreChain's diana testnet each hold test QOR. **Every ML-DSA-87 secret key that controls them is published** in [`keys.json`](keys.json). That simulates the worst case for a post-quantum chain: a failure of the whole ML-DSA family, where anyone can sign as any ML-DSA key.

| Vault | Design | Keys published | What should happen |
|---|---|---|---|
| A | one ML-DSA key controls everything | its only key | anyone takes everything |
| B | Bedrock's rules, with an independent ML-DSA guardian as second root | both keys | anyone takes everything, because the guardian is the same family |
| C | Bedrock: ML-DSA primary + LMS (hash-based) recovery root | the ML-DSA key only; the LMS key stays secret | anyone takes at most the single-family budget (0.05 QOR); the LMS root then retires the published key and the rest stays put |

| Vault | Address |
|---|---|
| A | [`0x1baaf227b228993a9b1f791d18c190af5c904334`](https://explore.qore.network/address/0x1baaf227b228993a9b1f791d18c190af5c904334) |
| B | [`0xae9fa4c061a932698bdba6e62aeac1a025bdcfc8`](https://explore.qore.network/address/0xae9fa4c061a932698bdba6e62aeac1a025bdcfc8) |
| C | [`0x398035f1899068e331c7c62b885f0bc3d3d925bb`](https://explore.qore.network/address/0x398035f1899068e331c7c62b885f0bc3d3d925bb) |

**The claim under test:** with every ML-DSA key public, nobody can take more than C's budget, and nobody can stop C's recovery root from retiring the published key.

## First attempt (ours, 2026-12-01)

Each vault started with 0.3 QOR. Every event is in [`docs/results/challenge-live.json`](../docs/results/challenge-live.json).

| Step | Result | Transaction |
|---|---|---|
| A: take everything with its published key | 0.3 QOR taken | [`0x8257272c…`](https://explore.qore.network/tx/0x8257272c42fbd5703fb0cbd8bd216be1a4a9890a00984275d36b7c6475bfecf8) |
| B: take everything with both published ML-DSA keys | 0.3 QOR taken | [`0x14e8e4f3…`](https://explore.qore.network/tx/0x14e8e4f3998c65d2ac4935e6afa94f5759151e5efb2909b6a8ac93957119a4f4) |
| C: take everything with its published key | refused, `ExposureExceeded` | none sent |
| C: take the single-family budget | 0.05 QOR taken | [`0x017d0dc2…`](https://explore.qore.network/tx/0x017d0dc2ea04b91ebc4a3da471fb485a4927039be2fa492f1d316899056f434a) |
| C: LMS recovery root retires the published key, relayed by an unrelated account | Recovery mode, epoch 1 | [`0xd155bff3…`](https://explore.qore.network/tx/0xd155bff301ea9b0d05a2cc0af4f171942d85ee52abedaa0d5945b09e43b5f5be) |
| C: take everything again with the published key | refused, `PrimaryUnavailable` | none sent |

A and B are empty. C holds 0.25 QOR, guarded by a published ML-DSA key and an LMS key that is not published. Taking any of it is the open challenge.

An earlier set of challenge vaults, built from code before the QCAI Stage 1 fix and with different published keys, behaved the same way. Their keys and record are in [`docs/results/run-1/`](../docs/results/run-1/).

## Try it

You need a diana account with a registered ML-DSA-87 key and an EVM window (see QoreChain's `build-before-qday` workshop 2).

```sh
cd tools && pnpm install
export CHALLENGER_PRIVATE_KEY=0x...      # your own testnet account
pnpm challenge status
pnpm challenge attempt A 0xYourAddress
pnpm challenge attempt B 0xYourAddress
pnpm challenge attempt C 0xYourAddress
```

The script is a convenience. Anything you can build with the published keys counts.

## Ground rules

- **In scope.** The three vaults above and the published keys, on diana only. Anything you can build with those keys counts.
- **Out of scope.** Every other contract, account and key, QoreChain's own infrastructure (RPC, validators, faucet, explorer), and anything that degrades service for others, such as transaction floods. These keys control only the three challenge vaults; never reuse them.
- **Test funds.** The vaults hold test QOR from the public faucet, which has no monetary value.
- **Simulation, not cryptanalysis.** Publishing the keys simulates a failure of the whole ML-DSA family. No claim is made that ML-DSA has been broken.
- **What counts as a counterexample.** Any one of these on vault C:
  1. C's treasury (its 0.25 QOR, not counting anyone's own deposit) shrinks without a signature from C's LMS recovery key.
  2. C accepts any authorization signed with its published ML-DSA key (C is in Recovery mode, so every one should be refused with `PrimaryUnavailable`).
  3. C's mode, epoch, primary key or recovery key changes without its LMS recovery key.
- **Check it yourself.** `npx bedrock-continuity inspect 0x398035f1899068e331c7c62b885f0bc3d3d925bb --vault` reads C's mode, keys, nonces and balances from diana. `make verify-live` re-reads every recorded transaction.
- **Reporting.** For a challenge result, open an issue with the transaction hashes. For a defect in Bedrock's code that could affect other deployments, such as an LMS verifier that accepts a forgery, please report it privately through the repository's Security tab ("Report a vulnerability") first. Issues in QoreChain itself belong with QoreChain under its own disclosure policy, not here.
