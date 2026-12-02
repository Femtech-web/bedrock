#!/usr/bin/env bash
# Installs the packed SDK (or, with --registry, the published package from npm)
# into an empty project outside the repository and uses it the way an outside
# developer would: library, CLI, and Solidity sources. Reads diana; sends nothing.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

if [ "${1:-}" = "--registry" ]; then
  pkg="bedrock-continuity@$(node -p 'require(process.argv[1]).version' "$here/package.json")"
else
  (cd "$here" && pnpm -s pack --pack-destination "$work" >/dev/null)
  pkg="$(ls "$work"/bedrock-continuity-*.tgz)"
fi
cd "$work"
npm init -y >/dev/null && npm pkg set type=module >/dev/null
npm install --silent --registry=https://registry.npmjs.org/ "$pkg" viem@2.58.8

cat > read.mjs <<'JS'
import { createPublicClient, http } from "viem";
import { actionHash, createVault, diana, reason } from "bedrock-continuity";
const vault = createVault({ client: createPublicClient({ chain: diana, transport: http() }), address: "0x0e1c072332178bdd904967b2d322747bad6d8e8e" });
const m = await vault.manifest();
const r = reason("drill:simulated-mldsa-failure");
const local = actionHash({ type: "declareIncident", reason: r });
const chain = await vault.read("incidentAction", ["0x0000000000000000000000000000000000000000", `0x${"0".repeat(64)}`, r]);
if (m.mode !== "Recovery" || local !== chain) throw new Error("unexpected drill vault state or action hash");
console.log(`library: drill vault ${m.mode}, epoch ${m.epoch}; incident action matches the contract`);
JS
node read.mjs
npx bedrock-continuity inspect 0x398035f1899068e331c7c62b885f0bc3d3d925bb | sed -n 2p | sed 's/^/cli: challenge vault C /'
cp "$here/../docs/results/g3-live-drill.json" drill.json
npx bedrock-continuity receipts drill.json | tail -1 | sed 's/^/cli: drill receipts /'
npx bedrock-continuity report 0x0e1c072332178bdd904967b2d322747bad6d8e8e --evidence drill.json --json > report.json
node -e 'const r = JSON.parse(require("fs").readFileSync("report.json", "utf8")); const b = Object.fromEntries(r.properties.map((p) => [p.property, p.basis])); if (b.code !== "recognized" || b["evidence drill.json"] !== "evidence") throw new Error("report"); console.log(`cli: report recognizes ${r.recognizedAs}; drill evidence re-read`)'

mkdir -p src
printf '[profile.default]\nsrc = "src"\nlibs = ["node_modules"]\nremappings = ["bedrock-continuity/=node_modules/bedrock-continuity/"]\n' > foundry.toml
python3 - "$here/../docs/integration.md" <<'PY'
import re, sys
s = open(sys.argv[1]).read()
code = re.search(r"```solidity\n((?:import .*\n)*\n?contract Treasury[\s\S]*?)```", s).group(1)
open("src/Treasury.sol", "w").write("// SPDX-License-Identifier: MIT\npragma solidity ^0.8.28;\n\n" + code.replace('"bedrock/', '"bedrock-continuity/contracts/'))
PY
forge build >/dev/null && echo "solidity: docs/integration.md's Treasury compiles against the package's sources"
echo "fresh-project: PASS (${pkg##*/})"
