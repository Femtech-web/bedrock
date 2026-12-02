import baselines from "@/data/baselines.json";
import challenge from "@/data/challenge.json";
import drill from "@/data/drill.json";
import deployment from "@/data/deployment.json";
import docs from "@/data/docs.json";
import evidence from "@/data/evidence.json";
import { ChallengeBoard } from "@/components/ChallengeBoard";
import { Matrix } from "@/components/Matrix";
import { Md } from "@/components/Md";
import { Strata } from "@/components/Strata";
import { Button, Command, Family, Kicker, SectionHead, Source } from "@/components/ui";
import { int, qor } from "@/lib/format";
import { source } from "@/lib/site";

const recorded = { A: "0", B: "0", C: String(BigInt(Math.round(Number(challenge.stillHolds) * 1e6)) * 10n ** 12n) };
const policy = deployment.policy;

const FAILURES = [
  { id: "K", title: "One key is stolen", body: "Someone holds a copy of the daily ML-DSA key. Nothing else is wrong." },
  { id: "F", title: "The family is forgeable", body: "Every ML-DSA signature can be forged, or the verifier accepts forgeries. Every ML-DSA key fails at once." },
  { id: "O", title: "The verifier fails", body: "The verifier rejects valid signatures. Nothing is stolen, but nothing signed with ML-DSA goes through." },
];

const PATHS = [
  { who: "Using it", title: "Deposit and withdraw after the daily key is retired", body: "The drill vault, live, with QoreX on testnet.", href: "/use" },
  { who: "Judging it", title: "Re-check every live claim in your browser", body: `${evidence.verifyLive.passed + evidence.verifyLive.failed} checks against diana, nothing sent. A three-minute path is in the README.`, href: "/verify" },
  { who: "Building on it", title: "Install the contracts and the SDK", body: "forge install or npm install bedrock-continuity; prepare, check offline, submit, watch.", href: source("sdk/README.md") },
  { who: "Reviewing the cryptography", title: "The LMS verifier, its vectors and its limits", body: `RFC 8554 test cases, ${evidence.lmsgo.agree} / ${evidence.lmsgo.total} verdicts agreeing with lms-go, the signer's state model and its review.`, href: source("docs/paper.md") },
  { who: "Trying to break it", title: "The public challenge and its rules", body: "Published ML-DSA keys, what counts as a counterexample, how to report one.", href: "/challenge" },
  { who: "QoreChain engineers", title: "Native signature-family diversity", body: "What the chain could add so recovery need not depend on one family.", href: source("docs/native-diversity-proposal.md") },
];

