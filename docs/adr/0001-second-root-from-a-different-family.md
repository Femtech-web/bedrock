# ADR 0001: The second authority root comes from a different signature family

Status: accepted, 2026-12-01

## Context

QoreChain's x/pqc registers one signature algorithm, ML-DSA-87 (algorithm 1). Every account key, every key rotation (`MsgRotatePQCKey`, signed by the old key) and every contract that calls `pqcVerify` depends on that one family. A second ML-DSA key adds redundancy against losing one key. It adds nothing against a problem with ML-DSA itself, or with the verifier that checks it.

## Decision

Bedrock's recovery root is an RFC 8554 LMS key. LMS's security rests only on SHA-256. Its verifier is compiled into the application and uses only the SHA-256 precompile (0x02). The primary root stays ML-DSA-87 through `pqcVerify`, so applications keep the chain's native post-quantum signatures for daily use.

## Consequences

- Against single-key compromise, Bedrock is no better than an independent ML-DSA guardian (baseline B). We say so.
- Against family or verifier failure, it was the only design of the first three compared that keeps control. A later comparison added OpenZeppelin's multi-signer (baseline D). Requiring both families on every payout loses nothing, at the cost of an LMS signature per payout. Among designs that pay with ML-DSA alone, Bedrock is still the only one that bounds the loss (docs/results/baselines.json).
- The recovery signer is stateful, which brings the costs in [signer-state.md](../signer-state.md).
