/**
 * pnpm window register <role>                     register the role's ML-DSA-87 key
 * pnpm window open <role> [--targets a,b] [--blocks n] [--txs n] [--qor v] [--gas g]
 * pnpm window fund <from> <toRole> <qor>          native-lane transfer between roles
 */
import { account, isRole, type Role } from "../lib/accounts.js";
import { openWindow, registerPqcKey, sendQor } from "../lib/native.js";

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
} else {
  console.error("usage: pnpm window <register|open|fund> ...");
  process.exitCode = 2;
}
