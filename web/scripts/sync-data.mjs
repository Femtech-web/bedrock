// Derives web/data/*.json and public/og.png from the repository's records, so the site cannot drift from
// the docs. Every number on the site comes from here or from a read of diana in the visitor's browser.
//   node scripts/sync-data.mjs              write
//   node scripts/sync-data.mjs --check      fail if anything committed is out of date
//   node scripts/sync-data.mjs --if-present skip quietly when the repository's records are not available
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, posix, relative } from "node:path";

const root = new URL("../..", import.meta.url).pathname;
const web = new URL("..", import.meta.url).pathname;
const REPO = "https://github.com/Femtech-web/bedrock";
const check = process.argv.includes("--check");

if (!existsSync(join(root, "docs/results"))) {
  if (process.argv.includes("--if-present")) {
    console.log("sync-data: repository records not found, using the committed web/data");
    process.exit(0);
  }
  throw new Error("repository records not found");
}

const read = (p) => readFileSync(join(root, p), "utf8");
const json = (p) => JSON.parse(read(p));
const outputs = new Map();
const write = (name, value) => outputs.set(join(web, "data", name), JSON.stringify(value, null, 1) + "\n");

function files(dir, pattern) {
  const out = [];
  for (const name of readdirSync(join(root, dir))) {
    const p = posix.join(dir, name);
    if (statSync(join(root, p)).isDirectory()) out.push(...files(p, pattern));
    else if (pattern.test(name)) out.push(p);
  }
  return out;
}

/** Turns a doc's relative markdown links into repository URLs, so they work on the site. */
function absolutize(text, fromDoc) {
  return text.replace(/\]\(([^)\s]+)\)/g, (m, href) => {
    if (/^(https?:|mailto:)/.test(href)) return m;
    const [path, hash] = href.split("#");
    if (!path) return `](${REPO}/blob/main/${fromDoc}#${hash})`;
    const target = posix.normalize(posix.join(posix.dirname(fromDoc), path));
    const kind = existsSync(join(root, target)) && statSync(join(root, target)).isDirectory() ? "tree" : "blob";
    return `](${REPO}/${kind}/main/${target}${hash ? `#${hash}` : ""})`;
  });
}

