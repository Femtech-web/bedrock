# QCAI audit scope

**What to paste into QCAI:** `qcai-input.sol`, one file that compiles on its own and covers all of `contracts/evm/src` except the deliberately weak comparison designs in `src/baselines`. Use the setting **Ethereum (EVM/Solidity)** in both stages so the reports compare. `make audit-bundle` regenerates it.

The per-contract files below are the same code split for reading:

| File | Contains | Focus |
|---|---|---|
| `flattened/BedrockVault.flat.sol` | BedrockVault, BedrockCore, ExposureBudget, IBedrock, LMS, VerifyStatus, interfaces | authority rules, budget accounting, epoch invalidation, user-state isolation, reentrancy |
| `flattened/BedrockDirectory.flat.sol` | BedrockDirectory + Core | delayed and dual updates across incidents |
| `flattened/LMSVerifier.flat.sol` | LMS (RFC 8554) verifier + ERC-7913 adapter | parsing exactness, assembly memory safety, precompile failure handling |
| `flattened/MLDSAVerifier.flat.sol` | ERC-7913 adapter over pqcVerify (0x0a01) | return-data handling, length checks |

Context for the reviewer:

- Intended guarantees: [../guarantees.md](../guarantees.md).
- Threat model and bypass checklist: [../threat-model.md](../threat-model.md).
- Known non-guarantees: consensus, network admission, recovery-root compromise (key theft, or a defect in the LMS verifier), software signer rollback.
- Tests: `make verify`; 112 Foundry tests including invariants and the 2026-12-02 review's 35, plus independent RFC 8554 and lms-go vectors. The review's symbolic checks run separately with Halmos and solc's CHC engine (commands in `test/review/symbolic/`).
