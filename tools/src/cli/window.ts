/**
 * pnpm window register <role>                     register the role's ML-DSA-87 key
 * pnpm window open <role> [--targets a,b] [--blocks n] [--txs n] [--qor v] [--gas g]
 * pnpm window fund <from> <toRole> <qor>          native-lane transfer between roles
 * pnpm window history                             every role's key registration and windows, from the chain
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { account, existingRoles, isRole, type Role } from "../lib/accounts.js";
import { RESULTS, ROOT, writeJson } from "../lib/bedrock.js";
import { openWindow, registerPqcKey, sendQor, sentMessages } from "../lib/native.js";
import { DIANA } from "../lib/network.js";

/** Contract addresses this repository deployed, so every window scope can be named. */
function deployedLabels(): Map<string, string> {
  const labels = new Map<string, string>();
  const sources: [string, string][] = [
    ["deployments/diana/latest.json", "run 2"],
    ["deployments/diana/challenge.json", "run 2 challenge"],
    ["docs/results/run-1/deployment.json", "run 1"],
    ["docs/results/run-1/challenge-deployment.json", "run 1 challenge"],
    ["docs/results/run-2a-aborted/deployment.json", "run 2a (aborted)"],
  ];
  for (const [file, run] of sources) {
    const path = resolve(ROOT, file);
    if (!existsSync(path)) continue;
    const d = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    for (const [name, v] of Object.entries(d)) {
      const addr = typeof v === "string" ? v : (v as { address?: unknown } | null)?.address;
      if (typeof addr === "string" && /^0x[0-9a-fA-F]{40}$/.test(addr) && name !== "owner") {
        labels.set(addr.toLowerCase(), `${run} ${name.length === 1 ? `vault ${name}` : name}`);
      }
    }
  }
  return labels;
}

async function history(): Promise<void> {
  const labels = deployedLabels();
  const roles = [];
  for (const r of existingRoles()) {
    const acc = account(r);
    const msgs = await sentMessages(acc.cosmos);
    const of = (suffix: string) => msgs.filter((m) => m.type.endsWith(suffix));
    const windows = of("MsgOpenEVMWindow").map((m) => {
      const targets = ((m.body.allowed_targets as string[] | undefined) ?? []).map((t) => t.toLowerCase());
      return {
        height: m.height,
        hash: m.hash,
        code: m.code,
        blocks: m.body.blocks,
        maxTxs: m.body.max_txs,
        maxValueUqor: m.body.max_value,
        scope: targets.length ? targets.map((t) => ({ address: t, deployed: labels.get(t) ?? "not ours" })) : "unscoped",
      };
    });
    roles.push({
      role: r,
      address: acc.cosmos,
      evmAddress: acc.evm,
      pqcKeyRegistration: of("MsgRegisterPQCKeyV2").concat(of("MsgRegisterPQCKey")).map(({ height, hash, code }) => ({ height, hash, code })),
      windows,
      evmTransactions: of("MsgEthereumTx").length,
      nativeTransfers: of("MsgSend").length,
    });
    const scoped = windows.filter((w) => w.scope !== "unscoped").length;
    console.log(`${r.padEnd(9)} ${windows.length} windows (${scoped} scoped), ${of("MsgEthereumTx").length} EVM transactions`);
  }
  writeJson(resolve(RESULTS, "windows-live.json"), {
    network: "diana (QoreChain testnet, chain id 9800)",
    readAt: new Date().toISOString(),
    source: `${DIANA.rest}/cosmos/tx/v1beta1/txs?query=message.sender='<address>'`,
    note: "Scoped windows admit EVM transactions only to the listed contracts; contract creation needs an unscoped window.",
    roles,
  });
}

function role(value: string | undefined): Role {
  if (!value || !isRole(value)) throw new Error(`unknown role ${value}`);
  return value;
}

function flag(args: string[], name: string, fallback: string): string {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1]! : fallback;
}

const [cmd, ...args] = process.argv.slice(2);
if (cmd === "register") {
  const acc = account(role(args[0]));
  const hash = await registerPqcKey(acc);
  console.log(hash ? `registered ${acc.cosmos}: ${hash}` : `${acc.cosmos} already registered`);
} else if (cmd === "open") {
  const acc = account(role(args[0]));
  const targets = flag(args, "targets", "");
  const { hash, maxValue } = await openWindow(acc, {
    blocks: BigInt(flag(args, "blocks", "600")),
    maxTxs: BigInt(flag(args, "txs", "4")),
    valueQor: Number(flag(args, "qor", "0")),
    gasPerTx: BigInt(flag(args, "gas", "3000000")),
    allowedTargets: targets ? targets.split(",") : undefined,
  });
  console.log(`window opened for ${acc.cosmos}: ${hash} (max ${maxValue} uqor${targets ? `, targets ${targets}` : ", unscoped"})`);
} else if (cmd === "fund") {
  const from = account(role(args[0]));
  const to = account(role(args[1]));
  console.log(`sent: ${await sendQor(from, to.cosmos, Number(args[2]))}`);
} else if (cmd === "history") {
  await history();
} else {
  console.error("usage: pnpm window <register|open|fund|history> ...");
  process.exitCode = 2;
}
