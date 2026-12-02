import type { Metadata } from "next";
import baselines from "@/data/baselines.json";
import drill from "@/data/drill.json";
import evidence from "@/data/evidence.json";
import plan from "@/data/verify-plan.json";
import review from "@/data/review.json";
import { VerifyRunner } from "@/components/VerifyRunner";
import { Command, Disclose, Ext, Kicker, PageHead, SectionHead, Source, STATUS, Status, type StatusKind } from "@/components/ui";
import { int } from "@/lib/format";
import { source } from "@/lib/site";

export const metadata: Metadata = {
  title: "Verify",
  description: "Run the same read-only checks as make verify-live against diana from your browser, then inspect every result by how it was established.",
};

const LEGEND: StatusKind[] = ["live", "onchain", "reference", "local", "builder", "timeout", "incomplete", "unsupported", "unestablished"];

const RECORDS = [
  ["docs/results/challenge-live.json", "the public challenge: every attempt, refusal and response"],
  ["docs/results/g3-live-drill.json", `the incident drill: ${drill.transactions.length} transactions and ${drill.checks.length} checks`],
  ["docs/results/g1-g2-live.json", "LMS and ML-DSA-87 verification in real diana transactions"],
  ["docs/results/g4-exposure-live.json", "the cumulative cap across five periods, and its response"],
  ["docs/results/baselines.json", "the four-design comparison"],
  ["docs/results/mutants.json", "the planted defects and the tests that caught them"],
  ["docs/results/review-2026-12-02.json", "the separate review: every check, its status and bound, findings and decisions"],
  ["docs/results/g1-lms-gas.json", `local LMS gas over ${evidence.gas.lmsLocal.samples} signatures per parameter set`],
  ["docs/results/windows-live.json", "every EVM window the four roles opened, and its scope"],
  ["docs/results/pqcverify-empty-message.json", "the empty-message pqcVerify replay, with controls"],
  ["docs/results/verify-live.json", "the last make verify-live run"],
  ["deployments/diana/", "addresses, policies and deployment transactions"],
];

type Row = (typeof review.results)[number];

