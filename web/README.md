# Bedrock site

The static site for Bedrock: the public challenge, the incident drill, the four-design comparison, the invariant, an in-browser run of `make verify-live`, and the drill vault to use with QoreX.

- **Records at build time.** `scripts/sync-data.mjs` derives `data/*.json` from `docs/results/`, `deployments/diana/`, `challenge/keys.json` (public keys only), the README, `docs/guarantees.md`, `docs/integration.md` and `docs/AUDIT.md`. Pages import only `data/`, so the site cannot state a result the repository does not record. `pnpm check-data` fails if `data/` is out of date.
- **Chain state in the browser.** Live balances, modes, receipts and the refusal probe are read-only JSON-RPC calls from the visitor's browser to `https://evm-testnet.qore.host`. There is no backend.
- **Using the vault.** `/use` finds QoreX through EIP-6963 (`network.qore.qorex`, falling back to `window.qorex.evm`) and asks it to send `deposit`, `requestWithdrawal` and `claimWithdrawal` to the drill vault. The visitor approves each one in QoreX; the site holds no keys. It never targets the challenge vaults, whose balances `make verify-live` checks.
- **The verifier.** `components/VerifyRunner.tsx` is a port of `scripts/validation/verify-live.py` with the same checks, names and rules; the plan it runs (`data/verify-plan.json`) is built by the same parsing of the docs.

```sh
pnpm install
pnpm sync-data    # after any change to the records or docs
pnpm dev          # http://localhost:3000
pnpm build        # static export to out/
```

From the repository root, `make web` checks `data/`, typechecks and builds.

**Deploying.** Any static host works. On Vercel: root directory `web`, framework Next.js, default build command. `vercel.json` sets the security headers and a Content-Security-Policy that allows connections only to diana's RPC.
