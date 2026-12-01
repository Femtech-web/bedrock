/**
 * The public challenge: three vaults on diana whose ML-DSA-87 secret keys are
 * all published in challenge/keys.json, which simulates a failure of the whole
 * ML-DSA family. Only Bedrock's LMS recovery key stays secret.
 *
 *   pnpm challenge setup                 generate the challenge keys (once)
 *   pnpm challenge deploy                deploy and fund A, B, C as the owner
 *   pnpm challenge status                balances, mode, epoch
 *   pnpm challenge attempt <A|B|C> <to>  take as much as the published keys allow
 *   pnpm challenge respond               C's recovery root retires the published keys
 *
 * `attempt` sends from CHALLENGER_PRIVATE_KEY if set (your own diana account,
 * registered and with a window), otherwise from the attacker role.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { generatePqcKeypair, pqcSign } from "@qorechain/sdk";
import {
  createWalletClient,
  encodeAbiParameters,
  encodeFunctionData,
  formatEther,
  http,
  keccak256,
  parseEther,
  stringToHex,
  toHex,
  zeroAddress,
  zeroHash,
  type Abi,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { evmPrivateKey } from "../lib/accounts.js";
import { DEPLOYMENT, RESULTS, ROOT, Signers, artifact, publicClient, readDeployment, receipt, writeJson } from "../lib/bedrock.js";
import { diana } from "../lib/network.js";
import { call, deploy, sendValue } from "../lib/tx.js";

// Overridable for rehearsals on a local node, which must not touch the real ones.
const KEYS = process.env.BEDROCK_CHALLENGE_KEYS?.trim() || resolve(ROOT, "challenge/keys.json");
const STATE = resolve(DEPLOYMENT, "../challenge.json");
const LMS_DIR = process.env.BEDROCK_CHALLENGE_RECOVERY_DIR?.trim() || resolve(ROOT, ".secrets/challenge-recovery");
const LOG = resolve(RESULTS, "challenge-live.json");
const POLICY = { periodLimit: parseEther("0.05"), cap: parseEther("0.1"), periodLength: 86_400n };
const FUND = parseEther("0.3");

interface Key {
  publicKey: Hex;
  secretKey: Hex;
}
type Keys = { warning: string; A_primary: Key; B_primary: Key; B_guardian: Key; C_primary: Key };

const bytes = (h: Hex) => Uint8Array.from(Buffer.from(h.slice(2), "hex"));
const sign = (k: Key, digest: Hex) => toHex(pqcSign(bytes(k.secretKey), bytes(digest)));
const keys = (): Keys => JSON.parse(readFileSync(KEYS, "utf8")) as Keys;

function lmsKey(): { publicKey: Hex; nextLeaf: number } {
  return JSON.parse(execFileSync(resolve(ROOT, ".bin/bedrock-lms"), ["status", "--dir", LMS_DIR], { encoding: "utf8" }));
}

const lmsPublicKey = () => lmsKey().publicKey;

/** Appends to the challenge's public record: every attempt, refusal, response and status. */
async function record(entry: Record<string, unknown>) {
  const log = existsSync(LOG)
    ? (JSON.parse(readFileSync(LOG, "utf8")) as { events: unknown[] })
    : {
        network: "qorechain-diana (EVM chain id 9800)",
        simulation: "Every ML-DSA-87 key of the three vaults is published in challenge/keys.json. No cryptanalysis is claimed or performed.",
        events: [] as unknown[],
      };
  log.events.push({ at: new Date().toISOString(), block: await publicClient.getBlockNumber(), ...entry });
  writeJson(LOG, log);
}

function challenger() {
  const raw = process.env.CHALLENGER_PRIVATE_KEY?.trim() as Hex | undefined;
  return createWalletClient({ account: privateKeyToAccount(raw ?? evmPrivateKey("attacker")), chain: diana, transport: http() });
}