function section(text, heading) {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.trim() === heading);
  if (start < 0) throw new Error(`missing section ${heading}`);
  const level = heading.match(/^#+/)[0].length;
  const end = lines.findIndex((l, i) => i > start && /^#+ /.test(l) && l.match(/^#+/)[0].length <= level);
  return lines.slice(start + 1, end < 0 ? undefined : end);
}

/** Top-level "- **Title** body" bullets, with any nested bullets kept as a list. */
function bullets(lines, doc) {
  const out = [];
  for (const line of lines) {
    if (line.startsWith("- ")) {
      const m = line.slice(2).match(/^\*\*(.+?)\*\*\s*(.*)$/);
      out.push(m ? { title: absolutize(m[1], doc), body: absolutize(m[2], doc), items: [] } : { title: "", body: absolutize(line.slice(2), doc), items: [] });
    } else if (/^\s+- /.test(line) && out.length) {
      out.at(-1).items.push(absolutize(line.trim().slice(2), doc));
    }
  }
  return out;
}

function tableRows(lines, doc) {
  return lines
    .filter((l) => l.startsWith("|") && !/^\|[-| ]+\|$/.test(l))
    .slice(1)
    .map((l) => l.trim().replace(/^\||\|$/g, "").split(" | ").map((c) => absolutize(c.trim(), doc)));
}

function must(re, text, what) {
  const m = text.match(re);
  if (!m) throw new Error(`could not find ${what}`);
  return m;
}

const readme = read("README.md");
const guarantees = read("docs/guarantees.md");
const audit = read("docs/AUDIT.md");
const integration = read("docs/integration.md");

// ---- records ----
const latest = json("deployments/diana/latest.json");
const challengeDeploy = json("deployments/diana/challenge.json");
const challengeLive = json("docs/results/challenge-live.json");
const drill = json("docs/results/g3-live-drill.json");
const liveGas = json("docs/results/g1-g2-live.json");
const lmsGas = json("docs/results/g1-lms-gas.json").lms6_ots3;
const mutants = json("docs/results/mutants.json");
const baselines = json("docs/results/baselines.json");
const exposure = json("docs/results/g4-exposure-live.json");
const exposureResponse = existsSync(join(root, "docs/results/g4-exposure-response.json")) ? json("docs/results/g4-exposure-response.json") : null;
const verifyLive = json("docs/results/verify-live.json");
const windows = json("docs/results/windows-live.json");
const keys = json("challenge/keys.json");
const vectors = json("fixtures/lmsgo/vectors.json");

const tx = (t) => ({ label: t.label, hash: t.hash, block: Number(t.block), gasUsed: Number(t.gasUsed), from: t.from.toLowerCase() });
const roles = Object.fromEntries(windows.roles.map((r) => [r.role, r.evmAddress.toLowerCase()]));

write("deployment.json", {
  deployedAt: latest.deployedAt,
  owner: latest.owner.toLowerCase(),
  vault: latest.BedrockVault,
  mldsaVerifier: latest.MLDSAVerifier,
  lmsVerifier: latest.LMSVerifier,
  policy: latest.policy,
  delays: { dualActivation: Number(latest.dualActivationDelay), withdrawal: Number(latest.withdrawalDelay), obligation: Number(latest.obligationDelay) },
  transactions: latest.transactions.map((t) => ({ ...tx(t), address: t.address })),
  roles,
});

write("challenge.json", {
  vaults: { A: challengeDeploy.A, B: challengeDeploy.B, C: challengeDeploy.C },
  fundedEach: challengeDeploy.fundedEach,
  policy: challengeDeploy.policy,
  stillHolds: must(/C still holds ([\d.]+) QOR/, readme, "C's balance in the README")[1],
  simulation: challengeLive.simulation,
  cPrimaryKey: keys.C_primary.publicKey,
  events: challengeLive.events.map((e) => ({
    at: e.at,
    block: Number(e.block),
    ...(e.status && { status: e.status }),
    ...(e.attempt && { attempt: e.attempt, outcome: e.outcome }),
    ...(e.reason && { reason: e.reason }),
    ...(e.response && { response: e.response }),
    ...(e.tx && { tx: tx(e.tx) }),
  })),
  deployTxs: challengeDeploy.transactions.map(tx),
});

write("drill.json", {
  ranAt: drill.ranAt,
  simulation: drill.simulation,
  vault: drill.vault,
  relayer: drill.relayer.toLowerCase(),
  summary: drill.summary,
  transactions: drill.transactions.map(tx),
  checks: drill.checks,
  finalManifest: { mode: drill.finalManifest.mode, epoch: Number(drill.finalManifest.epoch), recoveryNextLeaf: drill.finalManifest.recoveryNextLeaf },
});

const exposureStep = (e) => ({
  vault: e.vault,
  period: e.period,
  from: e.from ?? "attacker",
  attempt: e.attempt,
  outcome: e.outcome === "refused" ? "refused" : "sent",
  ...(e.reason && { reason: e.reason }),
  ...(e.tx && { tx: tx(e.tx) }),
});
const taken = (v, period) =>
  exposure.events
    .filter((e) => e.vault === v && e.period === period && e.outcome !== "refused")
    .reduce((sum, e) => sum + Number(must(/payout ([\d.]+) QOR/, e.attempt, "payout amount")[1]), 0);
const periods = [...new Set(exposure.events.map((e) => e.period).filter((p) => p !== null))];
write("exposure.json", {
  vaults: { P: exposure.vaults.P.address, B: exposure.vaults.B.address },
  periodLimit: exposure.policies.P.periodLimit,
  periodLength: Number(exposure.policies.P.periodLength),
  cap: exposure.policies.B.cap,
  fundedEach: exposure.fundedEach,
  ranAt: exposure.ranAt,
  summary: exposure.summary,
  periods: periods.map((p) => ({
    period: p,
    P: taken("P", p),
    B: taken("B", p),
    refusedB: exposure.events.find((e) => e.vault === "B" && e.period === p && e.outcome === "refused" && taken("B", p) === 0)?.reason ?? null,
  })),
  otherPaths: exposure.events.filter((e) => e.period === null).map(exposureStep),
  checks: exposure.checks,
  response: exposureResponse && { ranAt: exposureResponse.ranAt, summary: exposureResponse.summary, events: exposureResponse.events.map(exposureStep), checks: exposureResponse.checks },
});

const designs = [
  ["A_conventional", "A", "Single ML-DSA key", "one key controls everything and rotates itself"],
  ["B_mldsaGuardian", "B", "ML-DSA + ML-DSA guardian", "Bedrock's rules, second root from the same family"],
  ["D1_ozMultiSigner1of2", "D1", "OpenZeppelin multi-signer, 1-of-2", "MultiSignerERC7913 5.6.1 with an ML-DSA and an LMS signer"],
  ["D2_ozMultiSigner2of2", "D2", "OpenZeppelin multi-signer, 2-of-2", "both families sign every operation"],
  ["D3_ozMultiSigner2of3", "D3", "OpenZeppelin multi-signer, 2-of-3", "one ML-DSA and two LMS signers"],
  ["C_bedrock", "C", "Bedrock", "ML-DSA primary, LMS recovery root"],
];
const scenarios = [
  ["K_keyCompromise", "K"],
  ["F_forgeries", "F"],
  ["O_outage", "O"],
];
write("baselines.json", {
  treasury: "20",
  designs: designs.map(([key, id, name, detail]) => ({
    id,
    name,
    detail,
    lmsPerPayout: baselines[`${key}/K_keyCompromise`].lmsSignaturesPerRoutinePayout ?? 0,
    cells: Object.fromEntries(
      scenarios.map(([s, k]) => {
        const r = baselines[`${key}/${s}`];
        return [k, { take: String(BigInt(r.attackerTakeWei) / 10n ** 18n), payout: r.legitimatePayoutAfterResponse, control: r.ownerControlsAfterResponse }];
      }),
    ),
  })),
});

const stageScores = [...audit.matchAll(/score (\d+)\/100/g)].map((m) => Number(m[1]));
const scopedByRole = windows.roles.map((r) => ({
  role: r.role,
  windows: r.windows.length,
  scoped: r.windows.filter((w) => w.scope !== "unscoped").length,
}));
const [, agree, total] = must(/(\d+) \/ (\d+) verdicts agree/, readme, "lms-go agreement").map(Number);
if (total !== vectors.cases.length) throw new Error("README lms-go count differs from the fixtures");

write("evidence.json", {
  tests: Number(must(/(\d+) Foundry tests/, readme, "test count")[1]),
  invariants: must(/(\d+) invariants, each over ([\d,]+) random calls/, readme, "invariant campaign").slice(1, 3),
  lmsgo: { agree, total },
  mutants: {
    ranAt: mutants.ranAt,
    caught: mutants.mutants.filter((m) => m.caught).length,
    total: mutants.mutants.length,
    list: mutants.mutants.map((m) => ({ mutant: m.mutant, file: m.file, failing: m.failingTests.length, suite: m.suite })),
  },
  drill: drill.summary,
  verifyLive: { checkedAt: verifyLive.checkedAt, passed: verifyLive.passed, failed: verifyLive.failed, latestBlock: verifyLive.latestBlock },
  gas: {
    lmsLocal: { min: lmsGas.minGas, mean: lmsGas.meanGas, max: lmsGas.maxGas, samples: lmsGas.samples, signatureBytes: lmsGas.signatureBytes },
    lmsLive: tx(liveGas.lms.tx),
    mldsaLive: tx(liveGas.mldsa.tx),
  },
  windows: { total: scopedByRole.reduce((a, r) => a + r.windows, 0), byRole: scopedByRole },
  qcai: stageScores,
});

// ---- documents ----
const inv = section(guarantees, "## The invariant");
const strength = section(guarantees, "## How strong the evidence is");
write("docs.json", {
  quote: must(/^> (.+)$/m, readme, "the README quote")[1],
  howItWorks: bullets(section(readme, "## How it works"), "README.md"),
  limits: bullets(section(readme, "## Limits"), "README.md"),
  why: section(readme, "## Why").filter((l) => l.trim()).map((l) => absolutize(l, "README.md")),
  roots: tableRows(section(guarantees, "## Setting"), "docs/guarantees.md").slice(0, 2),
  invariant: {
    lead: inv.find((l) => l.startsWith("> For every")).slice(2),
    clauses: inv.filter((l) => /^> \d\./.test(l)).map((l) => l.replace(/^> \d\.\s*/, "")),
    asymmetry: absolutize(inv.find((l) => l.startsWith("The roots are deliberately asymmetric")), "docs/guarantees.md"),
    properties: tableRows(inv, "docs/guarantees.md").map(([id, property, enforced, evidence]) => {
      const m = property.match(/^\*\*(.+?)\*\*\s*(.*)$/);
      return { id, title: m[1].replace(/\.$/, ""), body: m[2], enforced, evidence };
    }),
  },
  strength: bullets(strength, "docs/guarantees.md"),
  nonGuarantees: bullets(section(guarantees, "## Non-guarantees"), "docs/guarantees.md"),
  install: must(/## 0\. Install[\s\S]*?```sh\n([\s\S]*?)```/, integration, "the install commands")[1].trimEnd(),
  integration: must(/```solidity\n((?:import .*\n)*\n?contract Treasury[\s\S]*?)```/, integration, "the integration example")[1].trimEnd(),
  pqcUse: tableRows(section(audit, "## Post-quantum design (for the reviewer)"), "docs/AUDIT.md").map(([call, where, protects, tests]) => ({ call, where, protects, tests })),
});

// ---- the live verification plan: a port of scripts/validation/verify-live.py ----
const DOCS = ["README.md", "challenge/README.md", ...readdirSync(join(root, "docs")).filter((f) => f.endsWith(".md")).sort().map((f) => `docs/${f}`)];
const recorded = new Map();
const walk = (o, source) => {
  if (Array.isArray(o)) return o.forEach((v) => walk(v, source));
  if (o && typeof o === "object") {
    if (typeof o.hash === "string" && /^0x[0-9a-fA-F]{64}$/.test(o.hash) && !recorded.has(o.hash.toLowerCase())) {
      recorded.set(o.hash.toLowerCase(), { source, label: o.label ?? null, gasUsed: o.gasUsed ?? null, block: o.block ?? null });
    }
    Object.values(o).forEach((v) => walk(v, source));
  }
};
const recordFiles = [...files("docs/results", /\.json$/).sort(), ...files("deployments/diana", /\.json$/).filter((f) => dirname(f) === "deployments/diana").sort()];
for (const f of recordFiles) if (!f.endsWith("verify-live.json")) walk(json(f), f);

const cites = [];
const links = [];
for (const doc of DOCS) {
  for (const line of read(doc).split("\n")) {
    for (const [, h] of line.matchAll(/\/tx\/(0x[0-9a-fA-F]{64})/g)) {
      const cells = line.startsWith("|") ? line.trim().replace(/^\|+|\|+$/g, "").split("|").map((c) => c.trim()) : [];
      const last = cells.at(-1);
      cites.push({ doc, hash: h.toLowerCase(), stated: last && /^[\d,]+$/.test(last) ? Number(last.replace(/,/g, "")) : null });
    }
    for (const [, a] of line.matchAll(/\/address\/(0x[0-9a-fA-F]{40})/g)) {
      const s = line.match(/([\d,]+) to deploy/);
      links.push({ doc, address: a, stated: s ? Number(s[1].replace(/,/g, "")) : null });
    }
  }
}
write("review.json", json("docs/results/review-2026-12-02.json"));

write("verify-plan.json", {
  rpc: verifyLive.rpc,
  recorded: [...recorded].map(([hash, r]) => ({ hash, ...r })),
  cites,
  links,
  challenge: {
    vaults: { A: challengeDeploy.A, B: challengeDeploy.B, C: challengeDeploy.C },
    expected: { A: "0", B: "0", C: String(BigInt(Math.round(Number(must(/C still holds ([\d.]+) QOR/, readme, "C's balance")[1]) * 1e6)) * 10n ** 12n) },
    primaryKey: keys.C_primary.publicKey,
  },
  cli: { checkedAt: verifyLive.checkedAt, passed: verifyLive.passed, failed: verifyLive.failed, latestBlock: verifyLive.latestBlock },
});

// ---- the cover image ----
const og = readFileSync(join(root, "docs/assets/featured.png"));
outputs.set(join(web, "public/og.png"), og);

let stale = 0;
let written = 0;
for (const [path, content] of outputs) {
  const current = existsSync(path) ? readFileSync(path) : null;
  const same = current && Buffer.compare(current, Buffer.isBuffer(content) ? content : Buffer.from(content)) === 0;
  if (same) continue;
  if (check) {
    console.error(`out of date: ${relative(web, path)}`);
    stale++;
  } else {
    writeFileSync(path, content);
    written++;
  }
}
if (check && stale) {
  console.error("run `pnpm sync-data` in web/");
  process.exit(1);
}
console.log(check ? "sync-data: web/data matches the repository's records" : `sync-data: ${written} of ${outputs.size} files updated`);
