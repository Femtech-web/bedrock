/**
 * pnpm probe   check, read-only, that diana executes every post-London opcode
 *              Bedrock's bytecode contains. Each probe is init code run through
 *              eth_call; nothing is sent.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Hex } from "viem";
import { RESULTS, ROOT, publicClient, writeJson } from "../lib/bedrock.js";

const PROBES: { opcode: number; name: string; code: Hex; expect: Hex }[] = [
  { opcode: 0x48, name: "BASEFEE", code: "0x4860005260206000f3", expect: "0x" },
  { opcode: 0x5f, name: "PUSH0", code: "0x5f5f526001601ff3", expect: "0x00" },
  { opcode: 0x5e, name: "MCOPY", code: "0x602a6000526020600060205e60206020f3", expect: `0x${"2a".padStart(64, "0")}` },
  { opcode: 0x5c, name: "TLOAD/TSTORE", code: "0x602a60075d60075c60005260206000f3", expect: `0x${"2a".padStart(64, "0")}` },
];
const CONTRACTS = ["BedrockVault", "LMSVerifier", "MLDSAVerifier"];

function opcodes(contract: string): Set<number> {
  const file = resolve(ROOT, `contracts/evm/out/${contract}.sol/${contract}.json`);
  const code = Buffer.from((JSON.parse(readFileSync(file, "utf8")) as { deployedBytecode: { object: string } }).deployedBytecode.object.slice(2), "hex");
  const seen = new Set<number>();
  for (let i = 0; i < code.length; ) {
    const op = code.readUInt8(i);
    seen.add(op);
    i += 1 + (op >= 0x60 && op <= 0x7f ? op - 0x5f : 0);
  }
  return seen;
}

const block = await publicClient.getBlockNumber();
const used = new Set(CONTRACTS.flatMap((c) => [...opcodes(c)]));
const results = [];
for (const p of PROBES) {
  let outcome: { ok: boolean; result?: Hex; error?: string };
  try {
    const { data = "0x" } = await publicClient.call({ data: p.code, blockNumber: block });
    outcome = { ok: p.expect === "0x" ? data.length === 66 : data === p.expect, result: data };
  } catch (e) {
    outcome = { ok: false, error: (e as { details?: string }).details ?? String(e) };
  }
  const usedByBedrock = used.has(p.opcode) || (p.opcode === 0x5c && used.has(0x5d));
  results.push({ name: p.name, opcode: `0x${p.opcode.toString(16)}`, usedByBedrock, ...outcome });
  console.log(`${outcome.ok ? "OK  " : "FAIL"} ${p.name.padEnd(13)} ${usedByBedrock ? "used by Bedrock" : "not used"}${outcome.error ? `  (${outcome.error})` : ""}`);
}

const blocking = results.filter((r) => r.usedByBedrock && !r.ok);
writeJson(resolve(RESULTS, "diana-evm-probe.json"), {
  network: "diana (QoreChain testnet, chain id 9800)",
  block,
  method: "eth_call of init code at a fixed block; no transactions",
  contracts: CONTRACTS,
  probes: results,
  compatible: blocking.length === 0,
});
console.log(blocking.length ? `\nBedrock uses unsupported opcodes: ${blocking.map((r) => r.name).join(", ")}` : `\nBedrock's bytecode is compatible with diana at block ${block}`);
if (blocking.length) process.exitCode = 1;
