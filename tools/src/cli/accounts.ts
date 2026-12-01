/**
 * pnpm accounts new [role...]   create testnet-only keys (all roles if none given)
 * pnpm accounts list            addresses, balances, PQC key and EVM window per role
 */
import { evmWindowStatus } from "@qorechain/evm";
import { fetchPqcStatus } from "@qorechain/sdk";
import { createPublicClient, formatEther, http } from "viem";
import { ROLES, account, createAccount, existingRoles, isRole } from "../lib/accounts.js";
import { DIANA, diana } from "../lib/network.js";

async function list(): Promise<void> {
  const client = createPublicClient({ chain: diana, transport: http() });
  for (const role of existingRoles()) {
    const acc = account(role);
    const [balance, pqc, window] = await Promise.all([
      client.getBalance({ address: acc.evm as `0x${string}` }),
      fetchPqcStatus({ rest: DIANA.rest, address: acc.cosmos }).catch(() => undefined),
      evmWindowStatus({ rest: DIANA.rest, address: acc.cosmos }).catch(() => undefined),
    ]);
    const key = pqc === undefined ? "unknown" : pqc.registered ? "registered" : "not registered";
    const win = !window?.found ? "none" : window.live ? `live (${window.remainingBlocks} blocks, ${window.remainingTxs} txs)` : "closed";
    console.log(`${role.padEnd(9)} ${acc.evm}  ${acc.cosmos}`);
    console.log(`${"".padEnd(9)} ${formatEther(balance)} QOR · ML-DSA-87 key ${key} · window ${win}`);
  }
}

const [cmd = "list", ...args] = process.argv.slice(2);
if (cmd === "new") {
  const roles = args.length ? args : [...ROLES];
  for (const role of roles) {
    if (!isRole(role)) throw new Error(`unknown role ${role}; use ${ROLES.join(", ")}`);
    const acc = createAccount(role);
    console.log(`${role.padEnd(9)} ${acc.evm}  ${acc.cosmos}`);
  }
} else if (cmd === "list") {
  await list();
} else {
  console.error("usage: pnpm accounts <new [role...]|list>");
  process.exitCode = 2;
}
