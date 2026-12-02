/**
 * pnpm empty-message   read-only: replays the pqcVerify behaviour change Rivet
 *                      reported. A valid ML-DSA-87 signature over an empty
 *                      message is checked at blocks 10,654,790 and 10,654,810
 *                      and at the latest block, next to two controls.
 */
import { resolve } from "node:path";
import { ML_DSA_87_SEED_LENGTH, generatePqcKeypair, pqcSign, pqcVerify } from "@qorechain/sdk";
import { decodeFunctionResult, encodeFunctionData, toHex } from "viem";
import { RESULTS, publicClient, writeJson } from "../lib/bedrock.js";

const PQC_VERIFY = "0x0000000000000000000000000000000000000a01";
const ABI = [
  {
    type: "function",
    name: "pqcVerify",
    stateMutability: "view",
    inputs: [{ type: "bytes" }, { type: "bytes" }, { type: "bytes" }],
    outputs: [{ type: "bool" }],
  },
] as const;

// A fixed seed makes the key reproducible; it controls nothing.
const key = generatePqcKeypair(new Uint8Array(ML_DSA_87_SEED_LENGTH).fill(9));
const empty = new Uint8Array(0);
const message = new Uint8Array(32).fill(1);
const tampered = pqcSign(key.secretKey, message);
tampered[100]! ^= 1;

const cases = [
  { name: "valid signature, empty message", message: empty, signature: pqcSign(key.secretKey, empty) },
  { name: "valid signature, 32-byte message (control)", message, signature: pqcSign(key.secretKey, message) },
  { name: "tampered signature, 32-byte message (negative control)", message, signature: tampered },
];

const latest = await publicClient.getBlockNumber();
const blocks = [10_654_790n, 10_654_810n, latest];
const results: { case: string; messageBytes: number; referenceVerdict: boolean; pqcVerify: Record<string, boolean | string> }[] = [];
for (const c of cases) {
  const reference = pqcVerify(key.publicKey, c.message, c.signature);
  const data = encodeFunctionData({ abi: ABI, functionName: "pqcVerify", args: [toHex(key.publicKey), toHex(c.signature), toHex(c.message)] });
  const onchain: Record<string, boolean | string> = {};
  for (const block of blocks) {
    try {
      const { data: ret = "0x" } = await publicClient.call({ to: PQC_VERIFY, data, blockNumber: block });
      onchain[block.toString()] = decodeFunctionResult({ abi: ABI, functionName: "pqcVerify", data: ret });
    } catch (e) {
      onchain[block.toString()] = `error: ${(e as { shortMessage?: string }).shortMessage ?? String(e)}`;
    }
  }
  results.push({ case: c.name, messageBytes: c.message.length, referenceVerdict: reference, pqcVerify: onchain });
  console.log(`${c.name.padEnd(54)} reference ${String(reference).padEnd(5)} ${blocks.map((b) => `@${b}: ${onchain[b.toString()]}`).join("  ")}`);
}

const [emptyCase, control, negative] = results;
const at = (r: (typeof results)[number], b: bigint) => r!.pqcVerify[b.toString()];
const reproduced =
  at(emptyCase!, blocks[0]!) === false &&
  at(emptyCase!, blocks[1]!) === true &&
  blocks.every((b) => at(control!, b) === true && at(negative!, b) === false);

writeJson(resolve(RESULTS, "pqcverify-empty-message.json"), {
  network: "diana (QoreChain testnet, chain id 9800)",
  method: "eth_call to pqcVerify (0x0a01) at fixed historical blocks; no transactions",
  reportedBy: "Rivet (build.qorechain.io/p/rivet)",
  publicKey: toHex(key.publicKey),
  keySeed: "32 bytes of 0x09 (generatePqcKeypair from @qorechain/sdk)",
  referenceVerifier: "pqcVerify from @qorechain/sdk (off-chain)",
  blocks: blocks.map(String),
  results,
  reproduced,
});
console.log(reproduced ? "\nreproduced: rejected before the change, accepted after; both controls behave" : "\nnot reproduced: see the table above");
if (!reproduced) process.exitCode = 1;
