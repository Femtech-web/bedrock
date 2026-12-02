// Copies the Solidity sources into the package, so `bedrock-continuity/contracts/...` imports work from node_modules.
import { cpSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here, "../../contracts/evm/src");
const dest = resolve(here, "../contracts");
rmSync(dest, { recursive: true, force: true });
for (const dir of ["core", "verify", "interfaces", "examples"]) cpSync(resolve(src, dir), resolve(dest, dir), { recursive: true });
console.log("contracts: copied core, verify, interfaces, examples");