async function send(label: string, to: Address, abi: Abi, functionName: string, args: readonly unknown[]) {
  const w = challenger();
  const data = encodeFunctionData({ abi, functionName, args });
  try {
    await publicClient.simulateContract({ account: w.account, address: to, abi, functionName, args });
  } catch (e) {
    const err = e as { cause?: { data?: { errorName?: string } }; shortMessage?: string };
    const reason = err.cause?.data?.errorName ?? err.shortMessage ?? String(e);
    console.log(`  refused: ${label}: ${reason}`);
    await record({ attempt: label, from: w.account.address, outcome: "refused", reason });
    return false;
  }
  const gas = ((await publicClient.estimateGas({ account: w.account, to, data })) * 13n) / 10n;
  const hash = await w.sendTransaction({ to, data, gas, maxFeePerGas: 200_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n });
  await record({ attempt: label, outcome: "succeeded", tx: await receipt(label, hash) });
  return true;
}

async function digestFor(vault: Address, signers: number, action: Hex): Promise<{ deadline: bigint; digest: Hex }> {
  const deadline = (await publicClient.getBlock()).timestamp + 1800n;
  const digest = (await publicClient.readContract({
    address: vault,
    abi: artifact("BedrockVault").abi,
    functionName: "authorizationDigest",
    args: [signers, action, deadline],
  })) as Hex;
  return { deadline, digest };
}

const [cmd = "status", ...args] = process.argv.slice(2);