export default function Home() {
  const [quoteA, quoteB] = docs.quote.replace(/-/g, "\u2011").split(". ");
  return (
    <>
      <section className="shell grid gap-12 pt-14 pb-16 sm:pt-20 lg:grid-cols-[1.12fr_1fr] lg:gap-16 lg:pb-20">
        <div>
          <Kicker className="rise">Built on QoreChain · Post-quantum dApp</Kicker>
          <h1 className="rise mt-5 text-[2.45rem] leading-[1.04] sm:text-[3.4rem] lg:text-[3.85rem]" style={{ ["--d" as string]: "60ms" }}>
            Digital ownership should outlive the cryptography that protects it.
          </h1>
          <p className="rise mt-6 max-w-xl text-[1.2rem] leading-relaxed text-ink" style={{ ["--d" as string]: "110ms" }}>
            Bedrock lets a blockchain application keep its users&rsquo; rights and keep operating when its main signing authority can no longer be
            trusted.
          </p>
          <p className="rise mt-5 max-w-xl font-serif text-[1.35rem] leading-snug text-muted" style={{ ["--d" as string]: "150ms" }}>
            {quoteA}. {quoteB.replace(/diversity\.?$/, "")}
            <em className="text-lms">diversity</em>.
          </p>
          <p className="rise mt-5 max-w-xl text-[1rem] leading-relaxed text-ink-2" style={{ ["--d" as string]: "190ms" }}>
            A Bedrock contract on QoreChain has two authority roots from independent signature families: ML-DSA-87 through{" "}
            <code className="inline-code">pqcVerify</code> for daily use, and an RFC 8554 hash-based LMS key, kept offline, for recovery. If the ML-DSA
            keys or their verifier fail, the LMS root retires them. The contract keeps operating, and users&rsquo; balances, withdrawal requests and
            matured obligations stay intact.
          </p>
          <div className="rise mt-6 flex flex-wrap gap-2" style={{ ["--d" as string]: "230ms" }}>
            <Family family="mldsa">ML-DSA-87 · daily use</Family>
            <Family family="lms">LMS · RFC 8554 · recovery</Family>
          </div>
          <div className="rise mt-9 flex flex-wrap gap-3" style={{ ["--d" as string]: "260ms" }}>
            <Button href="/challenge">See the live challenge</Button>
            <Button href="/verify" variant="ghost">
              Check every claim
            </Button>
          </div>
        </div>

        <aside className="rise panel self-start p-6 sm:p-7" style={{ ["--d" as string]: "320ms" }} aria-labelledby="challenge-title">
          <Kicker>The open challenge · diana testnet</Kicker>
          <h2 id="challenge-title" className="mt-3 text-[1.45rem] leading-snug">
            Every ML-DSA secret key of these three vaults is published.
          </h2>
          <p className="mt-2 text-[0.92rem] leading-relaxed text-muted">
            Anyone can sign as their ML-DSA keys. A and B were emptied. Bedrock paid out only its budget, then its LMS root retired the published key.
          </p>
          <div className="mt-6">
            <ChallengeBoard vaults={challenge.vaults} fundedEach={challenge.fundedEach} recorded={recorded} />
          </div>
          <a href="/challenge" className="link mt-5 inline-block text-[0.9rem]">
            How the first attempt went, and how to try it →
          </a>
        </aside>
      </section>

      <section className="shell pb-16" aria-labelledby="paths-title">
        <h2 id="paths-title" className="kicker">
          Start where you are
        </h2>
        <ul className="mt-4 grid gap-px overflow-hidden rounded-xl border border-rule bg-rule sm:grid-cols-2 lg:grid-cols-3">
          {PATHS.map((p) => (
            <li key={p.who} className="bg-card">
              <a href={p.href} {...(p.href.startsWith("http") ? { target: "_blank", rel: "noreferrer" } : {})} className="group block h-full p-5 hover:bg-sunk/60">
                <p className="font-mono text-[0.72rem] text-lms">{p.who}</p>
                <p className="mt-1.5 text-[1rem] text-ink group-hover:underline">{p.title}</p>
                <p className="mt-1 text-[0.86rem] leading-relaxed text-muted">{p.body}</p>
              </a>
            </li>
          ))}
        </ul>
      </section>

      <Strata />

      <section className="shell py-20 sm:py-24">
        <SectionHead index="01" kicker="The question" title="QoreChain made post-quantum signatures native. What should a contract do on the day that family fails?">
          <p>
            <Md text={docs.why[0]} />
          </p>
        </SectionHead>
        <div className="mt-12 grid gap-4 md:grid-cols-3">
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

          <ol className="mt-12 grid gap-4 lg:grid-cols-[1fr_auto_1fr_auto_1fr] lg:items-stretch">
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

          <div className="mt-12 grid gap-x-10 gap-y-6 md:grid-cols-2">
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
        <div className="mt-6 grid gap-6 text-[0.95rem] leading-relaxed text-muted md:grid-cols-2">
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
          <SectionHead index="04" kicker="Evidence" title="Every figure links to the record that produced it." />
          <dl className="mt-12 grid gap-px overflow-hidden rounded-xl border border-rule bg-rule sm:grid-cols-2 lg:grid-cols-3">
            {[
              { value: `${evidence.lmsgo.agree} / ${evidence.lmsgo.total}`, label: "LMS verdicts agree with Trail of Bits' independent lms-go", path: "fixtures/lmsgo/vectors.json" },
              { value: evidence.drill.replace(" checks passed", "").replace("/", " / "), label: `drill checks on diana, over ${drill.transactions.length} real transactions`, path: "docs/results/g3-live-drill.json" },
              { value: `${evidence.verifyLive.passed} / ${evidence.verifyLive.passed + evidence.verifyLive.failed}`, label: "live claims re-read from diana by make verify-live, sending nothing", path: "docs/results/verify-live.json" },
              { value: `${evidence.mutants.caught} / ${evidence.mutants.total}`, label: "planted defects caught by the test suite", path: "docs/results/mutants.json" },
              { value: String(evidence.tests), label: `Foundry tests, including ${evidence.invariants[0]} invariants over ${evidence.invariants[1]} random calls each`, path: "contracts/evm/test/" },
              { value: int(evidence.gas.lmsLive.gasUsed), label: `gas for an LMS verification in a diana transaction (ML-DSA-87 through pqcVerify: ${int(evidence.gas.mldsaLive.gasUsed)})`, path: "docs/results/g1-g2-live.json" },
            ].map((s) => (
              <div key={s.path} className="flex flex-col bg-card p-6">
                <dt className="order-2 mt-2 text-[0.92rem] leading-snug text-muted">{s.label}</dt>
                <dd className="num order-1 font-serif text-[2.5rem] leading-none text-ink">{s.value}</dd>
                <dd className="order-3 mt-auto pt-4">
                  <Source path={s.path} />
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="shell py-20 sm:py-24">
        <div className="grid gap-12 lg:grid-cols-[1fr_1.1fr]">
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
        <div className="relative overflow-hidden rounded-2xl bg-bedrock px-6 py-14 text-on-dark sm:px-12">
          <div className="grid gap-10 lg:grid-cols-[1fr_1fr] lg:items-center">
            <div>
              <p className="kicker text-on-dark/60">Run it yourself</p>
              <h2 className="mt-3 text-[2.1rem] leading-tight text-on-dark sm:text-[2.5rem]">Don&rsquo;t take this page&rsquo;s word for it.</h2>
              <p className="mt-4 max-w-md text-on-dark/70">
                One command runs every offline check. Another re-reads every live claim from diana and sends nothing. This site can run the live checks in
                your browser.
              </p>
              <div className="mt-7">
                <a href="/verify" className="inline-flex items-center gap-2 rounded-full bg-paper px-5 py-2.5 text-[0.95rem] font-medium text-ink transition-opacity hover:opacity-90">
                  Verify in your browser <span aria-hidden="true">→</span>
                </a>
              </div>
            </div>
            <div className="rounded-xl border border-on-dark/15 bg-on-dark/[0.04] px-5 py-2 [&_code]:text-on-dark [&_span]:text-on-dark/60">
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
