# Building on Bedrock

Bedrock has three parts:

- **Bedrock Verify**: an RFC 8554 LMS verifier with an ERC-7913 adapter.
- **Bedrock Core**: the two-root authority with continuity rules.
- **Bedrock Drill**: the operator tooling that demonstrates an application can recover.

You can use Verify on its own, or inherit Core and get the whole continuity guarantee.

## 0. Install

In a Foundry project:

```sh
forge install Femtech-web/bedrock
echo 'bedrock/=lib/bedrock/contracts/evm/src/' >> remappings.txt
```

The imports below then resolve; the Treasury example in section 2 compiles in a fresh `forge init` project.

For TypeScript, the SDK and CLI are one package, `bedrock-continuity` ([sdk/README.md](../sdk/README.md)); it also ships the Solidity sources under `bedrock-continuity/contracts/`. It is on npm:

```sh
npm install bedrock-continuity viem
```

## 1. Verify only: an LMS signature check

```solidity
import {LMS} from "bedrock/verify/LMS.sol";
import {VerifyStatus} from "bedrock/verify/VerifyStatus.sol";

VerifyStatus s = LMS.verify(publicKey, abi.encodePacked(digest), signature);
require(s == VerifyStatus.Valid);
```

Or call a deployed `LMSVerifier` through ERC-7913: `verify(key, hash, signature)` returns `0x024ad318` when the signature is valid.

The verifier is stateless. It accepts a valid signature on any leaf, including one used before. If your contract accepts LMS signatures, it must track leaves itself (Core does).

## 2. Core: continuity for your own application

Inherit `BedrockCore`, then follow three rules for every privileged function:

1. **Hash the action** with its own typehash and every parameter that matters.
2. **Call `_authorize(action, auth)`**. It returns which roots signed (`Primary`, `Recovery` or `Both`). Decide whether that set is enough for this function.
3. **Charge any value the action commits** with `_charge(signers, amount)`. Single-root commitments are bounded; dual ones are not.

For anything that should take effect later, stamp it with `epoch` and a `readyAt`, and check it with `_isEstablished(epoch, readyAt)` when it is used. An incident then voids it automatically if it had not matured.

```solidity
import {BedrockCore} from "bedrock/core/BedrockCore.sol";
import {ExposureBudget} from "bedrock/core/ExposureBudget.sol";

contract Treasury is BedrockCore {
    bytes32 constant GRANT =
        keccak256("Grant(address to,uint256 amount)");

    constructor(
        address mldsaVerifier,
        bytes memory mldsaKey,
        address owner,
        bytes memory lmsKey
    )
        BedrockCore(
            mldsaVerifier,
            mldsaKey,
            owner,
            lmsKey,
            ExposureBudget.Policy(1 ether, 5 ether, 1 days),
            2 days
        )
    {}

    function grant(
        address to,
        uint256 amount,
        Authorization calldata auth
    ) external {
        Signers signers =
            _authorize(keccak256(abi.encode(GRANT, to, amount)), auth);
        _charge(signers, amount);
        (bool ok,) = to.call{value: amount}("");
        require(ok);
    }
}
```

Two complete references live in `contracts/evm/src/examples`:

| Example | Context | Uses |
|---|---|---|
| `BedrockVault` | treasury with user deposits, withdrawal requests, obligations and delegations | `_authorize`, `_charge`, `_isEstablished`, epoch-stamped delegations |
| `BedrockDirectory` | name → value registry; configuration, not value | `_authorize`, delayed single-root updates, immediate dual updates |

### Rules that keep the guarantee intact

- Every path that moves value or creates authority must go through `_authorize`. A path that bypasses it is outside the bound.
- Never give users' own state an authority path. In Bedrock Vault, user balances and withdrawal requests take no authorization at all.
- Do not override `_checkRecovery` or `_isRecoveryKey`. They are virtual only for the same-family baseline in `src/baselines`; overriding them gives up the second family.
- Size `cap` to what you could lose before the recovery root acts, assuming nobody is watching.

## 3. Signing

| Root | Signer | What it signs |
|---|---|---|
| Primary | `@qorechain/sdk` `pqcSign(secretKey, digest)` with the key registered in x/pqc | the 32-byte digest from `authorizationDigest(signers, action, deadline)` |
| Recovery | `bedrock-lms sign --digest <digest> --chain-high-water <recoveryNextLeaf>` | the same digest |

The SDK separates the steps so the recovery key can stay offline:

1. **Prepare** (online, no keys): `prepare(operation, { signers })` reads the live epoch, nonces and next leaf, and checks its locally computed digest against the contract's `authorizationDigest`. The result is a JSON instruction.
2. **Check and sign** (offline): `bedrock-continuity check instruction.json` recomputes the action and digest from the operation itself and prints what will be signed. Then `bedrock-lms sign` signs it with the keystore.
3. **Submit** (online, any account): `submit` checks the instruction is still current, simulates, and sends. The sender needs no authority; on QoreChain it needs an open EVM window.

`tools/src/lib/bedrock.ts` (`authorize`) does all three in one process for the operator's drill, reading the live nonces and leaf from the chain.

## 4. Prove it: the drill

```sh
make accounts                       # roles, balances, PQC keys, windows
cd tools
pnpm window register owner          # once per role
pnpm window open owner --txs 6 --gas 7000000
pnpm contracts:deploy               # G1/G2 live measurements
pnpm manifest write && pnpm manifest check
pnpm drill                          # G3: compromise, incident, recovery, preserved state
```

Every run writes its transaction hashes, gas and checks to `docs/results/`.

## 5. Check a deployment

```sh
bedrock-continuity report <contract> --evidence docs/results/g3-live-drill.json
```

`report` (Bedrock Check) reads one contract and labels each property with how it was established: `read` from the contract's view functions, `recognized` because the runtime code is an unmodified build of the published `BedrockVault` or `BedrockDirectory` (immutables zeroed), `evidence` when a results file you pass re-reads and matches, `unknown`, or `unsupported`. It never scores. Your own contract that inherits `BedrockCore` is not a published build: its interface and state are `read`, and its semantics `unknown`, because whether every value path goes through `_authorize` cannot be read from the chain. Your tests and reviews have to establish that.
