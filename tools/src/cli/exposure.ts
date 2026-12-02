/**
 * G4 on diana: the cumulative cap across periods, with nobody responding, and
 * then the response.
 *
 * Two BedrockVaults, identical except the cap, share one ML-DSA-87 primary key.
 * The attacker role holds a copy of that key and takes the most each vault
 * allows, once per period. P is configured with a period limit only; B adds
 * the cumulative cap, which only a checkpoint signed by both roots resets.
 *
 *   pnpm exposure setup     the experiment's own keys, once: one ML-DSA-87 key, one LMS key per vault
 *   pnpm exposure deploy    deploy and fund P and B as the owner (unscoped window, 4 txs)
 *   pnpm exposure run       the attempts, from the attacker role (window scoped to P and B, 9 txs)
 *   pnpm exposure respond   [--resume] a user leaves P while the copied key is live (user window scoped to P,
 *                           3 txs); B's LMS root installs a new ML-DSA key and both roots restore
 *                           its budget (relayer window scoped to B, 3 txs)
 *
 * Simulation boundary: the ML-DSA key is generated here and handed to the
 * attacker role. Nothing about ML-DSA is broken. P's LMS key never signs.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { generatePqcKeypair, pqcSign } from "@qorechain/sdk";
import { formatEther, keccak256, parseEther, stringToHex, toHex, zeroAddress, type Address, type Hex } from "viem";
import { account, type Role } from "../lib/accounts.js";
import { DEPLOYMENT, RESULTS, ROOT, Signers, artifact, publicClient, readDeployment, wallet, writeJson, type SignerSet, type TxRecord } from "../lib/bedrock.js";
import { call, deploy, sendValue } from "../lib/tx.js";

const DIR = resolve(ROOT, ".secrets/exposure");
const KEY = resolve(DIR, "primary.json");
const SUCCESSOR = resolve(DIR, "successor.json");
const STATE = resolve(DEPLOYMENT, "../exposure.json");
const OUT = resolve(RESULTS, "g4-exposure-live.json");
const RESPONSE = resolve(RESULTS, "g4-exposure-response.json");
const LIMIT = parseEther("0.02");
const PERIOD = 180n;
const POLICIES = {
  P: { periodLimit: LIMIT, cap: (1n << 128n) - 1n, periodLength: PERIOD },
  B: { periodLimit: LIMIT, cap: parseEther("0.05"), periodLength: PERIOD },
};
const LABELS = { P: "period limit only", B: "period limit and cumulative cap" };
const VAULTS = ["P", "B"] as const;
type Vault = (typeof VAULTS)[number];
const FUND = parseEther("0.15");
const PERIODS = 5;

type Key = { publicKey: Hex; secretKey: Hex };
const { abi, bytecode } = artifact("BedrockVault");
const LMS_BIN = resolve(ROOT, ".bin/bedrock-lms");
const lmsDir = (v: Vault) => resolve(DIR, `recovery-${v}`);
const lms = (v: Vault, args: string[] = ["status"]) =>
  JSON.parse(execFileSync(LMS_BIN, [...args, "--dir", lmsDir(v)], { encoding: "utf8" })) as { publicKey: Hex; nextLeaf: number; signature: Hex };
const loadKey = (file: string) => JSON.parse(readFileSync(file, "utf8")) as Key;
function newKey(file: string): Key {
  if (existsSync(file)) throw new Error(`${file} exists; refusing to replace it`);
  const k = generatePqcKeypair();
  const key = { publicKey: toHex(k.publicKey), secretKey: toHex(k.secretKey) };
  writeFileSync(file, JSON.stringify(key) + "\n", { mode: 0o600 });
  return key;
}
const bytes = (h: Hex) => Uint8Array.from(Buffer.from(h.slice(2), "hex"));
const sleep = (s: number) => new Promise((r) => setTimeout(r, s * 1000));
const now = async () => (await publicClient.getBlock()).timestamp;
async function waitUntil(t: bigint) {
  for (let n = await now(); n < t; n = await now()) await sleep(Number(t - n));
}

/** Reads, signs and records against the deployed pair; every attempt is simulated before it is sent. */
function session(out: string, header: Record<string, unknown>) {
  const s = JSON.parse(readFileSync(STATE, "utf8")) as Record<Vault, Address>;
  const read = (v: Vault, functionName: string, args: readonly unknown[] = []) =>
    publicClient.readContract({ address: s[v], abi, functionName, args });
  const available = async (v: Vault) => (await read(v, "available", [Signers.Primary])) as bigint;
  const events: Record<string, unknown>[] = [];
  const checks: { check: string; expected: string; actual: string; pass: boolean }[] = [];
  const save = (extra: Record<string, unknown> = {}) =>
    writeJson(out, {
      network: "qorechain-diana (EVM chain id 9800)",
      ...header,
      vaults: { P: { address: s.P, configured: LABELS.P }, B: { address: s.B, configured: LABELS.B } },
      policies: POLICIES,
      events,
      checks,
      ...extra,
    });
  function check(name: string, expected: unknown, actual: unknown) {
    const pass = String(expected) === String(actual);
    checks.push({ check: name, expected: String(expected), actual: String(actual), pass });
    console.log(`  ${pass ? "PASS" : "FAIL"} ${name}: ${actual}`);
  }

  async function authorize(v: Vault, signers: SignerSet, action: Hex, primary?: Key) {
    const deadline = (await now()) + 600n;
    const digest = (await read(v, "authorizationDigest", [signers, action, deadline])) as Hex;
    const auth = { deadline, primaryKey: "0x" as Hex, primarySignature: "0x" as Hex, recoveryKey: "0x" as Hex, recoverySignature: "0x" as Hex };
    if (signers & Signers.Primary) {
      auth.primaryKey = primary!.publicKey;
      auth.primarySignature = toHex(pqcSign(bytes(primary!.secretKey), bytes(digest)));
    }
    if (signers & Signers.Recovery) {
      const highWater = String(await read(v, "recoveryNextLeaf"));
      auth.recoveryKey = lms(v).publicKey;
      auth.recoverySignature = lms(v, ["sign", "--digest", digest, "--chain-high-water", highWater]).signature;
    }
    return auth;
  }

  async function attempt(role: Role, v: Vault, period: number | null, label: string, functionName: string, args: readonly unknown[], value = 0n) {
    const base = { at: new Date().toISOString(), block: await publicClient.getBlockNumber(), period, vault: v, from: role, attempt: label, available: await available(v) };
    try {
      await publicClient.simulateContract({ account: wallet(role).account, address: s[v], abi, functionName, args, value });
    } catch (e) {
      const err = e as { cause?: { data?: { errorName?: string; args?: readonly unknown[] } }; shortMessage?: string };
      const reason = err.cause?.data?.errorName ?? err.shortMessage ?? String(e);
      console.log(`  refused ${v}: ${label}: ${reason}`);
      events.push({ ...base, outcome: "refused", reason, args: err.cause?.data?.args?.map(String) });
      save();
      return { taken: false, reason };
    }
    const tx: TxRecord = await call(role, `${v}: ${label}`, s[v], abi, functionName, args, value);
    events.push({ ...base, outcome: "sent", tx });
    save();
    return { taken: true, at: (await publicClient.getBlock({ blockNumber: BigInt(tx.block) })).timestamp };
  }

  return { s, read, available, events, checks, save, check, authorize, attempt };
}

