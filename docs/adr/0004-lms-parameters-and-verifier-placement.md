# ADR 0004: LMS H10/W4, verified by a compiled-in library

Status: accepted, 2026-12-01

## Decision

- Parameter set `LMS_SHA256_M32_H10` / `LMOTS_SHA256_N32_W4`: 1,024 leaves, 2,508-byte signatures, 157k–199k execution gas measured over 32 signatures.
  - W8 is 6–8 times more expensive to verify.
  - W2 is cheaper to execute, but its signatures are 1.8 times larger.
  - H15 costs about 3k more gas per verification but needs much longer signing.
- The recovery verifier is the `LMS` library linked into `BedrockCore`, not an address in storage. Nobody can swap it at runtime. The `LMSVerifier` contract exposes the same code through ERC-7913 for other projects.
- The primary root is an ERC-7913 signer (verifier address + key). On QoreChain that is `MLDSAVerifier` over `pqcVerify`. Keys travel in calldata and are checked against stored hashes, so the 2,592-byte ML-DSA key is never read from storage.

## Consequences

- Supporting a different recovery scheme, such as SLH-DSA, means a new contract version, not a configuration change. This is intentional: the recovery path is the one that must not be reconfigurable by whoever holds the primary.
