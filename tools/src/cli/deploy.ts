/**
 * pnpm contracts:deploy   deploy MLDSAVerifier, LMSVerifier and BedrockVault to diana
 *               as the owner, then measure G1/G2 live: an LMS verification
 *               (public H10/W4 fixture signature) and an ML-DSA-87 verification
 *               through pqcVerify, each in a real transaction.
 *
 * Needs: owner registered (pnpm window register owner) and an unscoped window
 * (pnpm window open owner --txs 6 --gas 7000000).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { keccak256, toHex, type Address, type Hex } from "viem";
import { account } from "../lib/accounts.js";
import {
  DEPLOYMENT,
  FIXTURES,
  RESULTS,
  artifact,
  primarySign,
  publicClient,
  recoveryLeavesUsed,
  recoveryPublicKey,
  writeJson,
} from "../lib/bedrock.js";
import { call, deploy } from "../lib/tx.js";

const POLICY = { periodLimit: 200_000_000_000_000_000n, cap: 500_000_000_000_000_000n, periodLength: 86_400n };
const DUAL_ACTIVATION_DELAY = 300n;
const WITHDRAWAL_DELAY = 120n;
const OBLIGATION_DELAY = 900n;

// The keystore counts unlanded leaves against one contract's recoveryNextLeaf,
// so every deployment gets its own recovery key.
if (recoveryLeavesUsed() !== 0) throw new Error("this recovery key has signed before; create a fresh one with bedrock-lms keygen");

const owner = account("owner");
console.log(`owner ${owner.evm}`);

const mldsa = artifact("MLDSAVerifier");
const lmsv = artifact("LMSVerifier");
const vaultArt = artifact("BedrockVault");

const dMldsa = await deploy("owner", "deploy MLDSAVerifier", mldsa.abi, mldsa.bytecode);
const dLms = await deploy("owner", "deploy LMSVerifier", lmsv.abi, lmsv.bytecode);
const recoveryKey = recoveryPublicKey();
const dVault = await deploy("owner", "deploy BedrockVault", vaultArt.abi, vaultArt.bytecode, [
  dMldsa.address,
  toHex(owner.pqc.publicKey),
  owner.evm as Address,
  recoveryKey,
  POLICY,
  DUAL_ACTIVATION_DELAY,
  WITHDRAWAL_DELAY,
  OBLIGATION_DELAY,
]);

// G1 live: an LMS H10/W4 verification on diana, using a public fixture signature
// (never a leaf of the real recovery key).
const fixtures = JSON.parse(
  readFileSync(resolve(FIXTURES, "lmsgo/gas.json"), "utf8"),
) as { sets: { lmsType: number; otsType: number; publicKey: Hex; digests: Hex[]; signatures: Hex[] }[] };
const h10w4 = fixtures.sets.find((s) => s.lmsType === 6 && s.otsType === 3)!;
const lmsArgs = [h10w4.publicKey, h10w4.digests[0]!, h10w4.signatures[0]!] as const;
const lmsResult = await publicClient.readContract({ address: dLms.address, abi: lmsv.abi, functionName: "verify", args: lmsArgs });
const lmsTx = await call("owner", "LMS H10/W4 verify (tx)", dLms.address, lmsv.abi, "verify", lmsArgs);

// G2 live: ML-DSA-87 signature from the SDK, verified by pqcVerify through the adapter.
const digest = keccak256(toHex("bedrock g2 live check"));
const sig = primarySign(owner, digest);
const mArgs = [toHex(owner.pqc.publicKey), digest, sig] as const;
const mResult = await publicClient.readContract({ address: dMldsa.address, abi: mldsa.abi, functionName: "verify", args: mArgs });
const tampered = await publicClient.readContract({
  address: dMldsa.address,
  abi: mldsa.abi,
  functionName: "verify",
  args: [mArgs[0], keccak256(toHex("other")), sig],
});
const mTx = await call("owner", "ML-DSA-87 verify via pqcVerify (tx)", dMldsa.address, mldsa.abi, "verify", mArgs);

const manifest = await publicClient.readContract({ address: dVault.address, abi: vaultArt.abi, functionName: "manifest" });

writeJson(DEPLOYMENT, {
  network: "qorechain-diana (EVM chain id 9800)",
  deployedAt: new Date().toISOString(),
  owner: owner.evm,
  MLDSAVerifier: dMldsa.address,
  LMSVerifier: dLms.address,
  BedrockVault: dVault.address,
  recoveryKey,
  recoveryKeyHash: keccak256(recoveryKey),
  primaryKeyHash: keccak256(toHex(owner.pqc.publicKey)),
  policy: POLICY,
  dualActivationDelay: DUAL_ACTIVATION_DELAY,
  withdrawalDelay: WITHDRAWAL_DELAY,
  obligationDelay: OBLIGATION_DELAY,
  transactions: [dMldsa, dLms, dVault],
});
writeJson(resolve(RESULTS, "g1-g2-live.json"), {
  network: "qorechain-diana",
  measuredAt: new Date().toISOString(),
  lms: {
    parameterSet: "LMS_SHA256_M32_H10 / LMOTS_SHA256_N32_W4",
    source: "fixtures/lmsgo/gas.json sets[H10/W4].signatures[0] (lms-go)",
    ethCallResult: lmsResult,
    tx: lmsTx,
  },
  mldsa: {
    parameterSet: "ML-DSA-87 via pqcVerify (0x0a01) through MLDSAVerifier",
    signer: "@qorechain/sdk pqcSign, owner key registered in x/pqc",
    ethCallValid: mResult,
    ethCallTampered: tampered,
    tx: mTx,
  },
  enrollment: "BedrockVault constructor read pqcKeyStatus(owner) and required a proven ML-DSA-87 key equal to the primary key",
  manifest,
});
console.log(`vault ${dVault.address}; LMS verify ${lmsResult}; ML-DSA verify ${mResult}, tampered ${tampered}`);
