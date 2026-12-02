#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { createPublicClient, createWalletClient, defineChain, formatEther, getAddress, http, isHex, parseEther, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { diana } from "./chains.js";
import { createBedrock, type Signatures } from "./client.js";
import { reason } from "./digest.js";
import { checkReceipts, recordedTransactions } from "./evidence.js";
import { checkInstruction, type Instruction } from "./instruction.js";
import { inspectContinuity } from "./report.js";
import { type Operation, type SignerName } from "./types.js";
import { createVault } from "./vault.js";

const USAGE = `bedrock-continuity <command> [options]

  inspect  <contract> [--vault]                 mode, epoch, roots, nonces, exposure (and vault totals)
  history  <contract> --from <block> [--to <block>]
  prepare  <contract> <operation> --signers primary|recovery|both [--ttl 1800] [--out file.json]
             incident        --reason <text> [--successor-verifier <addr> --successor-key-hash <hash>]
             rotate-recovery --new-key <hex|@file>
             tighten-policy | set-policy --period-limit <QOR> --cap <QOR> --period-length <seconds>
             checkpoint
             payout          --to <addr> --amount <QOR>
  check    <instruction.json>                   recompute the action and digest offline; prints what you would sign
  submit   <instruction.json> [--primary-key v --primary-signature v] [--recovery-key v --recovery-signature v] [--dry-run]
             v is hex or @file; @file may be bedrock-lms JSON output (publicKey / signature)
             the sending account's key is read from BEDROCK_SUBMITTER_KEY, never from a flag
  receipts <results.json>                       re-read every recorded transaction in a results file
  report   <contract> [--evidence <results.json>]...
                                                what can be established about its continuity, and how:
                                                read, recognized, evidence, unknown or unsupported; never a score

  --rpc <url>   default https://evm-testnet.qore.host (diana), or BEDROCK_RPC
  --json        machine-readable output`;

const { values: o, positionals: pos } = parseArgs({
  allowPositionals: true,
  options: {
    rpc: { type: "string" },
    json: { type: "boolean" },
    vault: { type: "boolean" },
    from: { type: "string" },
    to: { type: "string" },
    signers: { type: "string" },
    ttl: { type: "string" },
    out: { type: "string" },
    reason: { type: "string" },
    "successor-verifier": { type: "string" },
    "successor-key-hash": { type: "string" },
    "new-key": { type: "string" },
    "period-limit": { type: "string" },
    cap: { type: "string" },
    "period-length": { type: "string" },
    amount: { type: "string" },
    "primary-key": { type: "string" },
    "primary-signature": { type: "string" },
    "recovery-key": { type: "string" },
    "recovery-signature": { type: "string" },
    "dry-run": { type: "boolean" },
    evidence: { type: "string", multiple: true },
    help: { type: "boolean", short: "h" },
  },
});

const stringify = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x), 2);
const print = (human: string, machine: unknown) => console.log(o.json ? stringify(machine) : human);
const fail = (msg: string): never => {
  console.error(`error: ${msg}`);
  process.exit(1);
};
const need = (v: string | undefined, what: string) => v ?? fail(`missing ${what}`);

/** hex, or @file holding hex or bedrock-lms JSON output. */
function hexArg(v: string | undefined, field: "publicKey" | "signature"): Hex | undefined {
  if (!v) return undefined;
  const raw = v.startsWith("@") ? readFileSync(v.slice(1), "utf8").trim() : v;
  const value = raw.startsWith("{") ? (JSON.parse(raw)[field] as string) : raw;
  if (!isHex(value)) fail(`${v} is not hex`);
  return value as Hex;
}

async function client(): Promise<PublicClient> {
  const url = o.rpc ?? process.env.BEDROCK_RPC ?? diana.rpcUrls.default.http[0];
  const probe = createPublicClient({ transport: http(url) });
  const id = await probe.getChainId();
  const chain = id === diana.id ? diana : defineChain({ id, name: `chain ${id}`, nativeCurrency: diana.nativeCurrency, rpcUrls: { default: { http: [url] } } });
  return createPublicClient({ chain, transport: http(url) }) as PublicClient;
}

