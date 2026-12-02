import baselines from "@/data/baselines.json";
import challenge from "@/data/challenge.json";
import drill from "@/data/drill.json";
import deployment from "@/data/deployment.json";
import docs from "@/data/docs.json";
import evidence from "@/data/evidence.json";
import exposure from "@/data/exposure.json";
import { ChallengeBoard } from "@/components/ChallengeBoard";
import { ContinuityHero } from "@/components/ContinuityHero";
import { Matrix } from "@/components/Matrix";
import { Md } from "@/components/Md";
import { Strata } from "@/components/Strata";
import { Button, Command, Ext, Family, Kicker, SectionHead, Source, Status } from "@/components/ui";
import { int, qor } from "@/lib/format";
import { source } from "@/lib/site";

const recorded = { A: "0", B: "0", C: String(BigInt(Math.round(Number(challenge.stillHolds) * 1e6)) * 10n ** 12n) };
const policy = deployment.policy;

const FAILURES = [
  { id: "K", title: "One key is stolen", body: "Someone holds a copy of the daily ML-DSA key. Nothing else is wrong." },
  { id: "F", title: "The family is forgeable", body: "Every ML-DSA signature can be forged, or the verifier accepts forgeries. Every ML-DSA key fails at once." },
  { id: "O", title: "The verifier fails", body: "The verifier rejects valid signatures. Nothing is stolen, but nothing signed with ML-DSA goes through." },
];

const DRILL_BEATS = [
  ["bg-loss", "the attacker queued a 0.1 QOR obligation and an allowance to itself"],
  ["bg-lms", "an LMS-signed incident retired the ML-DSA root; the obligation became void and the allowance unusable"],
  ["bg-ok", "the user\u2019s pending withdrawal and the pre-incident obligation paid out"],
];

