import type { Metadata } from "next";
import baselines from "@/data/baselines.json";
import { Matrix, SCENARIOS } from "@/components/Matrix";
import { Kicker, PageHead, SectionHead, Source } from "@/components/ui";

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

export default function ComparePage() {
  return (
    <div className="shell">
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
            <h2 className="mt-1.5 font-serif text-[1.2rem]">{s.title}</h2>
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
              <h3 className="font-serif text-[1.3rem] leading-snug">{r.who}</h3>
              <p className="mt-2 text-[0.97rem] leading-relaxed text-muted">{r.body}</p>
            </div>
          ))}
        </div>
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