function ReviewRow({ r }: { r: Row }) {
  return (
    <li className="grid grid-cols-1 gap-x-8 gap-y-2 py-5 first:pt-0 md:grid-cols-[1fr_auto]">
      <div className="min-w-0">
        <p className="text-[0.95rem] text-ink">{r.check}</p>
        {"scope" in r && r.scope && <p className="mt-1 text-[0.85rem] text-idle">{r.scope}</p>}
        <p className="mt-2 text-[0.92rem] leading-relaxed text-ink-2">{r.outcome}</p>
        {"bound" in r && r.bound && <p className="mt-1 font-mono text-[0.72rem] text-idle">bound: {r.bound}</p>}
        {"note" in r && r.note && <p className="mt-1.5 text-[0.84rem] leading-relaxed text-muted">{r.note}</p>}
        <p className="mt-2">
          <Source path={r.source.replace(/#.*$/, "")} label={r.source.split("/").pop()} />
        </p>
      </div>
      <div className="md:pt-0.5">
        <Status kind={r.status as StatusKind} />
      </div>
    </li>
  );
}

const rows = (areas: string[], incomplete = false) =>
  review.results.filter((r) => areas.includes(r.area) && (r.status === "incomplete" || r.status === "timeout") === incomplete);

export default function VerifyPage() {
  const [stage1, stage2] = evidence.qcai;
  const crypto = rows(["LMS verifier"]);
  const properties = rows(["Contracts", "Exposure budget", "Core, symbolic", "Vault, symbolic", "Budget, symbolic", "Budget, model checker", "Test suite"]);
  const open = review.results.filter((r) => r.status === "incomplete" || r.status === "timeout");
  return (
    <div className="shell">
      <PageHead kicker="Verify" title="Check it yourself.">
        <p>
          Your browser runs the checks of <code className="inline-code">make verify-live</code> against diana&rsquo;s public RPC: every recorded
          transaction, every cited gas figure, and the challenge&rsquo;s state. It only reads. It never signs or sends a transaction.
        </p>
      </PageHead>

      <VerifyRunner plan={plan} />

      <section className="mt-24">
        <SectionHead kicker="The evidence, by what it shows" title="What is established, and how.">
          <p>
            Each result says how it was established. Weaker statuses say so, and open or incomplete checks are listed with the results, not after them.{" "}
            <a href="#statuses" className="link">
              What each status means
            </a>
            .
          </p>
        </SectionHead>

        <div className="mt-12">
          <Disclose
            id="crypto"
            summary="Cryptographic correctness"
            meta={<Status kind="reference">{`${int(evidence.lmsgo.agree)} / ${int(evidence.lmsgo.total)} fixture verdicts agree`}</Status>}
          >
            <p className="mb-6 max-w-3xl text-[0.95rem] leading-relaxed text-muted">
              The contract&rsquo;s LMS verifier agrees with Trail of Bits&rsquo; independent lms-go: {evidence.lmsgo.agree} of {evidence.lmsgo.total}{" "}
              fixture verdicts, and every verdict of the review below across all 20 supported parameter sets. H25 is checked at its last leaf with a random
              authentication path; no full H25 key was generated.
            </p>
            <ul className="divide-y divide-rule-soft">
              {crypto.map((r) => (
                <ReviewRow key={r.check} r={r} />
              ))}
            </ul>
          </Disclose>

          <Disclose id="live" summary="Live application execution on diana" meta={<Status kind="onchain">{`${evidence.verifyLive.passed} / ${evidence.verifyLive.passed + evidence.verifyLive.failed} re-read`}</Status>}>
            <ul className="max-w-3xl space-y-3 text-[0.95rem] leading-relaxed text-muted">
              <li>
                <span className="text-ink">Recovery drill.</span> {evidence.drill} over {drill.transactions.length} transactions.{" "}
                <a href="/drill" className="link">
                  Timeline
                </a>
              </li>
              <li>
                <span className="text-ink">Public challenge.</span> Two vaults emptied with published keys; Bedrock&rsquo;s held and retired the key.{" "}
                <a href="/challenge" className="link">
                  Live state
                </a>
              </li>
              <li>
                <span className="text-ink">Exposure cap.</span> Five periods with one copied key; the cap refused everything past it.{" "}
                <a href="/compare#exposure" className="link">
                  Ledger
                </a>
              </li>
              <li>
                <span className="text-ink">Gas in real transactions.</span> {int(evidence.gas.lmsLive.gasUsed)} gas for an LMS verification;{" "}
                {int(evidence.gas.mldsaLive.gasUsed)} for ML-DSA-87 through pqcVerify.
              </li>
            </ul>
            <p className="mt-5 text-[0.88rem] text-muted">
              <code className="inline-code">make verify-live</code> re-read all of it on {evidence.verifyLive.checkedAt.slice(0, 10)}, and the runner at the
              top of this page re-reads it now.
            </p>
          </Disclose>

          <Disclose id="properties" summary="Continuity and exposure properties" meta={<Status kind="local">{`${evidence.tests} tests · ${evidence.mutants.caught} / ${evidence.mutants.total} defects caught`}</Status>}>
            <p className="mb-6 max-w-3xl text-[0.95rem] leading-relaxed text-muted">
              Hostile verifiers, re-entry, fuzzed charge histories, and symbolic checks bounded as stated. A bounded check covers only its bound.
            </p>
            <ul className="divide-y divide-rule-soft">
              {properties.map((r) => (
                <ReviewRow key={r.check} r={r} />
              ))}
            </ul>
          </Disclose>

          <Disclose id="baselines" summary="Comparative baselines" meta={<Status kind="local">four designs, three failures</Status>}>
            <p className="max-w-3xl text-[0.95rem] leading-relaxed text-muted">
              The same attacks against four designs, each holding a {baselines.treasury} QOR treasury in local Foundry tests. Where another design does
              better, the comparison says so first.{" "}
              <a href="/compare" className="link">
                The comparison
              </a>{" "}
              · <Source path="docs/results/baselines.json" />
            </p>
          </Disclose>

          <Disclose id="review" summary="Independent security examination" meta={<span className="font-mono text-[0.68rem] tracking-[0.06em] text-muted uppercase">not an audit</span>}>
            <div className="grid max-w-4xl grid-cols-1 gap-10 lg:grid-cols-2">
              <div className="space-y-3 text-[0.95rem] leading-relaxed text-muted">
                <p>
                  <span className="text-ink">
                    QCAI scored {stage1}, then {stage2}.
                  </span>{" "}
                  QoreChain&rsquo;s AI auditor reviewed the contracts twice. Working through the first report led to one fix: the core accepts a
                  verifier&rsquo;s answer only as the whole canonical word. Every finding has a response and a test.
                </p>
                <p>
                  <span className="text-ink">A separate AI-assisted review ({review.date}).</span> {review.independence} It found four informational
                  issues and changed no contract code.
                </p>
                <p className="flex flex-wrap gap-x-5 gap-y-1 pt-1">
                  <Source path="docs/AUDIT.md" />
                  <Source path="docs/audit/" label="both QCAI reports" />
                  <Source path="contracts/evm/test/review/" label="review tests" />
                </p>
              </div>
              <div>
                <Kicker>Findings · informational, no contract change</Kicker>
                <ul className="mt-4 space-y-4">
                  {review.findings.map((f) => (
                    <li key={f.id}>
                      <p className="text-[0.93rem] text-ink">
                        <span className="mr-2 font-mono text-[0.72rem] text-muted">{f.id}</span>
                        {f.title}
                      </p>
                      <p className="mt-1 text-[0.86rem] leading-relaxed text-muted">{f.decision}</p>
                    </li>
                  ))}
                </ul>
                <Ext href={`${source("docs/AUDIT.md")}#reassessment-of-the-findings`} className="mt-4 inline-block text-[0.86rem]">
                  Impact, remedies and decisions for each
                </Ext>
              </div>
            </div>
          </Disclose>

          <Disclose id="limits" open summary="Limitations and open checks" meta={<Status kind="incomplete">{`${open.length} open · ${review.notEstablished.length} not established`}</Status>}>
            <p className="mb-6 max-w-3xl text-[0.95rem] leading-relaxed text-muted">
              A solver timeout or an unfinished run is neither a proof nor a counterexample. Nothing listed here is established.
            </p>
            <ul className="divide-y divide-rule-soft">
              {open.map((r) => (
                <ReviewRow key={r.check} r={r} />
              ))}
            </ul>
            <Kicker className="mt-10">Not established</Kicker>
            <ul className="mt-4 divide-y divide-rule-soft">
              {review.notEstablished.map((n) => (
                <li key={n.property} className="grid grid-cols-1 gap-x-8 gap-y-2 py-4 md:grid-cols-[1fr_auto]">
                  <div>
                    <p className="text-[0.95rem] text-ink">{n.property}</p>
                    <p className="mt-1 text-[0.86rem] leading-relaxed text-muted">{n.note}</p>
                  </div>
                  <div>
                    <Status kind={n.status as StatusKind} />
                  </div>
                </li>
              ))}
            </ul>
          </Disclose>
        </div>
      </section>

      <section className="mt-24 grid grid-cols-1 gap-12 lg:grid-cols-[0.8fr_1.2fr]">
        <SectionHead kicker="Offline" title="Everything else runs on a laptop.">
          <p>Requirements: Foundry, Go 1.24 or later, Node 20 or later with pnpm, Python 3.</p>
        </SectionHead>
        <div className="min-w-0 self-end rounded-xl border border-rule-soft bg-sunk px-5 py-2">
          <Command note={`RFC vectors via lms-go, ${evidence.tests} Foundry tests, signer tests under -race`}>make verify</Command>
          <Command note={`${evidence.mutants.total} planted defects, each must be caught`}>make mutants</Command>
          <Command note="every live claim, read-only">make verify-live</Command>
          <Command note="deployed bytecode matches this source (in tools/)">pnpm manifest check</Command>
        </div>
      </section>

      <section className="mt-20">
        <Disclose id="statuses" summary="What each status on this site means">
          <dl className="grid grid-cols-1 gap-x-10 gap-y-4 md:grid-cols-2">
            {LEGEND.map((k) => (
              <div key={k} className="grid grid-cols-1 items-start gap-1.5 sm:grid-cols-[14rem_1fr] sm:gap-4">
                <dt>
                  <Status kind={k} />
                </dt>
                <dd className="text-[0.88rem] leading-relaxed text-muted">{STATUS[k].meaning}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-6 text-[0.85rem] text-muted">
            Machine-readable: <Source path="docs/results/review-2026-12-02.json" /> carries the same statuses, outcomes and bounds.
          </p>
        </Disclose>
        <Disclose id="records" summary="Every results file" meta={<span className="font-mono text-[0.72rem] text-muted">{RECORDS.length} records</span>}>
          <ul className="divide-y divide-rule-soft">
            {RECORDS.map(([path, about]) => (
              <li key={path} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-baseline sm:justify-between sm:gap-6">
                <Source path={path} />
                <span className="text-[0.88rem] text-muted sm:text-right">{about}</span>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-[0.86rem] text-muted">
            Why some hashes sit under <code className="inline-code">run-1/</code> and <code className="inline-code">run-2a-aborted/</code>:{" "}
            <Ext href={`${source("docs/results/README.md")}#runs`}>docs/results/README.md</Ext>.
          </p>
        </Disclose>
      </section>
    </div>
  );
}
