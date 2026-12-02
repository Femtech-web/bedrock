import type { Metadata } from "next";
import baselines from "@/data/baselines.json";
import { ExposureLedger } from "@/components/ExposureLedger";
import { Matrix, SCENARIOS } from "@/components/Matrix";
import { Kicker, PageHead, SectionHead, Source, SubNav } from "@/components/ui";
import { RESEARCH } from "@/lib/nav";

export const metadata: Metadata = {
  title: "Four designs, three failures",
  description: "The same attacks against a single ML-DSA key, an ML-DSA guardian, OpenZeppelin's multi-signer and Bedrock, including where the others do better.",
};

const ABOUT: Record<string, string> = {
  K: "The attacker holds a copy of one ML-DSA key. The verifier works correctly.",
  F: "The ML-DSA verifier accepts forgeries, so the attacker can sign as every ML-DSA key at once.",
  O: "The ML-DSA verifier rejects every signature, valid ones included. Nobody is attacking.",
};

const READINGS = [
  {
    who: "B equals Bedrock under key compromise.",
    body: "A second root from the same family contains one stolen key just as well. It falls with the family: under forgery, the guardian signs as readily as the primary.",
  },
  {
    who: "D2 and D3 beat Bedrock under key compromise and forgery: they lose nothing.",
    body: "They pay for it on every operation, because an ML-DSA signature alone moves nothing. Each payout spends a leaf of a stateful hash-based key (an H10 key has 1,024), so that key must be online and managed for daily use instead of kept offline. D2 also freezes when the ML-DSA verifier fails.",
  },
  {
    who: "D1 pays with ML-DSA alone, as Bedrock does, and loses everything.",
    body: "One threshold governs every operation, so a single ML-DSA signature can remove the LMS signer and lift the limit.",
  },
  {
    who: "Bedrock's contribution is the combination.",
    body: "Routine payouts need one family, and a failure of that family, key or verifier, still costs at most the budget. The other family can always retire it, and then the contract keeps paying.",
  },
];

const REPRODUCE = [
  { what: "Per-operation thresholds", how: "Signer and module changes need both families while payouts need one. OpenZeppelin 5.6.1 applies one threshold to everything." },
  { what: "A cumulative single-family cap", how: "A per-period limit lets a stolen key spend its limit every period. The total must also be capped, and only both families may reset it." },
  { what: "An incident operation", how: "A recovery-only action that retires the primary and voids every grant it left pending, across every module, in one step." },
  { what: "No call to the failed verifier", how: "After an incident the primary's verifier is never called, so a reverting or rejecting pqcVerify cannot freeze the account." },
  { what: "User rights outside authority", how: "Balances and withdrawal requests that no root can reach. This is application design, not an account feature." },
];

export default function ComparePage() {
  return (
    <div className="shell">
      <SubNav items={RESEARCH} current="/compare" />
      <PageHead kicker="The honest comparison · local Foundry tests" title="Four designs, three failures.">
        <p>
          The same attacks against designs that each hold a {baselines.treasury} QOR treasury. D is OpenZeppelin 5.6.1&rsquo;s{" "}
          <code className="inline-code">MultiSignerERC7913</code>, unmodified, holding the same ML-DSA verifier and Bedrock&rsquo;s LMS verifier. Each cell
          records what the attacker took, whether the owner still controls the treasury afterwards, and whether a legitimate payout completes.
        </p>
      </PageHead>

      <div className="grid gap-4 md:grid-cols-3">
        {SCENARIOS.map((s) => (
          <div key={s.id} className="border-t-2 border-mldsa/70 pt-4">
            <p className="font-mono text-[0.75rem] text-mldsa">{s.id}</p>
            <h2 className="mt-1.5 font-display text-[1.2rem]">{s.title}</h2>
            <p className="mt-1.5 text-[0.9rem] leading-relaxed text-muted">{ABOUT[s.id]}</p>
          </div>
        ))}
      </div>

      <div className="mt-12">
        <Matrix />
        <p className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-[0.85rem] text-muted">
          <span>Failures are simulated with mock verifiers and handed-over keys; no algorithm is broken.</span>
          <Source path="docs/results/baselines.json" />
          <Source path="contracts/evm/test/baselines/BaselineComparison.t.sol" label="BaselineComparison.t.sol" />
        </p>
      </div>

      <section className="mt-24">
        <SectionHead kicker="Reading the table" title="Where another design does better, that comes first." />
        <div className="mt-10 grid gap-x-12 gap-y-10 md:grid-cols-2">
          {READINGS.map((r, i) => (
            <div key={i} className={`border-l-2 pl-6 ${i === READINGS.length - 1 ? "border-lms" : "border-rule"}`}>
              <h3 className="font-display text-[1.2rem] leading-snug">{r.who}</h3>
              <p className="mt-2 text-[0.97rem] leading-relaxed text-muted">{r.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="exposure" className="mt-24 scroll-mt-28">
        <SectionHead kicker="Live on diana · repeated across periods" title="A period limit refills. A cap does not.">
          <p>
            The table above runs once. Here, a stolen key keeps coming back, and nobody responds. Two vaults, identical except for the cap, share one
            ML-DSA-87 key. A test account holding a copy of it took the most each vault allowed, once per period. The periods are three minutes long so
            that five fit in a quarter of an hour; the contract treats a day the same way.
          </p>
        </SectionHead>
        <ExposureLedger />
      </section>

      <section className="mt-24">
        <SectionHead kicker="With existing tools" title="What it would take to build Bedrock's guarantees on OpenZeppelin.">
          <p>Every part can be built on existing frameworks. What Bedrock adds is the five together, as one inheritable contract with tests.</p>
        </SectionHead>
        <ol className="panel mt-10 divide-y divide-rule-soft overflow-hidden">
          {REPRODUCE.map((r, i) => (
            <li key={r.what} className="grid gap-x-6 gap-y-1 px-6 py-5 sm:grid-cols-[2rem_15rem_1fr]">
              <span className="font-mono text-[0.75rem] text-idle">0{i + 1}</span>
              <span className="text-ink">{r.what}</span>
              <span className="text-[0.92rem] leading-relaxed text-muted">{r.how}</span>
            </li>
          ))}
        </ol>
        <p className="mt-4">
          <Source path="docs/paper.md#reproducing-bedrock-with-existing-tools" label="paper § 7" />
        </p>
      </section>

      <section className="mt-24 grid gap-8 border-t border-rule pt-12 md:grid-cols-[auto_1fr] md:gap-16">
        <Kicker className="pt-1">Reproduce it</Kicker>
        <div className="max-w-3xl text-[0.97rem] leading-relaxed text-ink-2">
          <p>
            <code className="inline-code">make verify</code> runs the comparison with the rest of the suite and rewrites{" "}
            <code className="inline-code">baselines.json</code>. The OpenZeppelin files are an unmodified subset of 5.6.1, with checksums you can compare
            against the published npm package.
          </p>
          <div className="mt-5 flex flex-wrap gap-x-6 gap-y-2">
            <Source path="contracts/evm/src/baselines/MultiSignerBaseline.sol" label="MultiSignerBaseline.sol" />
            <Source path="contracts/evm/lib/openzeppelin-contracts/" label="openzeppelin-contracts (checksums)" />
            <Source path="docs/paper.md#6-evaluation" label="paper § 6" />
          </div>
        </div>
      </section>
    </div>
  );
}
