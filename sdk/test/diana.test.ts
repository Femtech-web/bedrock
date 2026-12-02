// Read-only checks against the live diana testnet. Sends nothing.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createPublicClient, http, type Address, type Hex, type PublicClient } from "viem";
import { checkReceipts, createVault, diana, explain, inspectContinuity, recordedTransactions } from "../src/index.js";

const ROOT = resolve(import.meta.dirname, "../..");
const json = (p: string) => JSON.parse(readFileSync(join(ROOT, p), "utf8"));
const client = createPublicClient({ chain: diana, transport: http() }) as PublicClient;
const drill = json("docs/results/g3-live-drill.json");
const challenge = json("deployments/diana/challenge.json");
const keys = json("challenge/keys.json");

test("the drill vault is in Recovery mode at epoch 1, and history finds its incident", async () => {
  const vault = createVault({ client, address: drill.vault as Address });
  const m = await vault.manifest();
  assert.equal(m.mode, "Recovery");
  assert.equal(m.epoch, 1n);
  const incident = drill.transactions.find((t: { label: string }) => t.label.includes("incident"));
  const block = BigInt(incident.block);
  const events = await vault.history({ fromBlock: block - 5n, toBlock: block + 5n });
  const found = events.find((e) => e.name === "IncidentDeclared");
  assert.equal(found?.transactionHash, incident.hash);
  assert.equal(found?.args.newEpoch, 1n);
});

test("every recorded drill transaction matches its receipt", async () => {
  const results = await checkReceipts(client, recordedTransactions(drill));
  assert.ok(results.length >= 10);
  assert.deepEqual(results.filter((r) => !r.ok), []);
});

test("challenge vault C refuses its published primary key before verification", async () => {
  const c = createVault({ client, address: challenge.C as Address });
  assert.equal((await c.manifest()).mode, "Recovery");
  const auth = { deadline: 2n ** 64n - 1n, primaryKey: keys.C_primary.publicKey as Hex, primarySignature: "0x01" as Hex, recoveryKey: "0x" as Hex, recoverySignature: "0x" as Hex };
  try {
    await client.simulateContract({ address: c.address, abi: c.abi, functionName: "payout", args: ["0x000000000000000000000000000000000000dEaD", 1n, auth] });
    assert.fail("payout simulated successfully");
  } catch (e) {
    assert.equal(explain(e)?.name, "PrimaryUnavailable");
  }
});

test("report recognizes the drill vault, re-reads its evidence, and establishes nothing about other code", async () => {
  const r = await inspectContinuity(client, drill.vault as Address, { evidence: [{ name: "g3-live-drill.json", json: drill }] });
  const basis = Object.fromEntries(r.properties.map((p) => [p.property, p.basis]));
  assert.equal(r.recognizedAs, "BedrockVault (bedrock-core/0.1.0)");
  assert.equal(basis["code"], "recognized");
  assert.equal(basis["family diversity"], "recognized");
  assert.equal(basis["evidence g3-live-drill.json"], "evidence");
  assert.equal(basis["recovery if the hash family fails"], "unsupported");

  const a = await inspectContinuity(client, challenge.A as Address);
  assert.deepEqual(a.properties.map((p) => [p.property, p.basis]), [["Bedrock interface", "unknown"]]);
  const none = await inspectContinuity(client, drill.relayer as Address);
  assert.deepEqual(none.properties.map((p) => p.basis), ["unknown"]);
});