function operation(kind: string): Operation {
  switch (kind) {
    case "incident":
      return {
        type: "declareIncident",
        reason: reason(need(o.reason, "--reason")),
        ...(o["successor-verifier"] ? { successorVerifier: getAddress(o["successor-verifier"]), successorKeyHash: need(o["successor-key-hash"], "--successor-key-hash") as Hex } : {}),
      };
    case "rotate-recovery":
      return { type: "rotateRecoveryKey", newKey: hexArg(need(o["new-key"], "--new-key"), "publicKey")! };
    case "tighten-policy":
    case "set-policy":
      return {
        type: kind === "set-policy" ? "setPolicy" : "tightenPolicy",
        policy: { periodLimit: parseEther(need(o["period-limit"], "--period-limit")), cap: parseEther(need(o.cap, "--cap")), periodLength: BigInt(need(o["period-length"], "--period-length")) },
      };
    case "checkpoint":
      return { type: "checkpoint" };
    case "payout":
      return { type: "payout", to: getAddress(need(o.to, "--to")), amount: parseEther(need(o.amount, "--amount")) };
  }
  return fail(`unknown operation ${kind}`);
}

async function main() {
  const [cmd, a1, a2] = pos;
  if (!cmd || o.help) return console.log(USAGE);

  if (cmd === "check") {
    const ins = JSON.parse(readFileSync(need(a1, "instruction file"), "utf8")) as Instruction;
    const { summary } = checkInstruction(ins);
    return print(`instruction checked offline: action and digest recomputed from the operation\n\n${summary.join("\n")}`, { ok: true, summary, digest: ins.digest });
  }

  const c = await client();

  if (cmd === "inspect") {
    const address = getAddress(need(a1, "contract address"));
    const b = o.vault ? createVault({ client: c, address }) : createBedrock({ client: c, address });
    const m = await b.manifest();
    const totals = o.vault ? await (b as ReturnType<typeof createVault>).totals() : undefined;
    const q = (w: bigint) => `${formatEther(w)} QOR`;
    const lines = [
      `${address} on chain ${await c.getChainId()} · ${m.version}`,
      `mode       ${m.mode} (epoch ${m.epoch})`,
      `primary    ${m.mode === "Recovery" ? "retired" : `verifier ${m.primaryVerifier}, key hash ${m.primaryKeyHash}`} · nonce ${m.primaryNonce}${m.primaryDualAfter > 0n ? ` · dual-capable after ${m.primaryDualAfter}` : ""}`,
      `recovery   key hash ${m.recoveryKeyHash} · next leaf ${m.recoveryNextLeaf} · nonce ${m.recoveryNonce}`,
      `policy     ${q(m.activePolicy.periodLimit)} per ${m.activePolicy.periodLength}s, cap ${q(m.activePolicy.cap)}${m.activePolicy.cap !== m.basePolicy.cap || m.activePolicy.periodLimit !== m.basePolicy.periodLimit ? ` (base ${q(m.basePolicy.periodLimit)} / ${q(m.basePolicy.cap)})` : ""}`,
      `available  primary ${m.mode === "Recovery" ? "none (retired)" : q(m.primaryAvailable)} · recovery ${q(m.recoveryAvailable)}`,
      ...(totals ? [`vault      balance ${q(totals.balance)} · deposits ${q(totals.deposits)} · pending withdrawals ${q(totals.pendingWithdrawals)} · reserved ${q(totals.reserved)} · treasury ${q(totals.treasury)}`] : []),
    ];
    return print(lines.join("\n"), { manifest: m, totals });
  }

  if (cmd === "history") {
    const b = createBedrock({ client: c, address: getAddress(need(a1, "contract address")) });
    const events = await b.history({ fromBlock: BigInt(need(o.from, "--from")), toBlock: o.to ? BigInt(o.to) : undefined });
    return print(events.map((e) => `#${e.blockNumber} ${e.name} ${stringify(e.args).replace(/\s+/g, " ")} ${e.transactionHash}`).join("\n") || "no events", events);
  }

  if (cmd === "prepare") {
    const b = createBedrock({ client: c, address: getAddress(need(a1, "contract address")) });
    const signers = need(o.signers, "--signers") as SignerName;
    if (!["primary", "recovery", "both"].includes(signers)) fail("--signers must be primary, recovery or both");
    const ins = await b.prepare(operation(need(a2, "operation")), { signers, ttlSeconds: o.ttl ? Number(o.ttl) : undefined });
    const text = stringify(ins);
    if (o.out) writeFileSync(o.out, text + "\n");
    const { summary } = checkInstruction(ins);
    return print(`${summary.join("\n")}${o.out ? `\n\nwritten to ${o.out}` : `\n\n${text}`}`, ins);
  }

  if (cmd === "submit") {
    const ins = JSON.parse(readFileSync(need(a1, "instruction file"), "utf8")) as Instruction;
    const sigs: Signatures = {
      primaryKey: hexArg(o["primary-key"], "publicKey"),
      primarySignature: hexArg(o["primary-signature"], "signature"),
      recoveryKey: hexArg(o["recovery-key"], "publicKey"),
      recoverySignature: hexArg(o["recovery-signature"], "signature"),
    };
    const b = createBedrock({ client: c, address: getAddress(ins.contract) });
    const key = process.env.BEDROCK_SUBMITTER_KEY?.trim();
    if (!key) fail("set BEDROCK_SUBMITTER_KEY to the sending account's EVM key (any account: the authority is the signatures)");
    const account = privateKeyToAccount(key as Hex);
    const stale = await b.staleness(ins);
    if (stale) fail(`instruction is stale: ${stale}`);
    if (o["dry-run"]) {
      const err = await b.simulate(ins, sigs, account);
      return print(err ? `simulation reverted: ${err.name}: ${err.explanation}` : "simulation passed; nothing was sent", { ok: !err, error: err });
    }
    const wallet = createWalletClient({ account, chain: c.chain, transport: http(o.rpc ?? process.env.BEDROCK_RPC ?? diana.rpcUrls.default.http[0]) });
    const r = await b.submit(ins, sigs, wallet);
    if (!r.ok) fail(`${r.stage}: ${r.message}${r.hash ? ` (${r.hash})` : ""}`);
    return print(`sent ${r.ok && r.hash} · block ${r.ok && r.blockNumber} · gas ${r.ok && r.gasUsed}`, r);
  }

  if (cmd === "report") {
    const evidence = (o.evidence ?? []).map((f) => ({ name: f, json: JSON.parse(readFileSync(f, "utf8")) as unknown }));
    const r = await inspectContinuity(c, getAddress(need(a1, "contract address")), { evidence });
    const width = Math.max(...r.properties.map((p) => p.property.length));
    const lines = [
      `${r.address} on chain ${r.chainId} at block ${r.block}${r.recognizedAs ? ` · ${r.recognizedAs}` : ""}`,
      "",
      ...r.properties.map((p) => `${p.basis.toUpperCase().padEnd(11)} ${p.property.padEnd(width)}  ${p.value}${p.detail ? `\n${" ".repeat(13 + width)}${p.detail}` : ""}`),
    ];
    return print(lines.join("\n"), r);
  }

  if (cmd === "receipts") {
    const records = recordedTransactions(JSON.parse(readFileSync(need(a1, "results file"), "utf8")));
    const results = await checkReceipts(c, records);
    const bad = results.filter((r) => !r.ok).length;
    print(results.map((r) => `${r.ok ? "PASS" : "FAIL"} ${r.hash.slice(0, 12)}… ${r.label ?? ""} · ${r.detail}`).join("\n") + `\n${results.length - bad}/${results.length} match`, results);
    if (bad) process.exit(1);
    return;
  }

  fail(`unknown command ${cmd}\n\n${USAGE}`);
}

main().catch((e) => fail((e as Error).message.split("\n")[0]));