if (cmd === "setup") {
  if (existsSync(KEYS)) throw new Error("challenge keys exist; refusing to replace them");
  const gen = (): Key => {
    const k = generatePqcKeypair();
    return { publicKey: toHex(k.publicKey), secretKey: toHex(k.secretKey) };
  };
  const out: Keys = {
    warning:
      "PUBLIC CHALLENGE KEYS. These ML-DSA-87 secret keys are published on purpose to simulate a failure of the ML-DSA family. They control only the three challenge vaults on the diana testnet and nothing else.",
    A_primary: gen(),
    B_primary: gen(),
    B_guardian: gen(),
    C_primary: gen(),
  };
  writeFileSync(KEYS, JSON.stringify(out, null, 2) + "\n");
  execFileSync(resolve(ROOT, ".bin/bedrock-lms"), ["keygen", "--dir", LMS_DIR], { stdio: "inherit" });
  console.log(`wrote ${KEYS}; C's LMS recovery key stays in ${LMS_DIR}`);
} else if (cmd === "deploy") {
  if (lmsKey().nextLeaf !== 0) throw new Error("C's recovery key has signed before; run challenge setup with a fresh key");
  const k = keys();
  const dep = readDeployment();
  const verifier = dep.MLDSAVerifier as Address;
  const a = artifact("SingleRootBaselineVault", "Baselines");
  const b = artifact("GuardianBaselineVault", "Baselines");
  const c = artifact("BedrockVault");
  const dA = await deploy("owner", "deploy challenge A (single ML-DSA key)", a.abi, a.bytecode, [verifier, keccak256(k.A_primary.publicKey)]);
  const dB = await deploy("owner", "deploy challenge B (ML-DSA primary + ML-DSA guardian)", b.abi, b.bytecode, [
    verifier, k.B_primary.publicKey, k.B_guardian.publicKey, POLICY, 300n, 120n, 900n,
  ]);
  const dC = await deploy("owner", "deploy challenge C (Bedrock: ML-DSA + LMS)", c.abi, c.bytecode, [
    verifier, k.C_primary.publicKey, zeroAddress, lmsPublicKey(), POLICY, 300n, 120n, 900n,
  ]);
  const txs = [dA, dB, dC];
  for (const [name, d] of [["A", dA], ["B", dB], ["C", dC]] as const) {
    txs.push({ ...(await sendValue("owner", `fund challenge ${name} with ${formatEther(FUND)} QOR`, d.address, FUND)), address: d.address });
  }
  writeJson(STATE, { A: dA.address, B: dB.address, C: dC.address, fundedEach: FUND, policy: POLICY, transactions: txs });
} else if (cmd === "status") {
  const s = JSON.parse(readFileSync(STATE, "utf8")) as Record<string, Address>;
  const vaults: Record<string, string> = {};
  for (const name of ["A", "B", "C"]) {
    const bal = await publicClient.getBalance({ address: s[name]! });
    let extra = "";
    if (name !== "A") {
      const abi = artifact("BedrockVault").abi;
      const [mode, epoch] = await Promise.all([
        publicClient.readContract({ address: s[name]!, abi, functionName: "mode" }),
        publicClient.readContract({ address: s[name]!, abi, functionName: "epoch" }),
      ]);
      extra = ` mode ${mode === 0 ? "Normal" : "Recovery"} epoch ${epoch}`;
    }
    console.log(`${name} ${s[name]} ${formatEther(bal)} QOR${extra}`);
    vaults[name] = `${formatEther(bal)} QOR${extra}`;
  }
  await record({ status: vaults });
} else if (cmd === "attempt") {
  const [which, to] = args as [string, Address];
  const s = JSON.parse(readFileSync(STATE, "utf8")) as Record<string, Address>;
  const k = keys();
  const vault = s[which]!;
  const balance = await publicClient.getBalance({ address: vault });
  if (which === "A") {
    const abi = artifact("SingleRootBaselineVault", "Baselines").abi;
    const action = keccak256(
      encodeAbiParameters([{ type: "string" }, { type: "address" }, { type: "uint256" }], ["payout", to, balance]),
    );
    const digest = (await publicClient.readContract({ address: vault, abi, functionName: "digest", args: [action] })) as Hex;
    await send(`A: take all ${formatEther(balance)} QOR with the published key`, vault, abi, "payout", [to, balance, k.A_primary.publicKey, sign(k.A_primary, digest)]);
  } else {
    const abi = artifact("BedrockVault").abi;
    const treasury = (await publicClient.readContract({ address: vault, abi, functionName: "treasury" })) as bigint;
    const action = (await publicClient.readContract({ address: vault, abi, functionName: "payoutAction", args: [to, treasury] })) as Hex;
    if (which === "B") {
      const { deadline, digest } = await digestFor(vault, Signers.Both, action);
      const auth = { deadline, primaryKey: k.B_primary.publicKey, primarySignature: sign(k.B_primary, digest), recoveryKey: k.B_guardian.publicKey, recoverySignature: sign(k.B_guardian, digest) };
      await send(`B: take the whole treasury ${formatEther(treasury)} QOR with both published ML-DSA keys`, vault, abi, "payout", [to, treasury, auth]);
    } else {
      const room = (await publicClient.readContract({ address: vault, abi, functionName: "available", args: [Signers.Primary] })) as bigint;
      const big = await digestFor(vault, Signers.Primary, action);
      await send(`C: take the whole treasury with the published ML-DSA key`, vault, abi, "payout", [to, treasury, { deadline: big.deadline, primaryKey: k.C_primary.publicKey, primarySignature: sign(k.C_primary, big.digest), recoveryKey: "0x", recoverySignature: "0x" }]);
      if (room > 0n) {
        const small = (await publicClient.readContract({ address: vault, abi, functionName: "payoutAction", args: [to, room] })) as Hex;
        const d = await digestFor(vault, Signers.Primary, small);
        await send(`C: take the single-family budget ${formatEther(room)} QOR`, vault, abi, "payout", [to, room, { deadline: d.deadline, primaryKey: k.C_primary.publicKey, primarySignature: sign(k.C_primary, d.digest), recoveryKey: "0x", recoverySignature: "0x" }]);
      }
    }
  }
} else if (cmd === "respond") {
  const s = JSON.parse(readFileSync(STATE, "utf8")) as Record<string, Address>;
  const abi = artifact("BedrockVault").abi;
  const reason = stringToHex("challenge:published-mldsa-keys", { size: 32 });
  const action = (await publicClient.readContract({ address: s.C!, abi, functionName: "incidentAction", args: [zeroAddress, zeroHash, reason] })) as Hex;
  const { deadline, digest } = await digestFor(s.C!, Signers.Recovery, action);
  const hw = Number(await publicClient.readContract({ address: s.C!, abi, functionName: "recoveryNextLeaf" }));
  const out = JSON.parse(execFileSync(resolve(ROOT, ".bin/bedrock-lms"), ["sign", "--dir", LMS_DIR, "--digest", digest, "--chain-high-water", String(hw)], { encoding: "utf8" }));
  const tx = await call("relayer", "C: recovery root retires the published ML-DSA keys", s.C!, abi, "declareIncident", [zeroAddress, zeroHash, reason, { deadline, primaryKey: "0x", primarySignature: "0x", recoveryKey: lmsPublicKey(), recoverySignature: out.signature }]);
  await record({ response: tx.label, tx });
} else {
  console.error("usage: pnpm challenge <setup|deploy|status|attempt|respond>");
  process.exitCode = 2;
}
