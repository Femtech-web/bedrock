# Proposal: signature-family diversity in QoreChain's native PQC layer

*Draft for discussion with the QoreChain developers. Written from building Bedrock on diana.*

QoreChain already gives every account a post-quantum identity. ML-DSA-87 keys are registered in x/pqc with proof of possession, EVM transactions are gated by hybrid-signed windows, and contracts verify ML-DSA through the `pqcVerify` precompile. Building Bedrock on top of that was straightforward. The workshops' patterns for windows, registration and precompile calls carried over directly.

Bedrock adds a second signature family at the application level. Three small protocol additions would let every QoreChain application have the same diversity without each one shipping its own verifier.

## 1. A hash-based verification precompile

- **What:** `hbsVerify(bytes key, bytes signature, bytes message) returns (bool)` for RFC 8554 LMS/HSS (SHA-256 and SHAKE256 parameter sets), and optionally SLH-DSA (FIPS 205).
- **Why:** Bedrock's Solidity verifier costs 157k–199k gas per LMS H10/W4 verification. A native implementation would cost a fraction of that. SLH-DSA categories 3 and 5 need SHA-512, which is impractical in EVM bytecode today.
- **Evidence available:** Bedrock's RFC 8554 vectors (`fixtures/rfc8554`) and its 371-case lms-go differential corpus (`fixtures/lmsgo`) can serve as the precompile's conformance suite.

## 2. A second registered algorithm in x/pqc

- **What:** let an account register a hash-based recovery key alongside its ML-DSA-87 key, under its own algorithm id.
- **Why:** today `MsgRotatePQCKey` and `MsgMigratePQCKey` are authorized by the current ML-DSA key. If that key, or the family, can no longer be trusted, rotation is authorized by exactly the thing that failed. A registered recovery key of a different family could authorize rotation instead.

## 3. Window admission with the recovery key

- **What:** allow `MsgOpenEVMWindow` to be authorized by the registered recovery key when the account's ML-DSA key is flagged as compromised.
- **Why:** Bedrock's recovery is independent at the application level only. Its relayer still needs ML-DSA-87 to be admitted. This change would make recovery independent at the network level too, for accounts that opt in.

## Interfaces, concretely

| Change | Interface | Compatibility |
|---|---|---|
| Precompile | `hbsVerify(bytes key, bytes signature, bytes message) returns (bool)`, beside `pqcVerify` (0x0a01) and `pqcKeyStatus` (0x0a02); the key's typecodes select the parameter set, and unsupported ones return `false` | Additive. Contracts using Bedrock's Solidity verifier keep working, and can switch through the ERC-7913 adapter |
| Registry | `MsgRegisterRecoveryKey { algorithm, public_key }` under a new algorithm id for `LMS_SHA256_M32_H10` / `LMOTS_SHA256_N32_W4` (and, later, SLH-DSA); `pqcKeyStatus` reports it | Opt-in per account; accounts without one are unchanged |
| Rotation | `MsgRotatePQCKey` may be authorized by the registered recovery key instead of the current ML-DSA key | The chain tracks the recovery key's next leaf per account and rejects lower ones, as Bedrock's contract does |
| Admission | `MsgOpenEVMWindow` may be authorized by the recovery key after the account declares its ML-DSA key compromised | Opt-in. It turns Bedrock's application-level recovery into one that is independent at the network level too |

Bedrock can provide the conformance evidence for the first row today:

- RFC 8554 Test Cases 1 and 2;
- the 371-case differential corpus against Trail of Bits' lms-go;
- the Solidity verifier's measured gas (157k–199k execution per H10/W4 signature; 248,285 gas for a full live transaction on diana);
- an SDK whose `actionHash` and `authorizationDigest` are checked against deployed contracts.

## What this would not change

Consensus signatures (ed25519) and validator keys are a separate question. They are out of scope here.

## Offer

Bedrock's contracts, vectors and keystore are MIT-licensed. We are happy to contribute the conformance vectors, review a precompile implementation against them, or adapt Bedrock Core to use a native precompile once one exists.
