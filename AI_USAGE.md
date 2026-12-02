# AI usage

Bedrock was built by Femtech-web with Claude (Anthropic) as a coding and research assistant.

## Workflow

1. **Research.** The assistant proposed candidate projects from the fest rules, QoreChain's docs and kits, and prior work. The developer chose Bedrock.
2. **Gates before building.** The developer approved three go/no-go gates:
   - the LMS verifier against independent vectors, with its gas;
   - both signature families verifying in real diana transactions;
   - a live incident drill.

   The developer also set the evidence rule: report real results, including failures, and label every simulated compromise as simulation.
3. **Build.** The assistant wrote code and tests under that direction. Each result was then checked by something other than the assistant (below).
4. **AI review of AI-written code.** QoreChain's QCAI auditor reviewed the contracts. The assistant checked each of its five findings against the code. One led to a real fix, and every finding is now pinned by a test. QCAI's second review, of the fixed code, scored 85/100 (up from 75) and raised the same five findings ([docs/AUDIT.md](docs/AUDIT.md)).
5. **Live again.** The fix changed the bytecode, so the deployment, drill and public challenge were run again on diana. The earlier runs are kept in `docs/results/`.

## What the assistant did

- Researched the fest, QoreChain's PQC stack, prior art and competing entries, and drafted the project choice for human review.
- Wrote most of the code under direction: the Solidity verifier and Core, the Go keystore, the TypeScript operator tooling, and the tests.
- Ran the live deployments, drills and challenge on diana with test accounts.
- Triaged the QCAI findings and drafted the responses.
- Drafted the documentation.

## What the developer did

- Chose the project and set its scope, gates and evidence rules.
- Set the safety rules:
  - compromise is simulated only on designated test accounts;
  - no real credentials are published;
  - anything found on shared infrastructure is disclosed privately;
  - the recovery key's entropy is independent of the wallet.
- Handled registration, faucet funding and the QCAI audits in QoreChain's dashboard.
- Decides what is published and commits the work.

## How the output was checked

AI-written code was not trusted on its own. The project relies on checks that do not depend on the assistant being right:

- **External test data.** The verifier is tested against RFC 8554's published vectors and against Trail of Bits' lms-go as an independent oracle. The test-only signer is checked by reproducing the RFC's published key from its published seed.
- **Planted bugs.** `make mutants` applies three deliberate defects and reruns the suite; each is caught ([docs/results/mutants.json](docs/results/mutants.json)).
- **Live runs.** Live results on diana are recorded with transaction hashes so anyone can check them.
- **Defects found and fixed during the build.** Each is recorded in [docs/AUDIT.md](docs/AUDIT.md):
  - an integer overflow in HSS parsing;
  - a liveness flaw in the signer's outstanding window, where crashes could block it;
  - a restore rule that left the signer unable to sign;
  - a primary-verifier check that read only the first 4 bytes of the 32-byte ERC-7913 answer, found by following QCAI's finding F3.
- **Safety checks that refuse.** The assistant reused a recovery key on a second deployment. The keystore refused to sign rather than risk reusing a leaf, so the mistake cost one aborted run and no keys. The deploy tools now refuse a used key too ([docs/results/README.md](docs/results/README.md#runs)).
- **Human decisions.** Scope and claims were set by the developer. Simulated compromise is always labelled as simulation.
