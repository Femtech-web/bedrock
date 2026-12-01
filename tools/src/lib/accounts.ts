import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { generatePqcRecoveryCode, unifiedAccountFromSeed, type UnifiedAccount } from "@qorechain/sdk";

/**
 * Testnet-only accounts, each a role in the drill. Keys live in the
 * git-ignored .secrets/ directory and are never printed.
 */
export const ROLES = ["owner", "relayer", "attacker", "user"] as const;
export type Role = (typeof ROLES)[number];

interface StoredAccount {
  seed: string;
  recoveryCode: string;
  createdAt: string;
}

const SECRETS = resolve(dirname(fileURLToPath(import.meta.url)), "../../../.secrets");
const FILE = resolve(SECRETS, "accounts.json");

function load(): Partial<Record<Role, StoredAccount>> {
  return existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : {};
}

function save(all: Partial<Record<Role, StoredAccount>>): void {
  mkdirSync(SECRETS, { recursive: true, mode: 0o700 });
  writeFileSync(FILE, JSON.stringify(all, null, 2) + "\n", { mode: 0o600 });
  chmodSync(FILE, 0o600);
}

export function isRole(value: string): value is Role {
  return (ROLES as readonly string[]).includes(value);
}

/** Creates the role's keys from fresh OS entropy; refuses to replace existing ones. */
export function createAccount(role: Role): UnifiedAccount {
  const all = load();
  if (all[role]) throw new Error(`${role} already exists; refusing to overwrite its keys`);
  for (;;) {
    const seed = randomBytes(32);
    const recoveryCode = generatePqcRecoveryCode();
    try {
      const account = unifiedAccountFromSeed(seed, { recoveryCode });
      all[role] = { seed: seed.toString("hex"), recoveryCode, createdAt: new Date().toISOString() };
      save(all);
      return account;
    } catch {
      // Not a valid secp256k1 scalar (probability ~2^-128); draw again.
    }
  }
}

export function account(role: Role): UnifiedAccount {
  const stored = load()[role];
  if (!stored) throw new Error(`no ${role} account yet: run pnpm accounts new ${role}`);
  return unifiedAccountFromSeed(Uint8Array.from(Buffer.from(stored.seed, "hex")), {
    recoveryCode: stored.recoveryCode,
  });
}

export function evmPrivateKey(role: Role): `0x${string}` {
  const stored = load()[role];
  if (!stored) throw new Error(`no ${role} account yet`);
  return `0x${stored.seed}`;
}

export function existingRoles(): Role[] {
  const all = load();
  return ROLES.filter((r) => all[r]);
}