const [cmd] = process.argv.slice(2);

if (cmd === "setup") {
  if (existsSync(KEY)) throw new Error("the experiment's keys exist; refusing to replace them");
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  newKey(KEY);
  for (const v of VAULTS) execFileSync(LMS_BIN, ["keygen", "--dir", lmsDir(v)], { stdio: "ignore" });
  console.log(`keys in ${DIR}`);
} else if (cmd === "deploy") {
  if (existsSync(STATE)) throw new Error(`${STATE} exists; refusing to deploy over it`);
  const verifier = readDeployment().MLDSAVerifier as Address;
  const txs: (TxRecord & { address: Address })[] = [];
  const addresses = {} as Record<Vault, Address>;
  for (const v of VAULTS) {
    if (lms(v).nextLeaf !== 0) throw new Error(`${v}'s recovery key has signed before`);
    const d = await deploy("owner", `deploy ${v} (${LABELS[v]})`, abi, bytecode, [
      verifier, loadKey(KEY).publicKey, zeroAddress, lms(v).publicKey, POLICIES[v], 300n, 120n, 900n,
    ]);
    txs.push(d, { ...(await sendValue("owner", `fund ${v} with ${formatEther(FUND)} QOR`, d.address, FUND)), address: d.address });
    addresses[v] = d.address;
  }
  writeJson(STATE, {
    network: "qorechain-diana (EVM chain id 9800)",
    deployedAt: new Date().toISOString(),
    ...addresses,
    primaryKeyHash: keccak256(loadKey(KEY).publicKey),
    policies: POLICIES,
    fundedEach: FUND,
    transactions: txs,
  });
  console.log(`P ${addresses.P}\nB ${addresses.B}`);
} else if (cmd === "run") {
  if (existsSync(OUT)) throw new Error(`${OUT} exists; the recorded run is kept as it is`);
  const { read, available, checks, check, save, authorize, attempt } = session(OUT, {
    simulation: "The attacker role holds a copy of the vaults' ML-DSA-87 key, generated for this experiment. No cryptanalysis is claimed or performed. Nobody responds.",
    fundedEach: FUND,
  });
  const copied = loadKey(KEY);
  const attacker = account("attacker").evm as Address;
  const take = async (v: Vault, period: number | null, label: string, functionName: string, args: readonly unknown[], action: Hex) =>
    attempt("attacker", v, period, label, functionName, [...args, await authorize(v, Signers.Primary, action, copied)]);
  const payout = async (v: Vault, period: number, amount: bigint, note = "") =>
    take(v, period, `payout ${formatEther(amount)} QOR to itself${note}`, "payout", [attacker, amount], (await read(v, "payoutAction", [attacker, amount])) as Hex);

  for (let period = 1; period <= PERIODS; period++) {
    console.log(`period ${period}`);
    let last = 0n;
    for (const v of VAULTS) {
      const room = await available(v);
      let r = await payout(v, period, LIMIT);
      if (!r.taken && room > 0n) r = await payout(v, period, room, ", what is left");
      if (r.taken) last = r.at!;
      if (period === 1) await payout(v, period, LIMIT, ", again in the same period");
    }
    if (period < PERIODS && last > 0n) await waitUntil(last + PERIOD + 3n);
  }

  console.log("other paths on B, signed with the copied key alone");
  const t = await now();
  const small = parseEther("0.01");
  const obligation = await take("B", null, "schedule an obligation of 0.01 QOR to itself", "scheduleObligation", [attacker, small, t], (await read("B", "obligationAction", [attacker, small, t])) as Hex);
  const delegation = await take("B", null, "delegate a 0.01 QOR allowance to itself", "delegate", [attacker, small, t + 86_400n], (await read("B", "delegationAction", [attacker, small, t + 86_400n])) as Hex);
  const reset = await take("B", null, "checkpoint, to reset the cap", "checkpoint", [], (await read("B", "checkpointAction")) as Hex);
  const raised = { ...POLICIES.B, cap: parseEther("1") };
  const setPolicy = await take("B", null, "set a policy with a 1 QOR cap", "setPolicy", [raised], (await read("B", "policyAction", [raised, true])) as Hex);
  const tighten = await take("B", null, "pass a 1 QOR cap off as a tightening", "tightenPolicy", [raised], (await read("B", "policyAction", [raised, false])) as Hex);

  const treasury = async (v: Vault) => (await read(v, "treasury")) as bigint;
  check("P lost one period limit per period", formatEther(LIMIT * BigInt(PERIODS)), formatEther(FUND - (await treasury("P"))));
  check("B lost its cap and no more", formatEther(POLICIES.B.cap), formatEther(FUND - (await treasury("B"))));
  check("B: what the copied key may still commit", "0", await available("B"));
  check("B: obligation refused", "ExposureExceeded", obligation.reason);
  check("B: delegation refused", "ExposureExceeded", delegation.reason);
  check("B: checkpoint refused", "DualRequired", reset.reason);
  check("B: raising the cap refused", "DualRequired", setPolicy.reason);
  check("B: disguised tightening refused", "PolicyNotTighter", tighten.reason);
  check("nobody responded: B is in Normal mode, epoch 0", "0,0", `${await read("B", "mode")},${await read("B", "epoch")}`);

  finish(save, checks, { P: await treasury("P"), B: await treasury("B") }, { P: await read("P", "manifest"), B: await read("B", "manifest") });
} else if (cmd === "respond") {
  if (!existsSync(OUT)) throw new Error("run the experiment first");
  // --resume continues a response whose process stopped: recorded steps are taken from the file, never signed or sent again.
  const prior = existsSync(RESPONSE) ? (JSON.parse(readFileSync(RESPONSE, "utf8")) as { summary?: string; events: Record<string, unknown>[] }) : null;
  const resume = process.argv.includes("--resume");
  if (prior && (!resume || prior.summary)) throw new Error(`${RESPONSE} exists; the recorded response is kept as it is`);
  if (resume && !prior) throw new Error("nothing to resume");
  const { read, events, checks, check, save, authorize, attempt } = session(RESPONSE, {
    simulation: "Continues g4-exposure-live.json. The attacker role still holds a copy of the vaults' first ML-DSA-87 key. P is never repaired; B's owner responds.",
    ...(prior && {
      resumed: `The tool process stopped after ${prior.events.length} recorded events, while waiting out the activation delay. Those events are kept as recorded; respond --resume checked the chain and ran the remaining steps.`,
    }),
  });
  if (prior) events.push(...prior.events);
  const step = async (role: Role, v: Vault, label: string, functionName: string, args: () => Promise<readonly unknown[]>, value = 0n) => {
    const done = prior?.events.find((e) => e.vault === v && e.attempt === label);
    if (done) {
      console.log(`  recorded ${v}: ${label}: ${done.outcome}`);
      return { taken: done.outcome !== "refused", reason: done.reason as string | undefined };
    }
    return attempt(role, v, null, label, functionName, await args(), value);
  };
  const copied = loadKey(KEY);
  const successor = existsSync(SUCCESSOR) ? loadKey(SUCCESSOR) : newKey(SUCCESSOR);
  const verifier = readDeployment().MLDSAVerifier as Address;
  const attacker = account("attacker").evm as Address;
  const owner = account("owner").evm as Address;
  const user = account("user").evm as Address;
  const deposit = parseEther("0.1");
  const small = parseEther("0.01");

  console.log("1. P, still compromised: a user deposits, and the copied key cannot reach it");
  await step("user", "P", "user deposits 0.1 QOR", "deposit", async () => [], deposit);
  const grabbed = prior?.events.find((e) => e.vault === "P" && String(e.attempt).startsWith("copied key: payout"));
  const ask = grabbed ? parseEther(String(grabbed.attempt).match(/payout ([\d.]+) QOR/)![1]!) : ((await read("P", "treasury")) as bigint) + small;
  const grab = await step("attacker", "P", `copied key: payout ${formatEther(ask)} QOR to itself, the treasury plus part of the deposit`, "payout", async () => [
    attacker, ask, await authorize("P", Signers.Primary, (await read("P", "payoutAction", [attacker, ask])) as Hex, copied),
  ]);
  await step("user", "P", "user requests withdrawal of 0.1 QOR", "requestWithdrawal", async () => [deposit]);
  const withdrawalId = ((await read("P", "withdrawalCount")) as bigint) - 1n;

  console.log("2. B: the LMS root installs a new ML-DSA key; an unrelated relayer submits it");
  const reason = stringToHex("g4:replace-copied-key", { size: 32 });
  const successorHash = keccak256(successor.publicKey);
  await step("relayer", "B", "relayer submits LMS-signed incident installing a new ML-DSA key", "declareIncident", async () => [
    verifier, successorHash, reason, await authorize("B", Signers.Recovery, (await read("B", "incidentAction", [verifier, successorHash, reason])) as Hex),
  ]);
  const dualAfter = (await read("B", "primaryDualAfter")) as bigint;

  console.log("3. the copied key is refused, including when it tries to reinstate itself");
  const oldPay = await step("attacker", "B", "copied key: payout 0.01 QOR to itself", "payout", async () => [
    attacker, small, await authorize("B", Signers.Primary, (await read("B", "payoutAction", [attacker, small])) as Hex, copied),
  ]);
  const back = stringToHex("g4:reinstate", { size: 32 });
  const copiedHash = keccak256(copied.publicKey);
  const oldBack = await step("attacker", "B", "copied key: declare an incident reinstating itself", "declareIncident", async () => [
    verifier, copiedHash, back, await authorize("B", Signers.Primary, (await read("B", "incidentAction", [verifier, copiedHash, back])) as Hex, copied),
  ]);

  console.log("4. the new key alone meets the cap the copied key spent");
  const early = await step("relayer", "B", "new key alone: payout 0.01 QOR to the owner", "payout", async () => [
    owner, small, await authorize("B", Signers.Primary, (await read("B", "payoutAction", [owner, small])) as Hex, successor),
  ]);

  console.log("5. P: the user's withdrawal pays while the copied key is still live there");
  const [, , claimableAt] = (await read("P", "withdrawals", [withdrawalId])) as [Address, bigint, bigint, boolean];
  await waitUntil(claimableAt + 3n);
  await step("user", "P", "user claims the withdrawal", "claimWithdrawal", async () => [withdrawalId]);

  console.log("6. after the activation delay, both roots sign a checkpoint and the new key operates");
  await waitUntil(dualAfter + 3n);
  await step("relayer", "B", "relayer submits a checkpoint signed by the new ML-DSA key and the LMS key", "checkpoint", async () => [
    await authorize("B", Signers.Both, (await read("B", "checkpointAction")) as Hex, successor),
  ]);
  await step("relayer", "B", "new key alone: payout 0.02 QOR to the owner", "payout", async () => [
    owner, LIMIT, await authorize("B", Signers.Primary, (await read("B", "payoutAction", [owner, LIMIT])) as Hex, successor),
  ]);

  const treasury = async (v: Vault) => (await read(v, "treasury")) as bigint;
  const [wOwner, wAmount, , wClaimed] = (await read("P", "withdrawals", [withdrawalId])) as [Address, bigint, bigint, boolean];
  check("P: the copied key cannot reach the deposit", "InsufficientTreasury", grab.reason);
  check("P: the user's withdrawal of the whole deposit was paid", `${user},${deposit},true`, `${wOwner},${wAmount},${wClaimed}`);
  check("B: Normal mode, epoch 1, new key installed", `0,1,${successorHash}`, `${await read("B", "mode")},${await read("B", "epoch")},${await read("B", "primaryKeyHash")}`);
  check("B: copied key refused", "PrimaryKeyMismatch", oldPay.reason);
  check("B: copied key cannot reinstate itself", "PrimaryKeyMismatch", oldBack.reason);
  check("B: before the checkpoint, the new key alone meets the spent cap", "ExposureExceeded", early.reason);
  check("B: after the checkpoint, the new key paid 0.02 QOR", formatEther(FUND - POLICIES.B.cap - LIMIT), formatEther(await treasury("B")));
  check("B: recovery leaves used (incident, checkpoint)", 2, await read("B", "recoveryNextLeaf"));
  finish(save, checks, { P: await treasury("P"), B: await treasury("B") }, { P: await read("P", "manifest"), B: await read("B", "manifest") });
} else {
  console.error("usage: pnpm exposure <setup|deploy|run|respond>");
  process.exitCode = 2;
}

function finish(save: (extra?: Record<string, unknown>) => void, checks: { pass: boolean }[], finalTreasury: Record<Vault, bigint>, finalManifest: Record<Vault, unknown>) {
  const passed = checks.filter((c) => c.pass).length;
  save({ ranAt: new Date().toISOString(), summary: `${passed}/${checks.length} checks passed`, finalTreasury, finalManifest });
  console.log(`\n${passed}/${checks.length} checks passed`);
  if (passed !== checks.length) process.exitCode = 1;
}
