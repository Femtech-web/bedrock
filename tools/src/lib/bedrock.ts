import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { pqcSign, type UnifiedAccount } from "@qorechain/sdk";
import {
  createPublicClient,
  createWalletClient,
  http,
  toHex,
  type Abi,
  type Address,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { evmPrivateKey, type Role } from "./accounts.js";
import { DIANA, diana } from "./network.js";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const LMS_BIN = resolve(ROOT, ".bin/bedrock-lms");
// Overrides exist for rehearsals on a local node; they must never point a
// rehearsal at the real recovery keystore.
const RECOVERY_DIR = process.env.BEDROCK_RECOVERY_DIR?.trim() || resolve(ROOT, ".secrets/recovery");
export const DEPLOYMENT = process.env.BEDROCK_DEPLOYMENT?.trim() || resolve(ROOT, "deployments/diana/latest.json");

export const Signers = { None: 0, Primary: 1, Recovery: 2, Both: 3 } as const;
export type SignerSet = (typeof Signers)[keyof typeof Signers];

export interface Authorization {
  deadline: bigint;
  primaryKey: Hex;
  primarySignature: Hex;
  recoveryKey: Hex;
  recoverySignature: Hex;
}

export function artifact(name: string, source = name): { abi: Abi; bytecode: Hex } {
  const file = resolve(ROOT, `contracts/evm/out/${source}.sol/${name}.json`);
  const json = JSON.parse(readFileSync(file, "utf8")) as { abi: Abi; bytecode: { object: Hex } };
  return { abi: json.abi, bytecode: json.bytecode.object };
}

export const publicClient: PublicClient = createPublicClient({ chain: diana, transport: http() });

export function wallet(role: Role) {
  return createWalletClient({ account: privateKeyToAccount(evmPrivateKey(role)), chain: diana, transport: http() });
}

function lms(args: string[]): Record<string, unknown> {
  const out = execFileSync(LMS_BIN, [...args, "--dir", RECOVERY_DIR], { encoding: "utf8" });
  return JSON.parse(out) as Record<string, unknown>;
}

/** Leaves this recovery key has used; a fresh key reports 0. */
export function recoveryLeavesUsed(): number {
  return lms(["status"]).nextLeaf as number;
}

export function recoveryPublicKey(): Hex {
  return lms(["pubkey"]).publicKey as Hex;
}

/** The recovery root signs through the stateful keystore, never directly. */
export function recoverySign(digest: Hex, chainHighWater: number, rotation = false): { signature: Hex; leaf: number } {
  const args = ["sign", "--digest", digest, "--chain-high-water", String(chainHighWater)];
  if (rotation) args.push("--rotation");
  const out = lms(args);
  return { signature: out.signature as Hex, leaf: out.leaf as number };
}

export function primarySign(acc: UnifiedAccount, digest: Hex): Hex {
  return toHex(pqcSign(acc.pqc.secretKey, Uint8Array.from(Buffer.from(digest.slice(2), "hex"))));
}

/**
 * Builds an authorization for `action` on `vault` from the live nonces.
 * `primary` is whoever holds a primary ML-DSA key (the owner, or in the drill
 * the simulated attacker holding a copy of it).
 */
export async function authorize(
  vault: Address,
  signers: SignerSet,
  action: Hex,
  opts: { primary?: UnifiedAccount; rotation?: boolean; ttlSeconds?: number } = {},
): Promise<Authorization> {
  const { abi } = artifact("BedrockVault");
  const block = await publicClient.getBlock();
  const deadline = block.timestamp + BigInt(opts.ttlSeconds ?? 1800);
  const digest = (await publicClient.readContract({
    address: vault,
    abi,
    functionName: "authorizationDigest",
    args: [signers, action, deadline],
  })) as Hex;
  const auth: Authorization = { deadline, primaryKey: "0x", primarySignature: "0x", recoveryKey: "0x", recoverySignature: "0x" };
  if (signers & Signers.Primary) {
    if (!opts.primary) throw new Error("primary signer required");
    auth.primaryKey = toHex(opts.primary.pqc.publicKey);
    auth.primarySignature = primarySign(opts.primary, digest);
  }
  if (signers & Signers.Recovery) {
    const highWater = Number(
      await publicClient.readContract({ address: vault, abi, functionName: "recoveryNextLeaf" }),
    );
    auth.recoveryKey = recoveryPublicKey();
    auth.recoverySignature = recoverySign(digest, highWater, opts.rotation).signature;
  }
  return auth;
}

export interface TxRecord {
  label: string;
  hash: Hex;
  block: string;
  gasUsed: string;
  status: TransactionReceipt["status"];
  from: Address;
  explorer: string;
}

export async function receipt(label: string, hash: Hex): Promise<TxRecord> {
  const r = await publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 });
  const rec: TxRecord = {
    label,
    hash,
    block: r.blockNumber.toString(),
    gasUsed: r.gasUsed.toString(),
    status: r.status,
    from: r.from,
    explorer: `${DIANA.explorer}/tx/${hash}`,
  };
  console.log(`  ${r.status === "success" ? "ok  " : "FAIL"} ${label}: ${hash} gas ${r.gasUsed} block ${r.blockNumber}`);
  if (r.status !== "success") throw new Error(`${label} reverted`);
  return rec;
}

export function readDeployment(): Record<string, string> {
  if (!existsSync(DEPLOYMENT)) throw new Error("no deployment yet: run pnpm contracts:deploy");
  return JSON.parse(readFileSync(DEPLOYMENT, "utf8")) as Record<string, string>;
}

export function writeJson(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
}

export const RESULTS = process.env.BEDROCK_RESULTS?.trim() || resolve(ROOT, "docs/results");
export const FIXTURES = resolve(ROOT, "fixtures");