/** Cumulative QOR taken from P (period limit only) and B (period limit and cap), per period of the recorded run. */
function CapChart() {
  const periods = exposure.periods;
  const cum = (k: "P" | "B") => periods.reduce<number[]>((a, p) => [...a, (a.at(-1) ?? 0) + p[k]], []);
  const p = cum("P");
  const b = cum("B");
  const max = Math.max(...p);
  const cap = Number(exposure.cap) / 1e18;
  const W = 260, H = 150, L = 8, R = 52, T = 14, B = 22;
  const x = (i: number) => L + (i * (W - L - R)) / (periods.length - 1);
  const y = (v: number) => T + (1 - v / max) * (H - T - B);
  const line = (vs: number[]) => vs.map((v, i) => `${i ? "L" : "M"}${x(i)} ${y(v)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block w-full self-center font-mono" role="img" aria-label={`Cumulative QOR taken. P, period limit only: ${p.map((v) => v.toFixed(2)).join(", ")}. B, with a ${cap} QOR cap: ${b.map((v) => v.toFixed(2)).join(", ")}, then refused.`}>
      <text x={L} y="9" fontSize="8.5" fill="var(--muted)">cumulative QOR taken, by period</text>
      <line x1={L} x2={W - R + 6} y1={y(0)} y2={y(0)} stroke="var(--rule)" strokeWidth="1" />
      <line x1={L} x2={W - R + 6} y1={y(cap)} y2={y(cap)} stroke="var(--ink-2)" strokeDasharray="3 3" strokeWidth="1" opacity="0.6" />
      <text x={L} y={y(cap) - 4} fontSize="8.5" fill="var(--muted)">cap {cap}</text>
      <path d={line(p)} fill="none" stroke="var(--loss)" strokeWidth="1.8" strokeLinejoin="round" />
      <path d={line(b)} fill="none" stroke="var(--ok)" strokeWidth="1.8" strokeLinejoin="round" />
      {p.map((v, i) => <circle key={`p${i}`} cx={x(i)} cy={y(v)} r="2.4" fill="var(--loss)" />)}
      {b.map((v, i) => periods[i].refusedB ? <path key={`b${i}`} d={`M${x(i) - 3} ${y(v) - 3}l6 6M${x(i) + 3} ${y(v) - 3}l-6 6`} stroke="var(--ok)" strokeWidth="1.4" /> : <circle key={`b${i}`} cx={x(i)} cy={y(v)} r="2.4" fill="var(--ok)" />)}
      <text x={W - R + 8} y={y(p.at(-1)!) + 3} fontSize="9" fill="var(--loss)">P {p.at(-1)!.toFixed(2)}</text>
      <text x={W - R + 8} y={y(b.at(-1)!) + 12} fontSize="9" fill="var(--ok)">B {b.at(-1)!.toFixed(2)}</text>
      {periods.map((q, i) => <text key={q.period} x={x(i)} y={H - 6} textAnchor="middle" fontSize="8.5" fill="var(--idle)">{q.period}</text>)}
    </svg>
  );
}

const PATHS = [
  { n: "01", title: "Try the live challenge", body: "Published ML-DSA keys, three vaults, one still holding.", href: "/challenge" },
  { n: "02", title: "Verify the evidence", body: "Re-read every live claim from diana in your browser.", href: "/verify" },
  { n: "03", title: "Build with Bedrock", body: "Contracts on GitHub; a typed SDK, a CLI and Bedrock Check on npm.", href: "/build" },
  { n: "04", title: "Research and threat model", body: "The invariant, the paper and what it does not claim.", href: "/how" },
];

export default function Home() {
  const [quoteA, quoteB] = docs.quote.replace(/-/g, "\u2011").split(". ");
  return (
    <>
      <section className="relative overflow-hidden">
        <div className="contours pointer-events-none absolute inset-0 [mask-image:linear-gradient(180deg,black,transparent_85%)]" aria-hidden="true" />
        <div className="shell relative grid grid-cols-1 gap-12 pt-12 pb-14 sm:pt-16 lg:grid-cols-[1.05fr_1fr] lg:gap-14 lg:pb-16">
          <div className="flex flex-col">
            <Kicker className="rise">
              <span className="eyebrow-rule mr-3 text-brand" aria-hidden="true" />
              Built on QoreChain · Post-quantum dApp
            </Kicker>
            <h1 className="rise mt-5 text-[2.4rem] leading-[1.03] sm:text-[3.3rem] lg:text-[3.6rem]" style={{ ["--d" as string]: "60ms" }}>
              Digital ownership should outlive the cryptography that protects it.
            </h1>
            <p className="rise mt-6 max-w-xl text-[1.15rem] leading-relaxed text-ink-2" style={{ ["--d" as string]: "110ms" }}>
              Bedrock gives a QoreChain contract two authority roots from independent signature families. When the daily ML-DSA-87 root can no longer
              be trusted, an offline hash-based LMS root retires it. The contract keeps operating, and users keep everything they own.
            </p>
            <p className="rise mt-6 max-w-xl border-l-2 border-lms/70 pl-4 font-serif text-[1.3rem] leading-snug text-ink" style={{ ["--d" as string]: "150ms" }}>
              {quoteA}. {quoteB.replace(/diversity\.?$/, "")}
              <em className="text-lms">diversity</em>.
            </p>
            <nav aria-label="Start here" className="rise mt-9" style={{ ["--d" as string]: "200ms" }}>
              <ul className="grid grid-cols-1 border-t border-rule sm:grid-cols-2">
                {PATHS.map((p, i) => (
                  <li key={p.n} className={`border-b border-rule ${i % 2 === 0 ? "sm:border-r sm:pr-5" : "sm:pl-5"}`}>
                    <a href={p.href} className="group flex items-start gap-3 py-4">
                      <span className="pt-[3px] font-mono text-[0.7rem] text-brand">{p.n}</span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2 text-[1rem] font-medium text-ink">
                          {p.title}
                          <span aria-hidden="true" className="text-muted transition-transform duration-200 group-hover:translate-x-1 group-hover:text-brand">→</span>
                        </span>
                        <span className="mt-0.5 block text-[0.85rem] leading-snug text-muted">{p.body}</span>
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          </div>
          <div className="rise lg:pt-2" style={{ ["--d" as string]: "260ms" }}>
            <ContinuityHero />
          </div>
        </div>
      </section>

      <section className="border-y border-rule bg-sunk/60" aria-labelledby="proof-title">
        <div className="shell py-12 sm:py-14">
          <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
            <h2 id="proof-title" className="kicker">
              <span className="text-brand">Not an illustration</span> · the same mechanism on diana testnet
            </h2>
            <a href="/verify" className="link text-[0.85rem] text-ink-2">
              Re-check all of it →
            </a>
          </div>
          <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-[1fr_1.1fr]">
            <article className="panel p-5 sm:p-6" aria-labelledby="proof-challenge">
              <Status kind="live" />
              <h3 id="proof-challenge" className="mt-3 font-sans text-[1rem] font-semibold tracking-normal">
                Live compromise: the ML-DSA keys are public
              </h3>
              <p className="mt-1.5 text-[0.86rem] leading-relaxed text-muted">
                Anyone can sign as these vaults&rsquo; ML-DSA keys. A and B were emptied. Bedrock paid out its budget, then its LMS root retired the key.
              </p>
              <div className="mt-5">
                <ChallengeBoard vaults={challenge.vaults} fundedEach={challenge.fundedEach} recorded={recorded} />
              </div>
            </article>

            <div className="grid gap-4">
              <article className="panel grid grid-cols-1 gap-x-6 gap-y-2 p-5 sm:grid-cols-[1fr_1.05fr] sm:p-6" aria-labelledby="proof-cap">
                <div className="flex flex-col">
                  <Status kind="onchain" />
                  <h3 id="proof-cap" className="mt-3 font-sans text-[1rem] font-semibold tracking-normal">
                    Exposure guarantee
                  </h3>
                  <p className="mt-1.5 text-[0.86rem] leading-relaxed text-muted">
                    One copied key, five periods, nobody responding. A period limit alone kept paying out; the cumulative cap stopped at{" "}
                    {qor(exposure.cap)} QOR and refused the rest.
                  </p>
                  <p className="mt-auto pt-4 font-mono text-[0.7rem] text-muted">
                    recorded {exposure.ranAt.slice(0, 10)} ·{" "}
                    <a href="/compare#exposure" className="link">
                      ledger
                    </a>
                  </p>
                </div>
                <CapChart />
              </article>

              <article className="panel flex flex-col p-5 sm:p-6" aria-labelledby="proof-drill">
                <Status kind="onchain" />
                <h3 id="proof-drill" className="mt-3 font-sans text-[1rem] font-semibold tracking-normal">
                  Recovery drill
                </h3>
                <p className="mt-1.5 text-[0.86rem] leading-relaxed text-muted">An attacker held the ML-DSA key. An unrelated relayer delivered the LMS-signed incident.</p>
                <ol className="mt-4 space-y-2 text-[0.86rem]">
                  {DRILL_BEATS.map(([tone, text]) => (
                    <li key={text} className="flex gap-2.5">
                      <span aria-hidden="true" className={`mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full ${tone}`} />
                      <span className="text-ink-2">{text}</span>
                    </li>
                  ))}
                </ol>
                <p className="mt-auto pt-4 font-mono text-[0.7rem] text-muted">
                  recorded {drill.ranAt.slice(0, 10)} · {evidence.drill.replace(" passed", "")} · {drill.transactions.length} transactions ·{" "}
                  <a href="/drill" className="link">
                    timeline
                  </a>
                </p>
              </article>
            </div>
          </div>
          <p className="mt-5 text-[0.82rem] text-muted">
            Live reads come from your browser. Recorded runs were re-read from diana by <code className="inline-code">make verify-live</code>,{" "}
            {evidence.verifyLive.passed} / {evidence.verifyLive.passed + evidence.verifyLive.failed} checks, on {evidence.verifyLive.checkedAt.slice(0, 10)}. Also:{" "}
            <a href="/use" className="link text-ink-2">
              use the drill vault with QoreX
            </a>{" "}
            ·{" "}
            <Ext href={source("docs/native-diversity-proposal.md")} className="text-ink-2">
              native diversity, for QoreChain engineers
            </Ext>
          </p>
        </div>
      </section>

      <Strata />

      <section className="shell py-20 sm:py-24">
        <SectionHead index="01" kicker="The question" title="QoreChain made post-quantum signatures native. What should a contract do on the day that family fails?">
          <p>
            <Md text={docs.why[0]} />
          </p>
        </SectionHead>
        <div className="mt-12 grid grid-cols-1 gap-4 md:grid-cols-3">
          {FAILURES.map((f) => (
            <div key={f.id} className="border-t-2 border-mldsa/70 pt-5">
              <p className="font-mono text-[0.75rem] text-mldsa">{f.id}</p>
              <h3 className="mt-2 text-[1.3rem]">{f.title}</h3>
              <p className="mt-2 text-[0.95rem] leading-relaxed text-muted">{f.body}</p>
            </div>
          ))}
        </div>
        <p className="mt-8 max-w-3xl text-[0.95rem] leading-relaxed text-muted">
          Bedrock treats each of these as an operational incident with a tested procedure. In every test and live run, the failure is simulated: a key is
          handed to an attacker role, published, or a verifier is replaced. No algorithm is broken.
        </p>
      </section>

      <section className="border-y border-rule bg-sunk/50">
        <div className="shell py-20 sm:py-24">
          <SectionHead index="02" kicker="How it holds" title="Daily work on ML-DSA. A different family underneath.">
            <p>
              Each root alone can commit only a bounded amount. Only the LMS root can declare an incident, and an incident ends the epoch: anything the
              failed root left pending is void, and everything users own keeps paying.
            </p>
          </SectionHead>

          <ol className="mt-12 grid grid-cols-1 gap-4 lg:grid-cols-[1fr_auto_1fr_auto_1fr] lg:items-stretch">
            <li className="panel p-6">
              <p className="kicker">Normal mode</p>
              <ul className="mt-4 space-y-3 text-[0.93rem]">
                <li className="flex items-start gap-3">
                  <Family family="mldsa">ML-DSA</Family>
                  <span className="text-ink-2">alone: bounded budget</span>
                </li>
                <li className="flex items-start gap-3">
                  <Family family="lms" />
                  <span className="text-ink-2">alone: its own bounded budget</span>
                </li>
                <li className="flex items-start gap-3">
                  <span className="rounded-full bg-ink px-2.5 py-0.5 font-mono text-[0.72rem] text-paper">both</span>
                  <span className="text-ink-2">together: unbounded, and only they reset the caps</span>
                </li>
              </ul>
              <p className="mt-5 border-t border-rule-soft pt-4 text-[0.82rem] text-muted">
                Live vault: {qor(policy.periodLimit)} QOR per {Number(policy.periodLength) / 3600}-hour window, at most {qor(policy.cap)} QOR between dual
                checkpoints.
              </p>
            </li>
            <li aria-hidden="true" className="hidden items-center text-muted lg:flex">
              →
            </li>
            <li className="panel border-lms/50 p-6 ring-1 ring-lms/30">
              <p className="kicker text-lms">The incident</p>
              <p className="mt-4 text-[0.95rem] leading-relaxed text-ink-2">
                One LMS signature over <code className="inline-code">declareIncident</code>, submitted by anyone, even an unrelated relayer:
              </p>
              <ul className="mt-3 space-y-1.5 text-[0.93rem] text-ink-2">
                <li>· epoch + 1, so every pending grant is void</li>
                <li>· the ML-DSA root is retired</li>
                <li>· any tightening by the failed root is undone</li>
              </ul>
            </li>
            <li aria-hidden="true" className="hidden items-center text-muted lg:flex">
              →
            </li>
            <li className="panel p-6">
              <p className="kicker">Recovery mode</p>
              <ul className="mt-4 space-y-3 text-[0.93rem]">
                <li className="flex items-start gap-3">
                  <Family family="mldsa">ML-DSA</Family>
                  <span className="text-ink-2">refused before verification; the verifier is never called</span>
                </li>
                <li className="flex items-start gap-3">
                  <Family family="lms" />
                  <span className="text-ink-2">pays and schedules within its budget</span>
                </li>
                <li className="flex items-start gap-3">
                  <span className="rounded-full border border-rule px-2.5 py-0.5 font-mono text-[0.72rem] text-ink-2">users</span>
                  <span className="text-ink-2">
                    withdraw as before; no authority path touches their funds.{" "}
                    <a href="/use" className="link whitespace-nowrap">
                      Try it
                    </a>
                  </span>
                </li>
              </ul>
            </li>
          </ol>

          <div className="mt-12 grid grid-cols-1 gap-x-10 gap-y-6 md:grid-cols-2">
            {docs.howItWorks.map((b) => (
              <div key={b.title}>
                <h3 className="font-sans text-[1rem] font-semibold tracking-normal">{b.title.replace(/\.$/, "")}</h3>
                <p className="mt-1.5 text-[0.95rem] leading-relaxed text-muted">
                  <Md text={b.body} />
                </p>
              </div>
            ))}
          </div>
          <div className="mt-10">
            <Button href="/how" variant="ghost">
              The invariant, property by property
            </Button>
          </div>
        </div>
      </section>

      <section className="shell py-20 sm:py-24">
        <SectionHead index="03" kicker="The honest comparison" title="Same attacks, four designs. Where another design does better, we say so.">
          <p>
            Each design holds a {baselines.treasury} QOR treasury in local Foundry tests. Baseline D is OpenZeppelin&rsquo;s own{" "}
            <code className="inline-code">MultiSignerERC7913</code>, unmodified, with the same two verifiers.
          </p>
        </SectionHead>
        <div className="mt-10">
          <Matrix />
        </div>
        <div className="mt-6 grid grid-cols-1 gap-6 text-[0.95rem] leading-relaxed text-muted md:grid-cols-2">
          <p>
            <span className="font-medium text-ink">Where others match or beat Bedrock.</span> An ML-DSA guardian (B) contains one stolen key exactly as
            well. A multi-signer that needs both families on every payout (D2, D3) loses nothing, at the cost of an LMS signature on every payout.
          </p>
          <p>
            <span className="font-medium text-ink">What Bedrock adds.</span> Among designs whose routine payouts need only ML-DSA, it is the only one that
            bounds the loss when the whole family is forgeable. When the verifier fails, it keeps paying on the LMS root.
          </p>
        </div>
        <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-2">
          <a href="/compare" className="link text-[0.95rem]">
            Read the full comparison →
          </a>
          <Source path="docs/results/baselines.json" />
        </div>
      </section>

      <section className="border-y border-rule bg-sunk/50">
        <div className="shell py-20 sm:py-24">
          <SectionHead index="04" kicker="Evidence" title="Every figure links to the record that produced it.">
            <p>
              Each one also says how it was established: re-read on chain, reproduced locally, or matched against an implementation we did not write.{" "}
              <a href="/verify#statuses" className="link">
                What each status means
              </a>
              .
            </p>
          </SectionHead>
          <dl className="mt-12 grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-rule bg-rule sm:grid-cols-2 lg:grid-cols-3">
            {[
              { value: `${evidence.lmsgo.agree} / ${evidence.lmsgo.total}`, label: "LMS verdicts agree with Trail of Bits' independent lms-go", path: "fixtures/lmsgo/vectors.json", kind: "reference" as const },
              { value: evidence.drill.replace(" checks passed", "").replace("/", " / "), label: `drill checks on diana, over ${drill.transactions.length} real transactions`, path: "docs/results/g3-live-drill.json", kind: "onchain" as const },
              { value: `${evidence.verifyLive.passed} / ${evidence.verifyLive.passed + evidence.verifyLive.failed}`, label: "live claims re-read from diana by make verify-live, sending nothing", path: "docs/results/verify-live.json", kind: "onchain" as const },
              { value: `${evidence.mutants.caught} / ${evidence.mutants.total}`, label: "planted defects caught by the test suite", path: "docs/results/mutants.json", kind: "local" as const },
              { value: String(evidence.tests), label: `Foundry tests, including ${evidence.invariants[0]} invariants over ${evidence.invariants[1]} random calls each`, path: "contracts/evm/test/", kind: "local" as const },
              { value: int(evidence.gas.lmsLive.gasUsed), label: `gas for an LMS verification in a diana transaction (ML-DSA-87 through pqcVerify: ${int(evidence.gas.mldsaLive.gasUsed)})`, path: "docs/results/g1-g2-live.json", kind: "onchain" as const },
            ].map((s) => (
              <div key={s.path} className="flex flex-col bg-card p-6">
                <dt className="order-2 mt-2 text-[0.92rem] leading-snug text-muted">{s.label}</dt>
                <dd className="num order-1 font-display text-[2.5rem] leading-none text-ink">{s.value}</dd>
                <dd className="order-3 mt-auto flex flex-wrap items-center justify-between gap-2 pt-5">
                  <Status kind={s.kind} />
                  <Source path={s.path} />
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="shell py-20 sm:py-24">
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-[1fr_1.1fr]">
          <SectionHead index="05" kicker="Limits" title="What Bedrock does not claim.">
            <p>A skeptical reader should start here. Each limit is stated in the repository, next to the claim it bounds.</p>
          </SectionHead>
          <ul className="space-y-5">
            {docs.limits.map((l) => (
              <li key={l.title} className="border-l-2 border-rule pl-5">
                <p className="text-[0.97rem] leading-relaxed text-ink-2">
                  <span className="font-semibold text-ink">{l.title}</span>
                  {/^[,.;:]/.test(l.body) ? "" : " "}
                  <Md text={l.body} />
                </p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="shell">
        <div className="contours relative overflow-hidden rounded-[14px] border border-rule bg-bedrock px-6 py-14 sm:px-12">
          <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-brand/60 to-transparent" aria-hidden="true" />
          <div className="relative grid grid-cols-1 gap-10 lg:grid-cols-[1fr_1fr] lg:items-center">
            <div>
              <p className="kicker text-brand">Run it yourself</p>
              <h2 className="mt-3 text-[2.1rem] leading-tight sm:text-[2.5rem]">Don&rsquo;t take this page&rsquo;s word for it.</h2>
              <p className="mt-4 max-w-md text-ink-2">
                One command runs every offline check. Another re-reads every live claim from diana and sends nothing. This site can run the live checks in
                your browser.
              </p>
              <div className="mt-7 flex flex-wrap gap-3">
                <Button href="/verify">Verify in your browser</Button>
                <Button href="/build" variant="ghost">
                  Build with Bedrock
                </Button>
              </div>
            </div>
            <div className="rounded-[10px] border border-rule bg-paper/70 px-5 py-2">
              <Command note="RFC vectors, Foundry tests, signer under -race">make verify</Command>
              <Command note="every live claim, read-only">make verify-live</Command>
              <Command note="deployed code matches this source">pnpm manifest check</Command>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
