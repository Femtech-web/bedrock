import type { Metadata } from "next";
import drill from "@/data/drill.json";
import evidence from "@/data/evidence.json";
import plan from "@/data/verify-plan.json";
import review from "@/data/review.json";
import { VerifyRunner } from "@/components/VerifyRunner";
import { Command, Ext, Kicker, PageHead, SectionHead, Source, STATUS, Status, type StatusKind } from "@/components/ui";
import { source } from "@/lib/site";

export const metadata: Metadata = {
  title: "Verify",
  description: "Run the same read-only checks as make verify-live against diana from your browser: every recorded transaction, every cited gas figure, and the challenge's state.",
};

const LEGEND: StatusKind[] = ["live", "onchain", "reference", "local", "builder", "timeout", "incomplete", "unsupported", "unestablished"];

const RECORDS = [
  ["docs/results/challenge-live.json", "the public challenge: every attempt, refusal and response"],
  ["docs/results/g3-live-drill.json", `the incident drill: ${drill.transactions.length} transactions and ${drill.checks.length} checks`],
  ["docs/results/g1-g2-live.json", "LMS and ML-DSA-87 verification in real diana transactions"],
  ["docs/results/baselines.json", "the four-design comparison"],
  ["docs/results/mutants.json", "the planted defects and the tests that caught them"],
  ["docs/results/review-2026-12-02.json", "the separate review: every check, its status and bound, findings and decisions"],
  ["docs/results/g1-lms-gas.json", `local LMS gas over ${evidence.gas.lmsLocal.samples} signatures per parameter set`],
  ["docs/results/windows-live.json", "every EVM window the four roles opened, and its scope"],
  ["docs/results/pqcverify-empty-message.json", "the empty-message pqcVerify replay, with controls"],
  ["docs/results/verify-live.json", "the last make verify-live run"],
  ["deployments/diana/", "addresses, policies and deployment transactions"],
];

