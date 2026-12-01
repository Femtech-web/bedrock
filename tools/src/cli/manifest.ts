/**
 * pnpm manifest write   derive deployments/diana/manifest.json from the deployment
 * pnpm manifest check   verify every claim in it against diana: deployed code
 *                       (immutables masked) and the contract's own manifest()
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { keccak256, zeroAddress, zeroHash, type Address, type Hex } from "viem";
import { DEPLOYMENT, ROOT, artifact, publicClient, readDeployment, writeJson } from "../lib/bedrock.js";

const MANIFEST = resolve(DEPLOYMENT, "../manifest.json");

function codeHash(code: Hex, contract: string): Hex {
  const file = resolve(ROOT, `contracts/evm/out/${contract}.sol/${contract}.json`);
  const refs = (JSON.parse(readFileSync(file, "utf8")) as {
    deployedBytecode: { immutableReferences?: Record<string, { start: number; length: number }[]> };
  }).deployedBytecode.immutableReferences ?? {};
  const bytes = Buffer.from(code.slice(2), "hex");
  for (const ranges of Object.values(refs)) for (const r of ranges) bytes.fill(0, r.start, r.start + r.length);
  return keccak256(bytes);
}

function compiledHash(contract: string): Hex {
  const file = resolve(ROOT, `contracts/evm/out/${contract}.sol/${contract}.json`);
  const json = JSON.parse(readFileSync(file, "utf8")) as { deployedBytecode: { object: Hex } };
  return codeHash(json.deployedBytecode.object, contract);
}

async function deployedHash(address: Address, contract: string): Promise<Hex> {
  const code = await publicClient.getCode({ address });
  if (!code) throw new Error(`no code at ${address}`);
  return codeHash(code, contract);
}

const [cmd = "check"] = process.argv.slice(2);
const dep = readDeployment();

if (cmd === "write") {
  writeJson(MANIFEST, {
    schema: "bedrock-continuity-manifest/1",
    network: dep.network,
    contracts: {
      BedrockVault: { address: dep.BedrockVault, runtimeCodeHash: compiledHash("BedrockVault") },
      MLDSAVerifier: { address: dep.MLDSAVerifier, runtimeCodeHash: compiledHash("MLDSAVerifier") },
      LMSVerifier: { address: dep.LMSVerifier, runtimeCodeHash: compiledHash("LMSVerifier") },
    },
    authority: {
      primary: { family: "ML-DSA-87 (FIPS 204)", verifier: dep.MLDSAVerifier, keyHash: dep.primaryKeyHash, enrolledFrom: "x/pqc pqcKeyStatus(owner), possession proven" },
      recovery: { family: "LMS (RFC 8554) LMS_SHA256_M32_H10 / LMOTS_SHA256_N32_W4", verifier: "compiled-in LMS library", keyHash: dep.recoveryKeyHash },
    },
    policy: dep.policy,
    delays: { dualActivation: dep.dualActivationDelay, withdrawal: dep.withdrawalDelay, obligation: dep.obligationDelay },
    guarantees: "docs/guarantees.md P1-P10",
    nonGuarantees: ["consensus (ed25519)", "network admission via x/pqc", "recovery-key theft", "full rollback of a software signer"],
  });
  console.log(`wrote ${MANIFEST}`);
} else {
  const m = JSON.parse(readFileSync(MANIFEST, "utf8"));
  const vault = m.contracts.BedrockVault.address as Address;
  const onchain = (await publicClient.readContract({ address: vault, abi: artifact("BedrockVault").abi, functionName: "manifest" })) as Record<string, unknown> & { basePolicy: Record<string, bigint> };
  const rows: [string, unknown, unknown][] = [];
  for (const [name, c] of Object.entries(m.contracts) as [string, { address: Address; runtimeCodeHash: Hex }][]) {
    rows.push([`${name} code matches this source`, c.runtimeCodeHash, await deployedHash(c.address, name)]);
  }
  const primary = `${String(onchain.primaryVerifier).toLowerCase()} ${onchain.primaryKeyHash}`;
  if (onchain.epoch === 0n) {
    rows.push(["primary verifier and key hash", `${m.authority.primary.verifier.toLowerCase()} ${m.authority.primary.keyHash}`, primary]);
  } else if (onchain.mode === 1) {
    // Only a recovery-signed incident ends an epoch; in Recovery mode it leaves no primary.
    rows.push([`primary retired by the recovery root (epoch ${onchain.epoch}, Recovery mode)`, `${zeroAddress} ${zeroHash}`, primary]);
  } else {
    console.log(`INFO primary replaced by the recovery root at epoch ${onchain.epoch}: ${primary}`);
  }
  rows.push(["recovery key hash", m.authority.recovery.keyHash, onchain.recoveryKeyHash]);
  rows.push(["base policy cap", String(m.policy.cap), String(onchain.basePolicy.cap)]);
  rows.push(["base policy period limit", String(m.policy.periodLimit), String(onchain.basePolicy.periodLimit)]);
  rows.push(["dual activation delay", String(m.delays.dualActivation), String(onchain.dualActivationDelay)]);
  let failed = 0;
  for (const [label, want, got] of rows) {
    const ok = String(want) === String(got);
    if (!ok) failed++;
    console.log(`${ok ? "PASS" : "DIFF"} ${label}${ok ? "" : `: manifest ${want}, chain ${got}`}`);
  }
  console.log(`mode ${onchain.mode}, epoch ${onchain.epoch} (state, reported not checked)`);
  if (failed) process.exitCode = 1;
}