export default function VerifyPage() {
  const [stage1, stage2] = evidence.qcai;
  return (
    <div className="shell">
      <PageHead kicker="Verify" title="Check every live claim from your browser.">
        <p>
          This page runs the checks of <code className="inline-code">make verify-live</code>, with the same rules, against diana&rsquo;s public RPC. It only
          reads receipts, code, balances and simulated calls. It never signs or sends a transaction.
        </p>
      </PageHead>

      <VerifyRunner plan={plan} />

      <section className="mt-24 grid grid-cols-1 gap-10 lg:grid-cols-2">
        <div>
          <SectionHead kicker="Offline" title="Everything else runs on a laptop.">
            <p>Requirements: Foundry, Go 1.24 or later, Node 20 or later with pnpm, Python 3.</p>
          </SectionHead>
          <div className="panel mt-8 px-5 py-2">
            <Command note={`RFC vectors via lms-go, ${evidence.tests} Foundry tests, signer tests under -race, tool typecheck`}>make verify</Command>
            <Command note={`${evidence.mutants.total} planted defects, each must be caught`}>make mutants</Command>
            <Command note="every live claim, read-only">make verify-live</Command>
            <Command note="deployed bytecode and manifest match this source (in tools/)">pnpm manifest check</Command>
          </div>
        </div>
        <div>
          <SectionHead kicker="Review record" title={`QCAI scored ${stage1}, then ${stage2}.`}>
            <p>
              QoreChain&rsquo;s AI auditor reviewed the contracts twice. Both stages raised the same five findings. Working through the first led to one
              fix: the core now accepts a verifier&rsquo;s answer only as the whole canonical word. Every finding has a response and a test in the audit
              record.
            </p>
            <p>
              A separate AI-assisted review then tested the verifier against 9,245 lms-go verdicts and the contracts against hostile verifiers,
              re-entry and a stolen recovery key, with symbolic checks. It found four informational issues and changed no code.
            </p>
          </SectionHead>
          <div className="mt-6 flex flex-wrap gap-x-6 gap-y-2">
            <Source path="docs/AUDIT.md" />
            <Source path="docs/audit/" label="both QCAI reports" />
            <Source path="contracts/evm/test/review/" label="review tests" />
            <a href="#review" className="link font-mono text-[0.78rem] text-muted">the review, check by check ↓</a>
          </div>
          <p className="mt-6 rounded-xl border border-rule bg-sunk/60 p-5 text-[0.92rem] leading-relaxed text-muted">
            <span className="font-medium text-ink">Not audited.</span> Bedrock is new code. Neither an AI review nor a passing test suite is an audit.
          </p>
        </div>
      </section>

      <section id="review" className="mt-24 scroll-mt-28">
        <SectionHead kicker={`Separate review · ${review.date}`} title="Each check, with how far it goes.">
          <p>
            {review.kind} {review.independence} No contract source changed.
          </p>
        </SectionHead>
        <div className="panel mt-8 overflow-x-auto">
          <table className="w-full min-w-[44rem] text-left text-[0.88rem]">
            <caption className="sr-only">Every check of the separate review, its outcome and its status</caption>
            <thead>
              <tr className="border-b border-rule text-[0.78rem] text-muted">
                <th scope="col" className="px-5 py-3 font-medium">Area</th>
                <th scope="col" className="px-3 py-3 font-medium">Check</th>
                <th scope="col" className="px-3 py-3 font-medium">Outcome</th>
                <th scope="col" className="px-5 py-3 text-right font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-rule-soft">
              {review.results.map((r) => (
                <tr key={r.check} className="align-top">
                  <th scope="row" className="px-5 py-3.5 font-normal whitespace-nowrap text-ink-2">{r.area}</th>
                  <td className="px-3 py-3.5 text-muted">
                    {r.check}
                    {"scope" in r && r.scope && <span className="mt-1 block text-[0.82rem] text-idle">{r.scope}</span>}
                    <span className="mt-1.5 block">
                      <Source path={r.source.replace(/#.*$/, "")} label={r.source.split("/").pop()} />
                    </span>
                  </td>
                  <td className="px-3 py-3.5 text-ink">
                    {r.outcome}
                    {"bound" in r && r.bound && <span className="mt-1 block font-mono text-[0.72rem] text-idle">bound: {r.bound}</span>}
                    {"note" in r && r.note && <span className="mt-1 block text-[0.8rem] text-muted">{r.note}</span>}
                  </td>
                  <td className="px-5 py-3.5 text-right">
                    <Status kind={r.status as StatusKind} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-12 grid grid-cols-1 gap-10 lg:grid-cols-[1.2fr_1fr]">
          <div>
            <Kicker>Findings · all informational, no contract change</Kicker>
            <ul className="mt-4 space-y-4">
              {review.findings.map((f) => (
                <li key={f.id} className="border-l-2 border-rule pl-5">
                  <p className="text-[0.95rem] text-ink">
                    <span className="mr-2 font-mono text-[0.75rem] text-lms">{f.id}</span>
                    {f.title}
                  </p>
                  <p className="mt-1 text-[0.88rem] leading-relaxed text-muted">{f.decision}</p>
                  <p className="mt-1 font-mono text-[0.7rem] [overflow-wrap:anywhere] text-idle">{f.evidence.join(" · ")}</p>
                </li>
              ))}
            </ul>
            <Ext href={`${source("docs/AUDIT.md")}#reassessment-of-the-findings`} className="mt-5 inline-block text-[0.88rem]">
              Impact, remedies and decisions for each
            </Ext>
          </div>
          <div>
            <Kicker>Not established by this review</Kicker>
            <ul className="mt-4 divide-y divide-rule-soft border-y border-rule-soft">
              {review.notEstablished.map((n) => (
                <li key={n.property} className="py-3.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <p className="text-[0.92rem] text-ink">{n.property}</p>
                    <Status kind={n.status as StatusKind} />
                  </div>
                  <p className="mt-1 text-[0.85rem] leading-relaxed text-muted">{n.note}</p>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section id="statuses" className="mt-24 scroll-mt-28">
        <SectionHead kicker="Statuses" title="What each label on this site means.">
          <p>No figure gets a bare green badge. Each says how it was established, and the weaker ones say so.</p>
        </SectionHead>
        <dl className="mt-8 grid grid-cols-1 gap-x-10 gap-y-5 md:grid-cols-2">
          {LEGEND.map((k) => (
            <div key={k} className="grid grid-cols-1 items-start gap-2 sm:grid-cols-[14rem_1fr] sm:gap-4">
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
      </section>

      <section className="mt-24">
        <Kicker>The records</Kicker>
        <ul className="panel mt-5 divide-y divide-rule-soft">
          {RECORDS.map(([path, about]) => (
            <li key={path} className="flex flex-col gap-1 px-6 py-3.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-6">
              <Source path={path} />
              <span className="text-[0.9rem] text-muted sm:text-right">{about}</span>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-[0.88rem] text-muted">
          Why some hashes sit under <code className="inline-code">run-1/</code> and <code className="inline-code">run-2a-aborted/</code>:{" "}
          <Ext href={`${source("docs/results/README.md")}#runs`}>docs/results/README.md</Ext>.
        </p>
      </section>
    </div>
  );
}
