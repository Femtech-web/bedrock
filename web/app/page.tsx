import challenge from "@/data/challenge.json";
import drill from "@/data/drill.json";
import docs from "@/data/docs.json";
import evidence from "@/data/evidence.json";
import exposure from "@/data/exposure.json";
import { ChallengeBoard, ChallengeStrip } from "@/components/ChallengeBoard";
import { Hero3D } from "@/components/Hero3D";
import { Md } from "@/components/Md";
import { Button, CodeBlock, Kicker, SectionHead, Status } from "@/components/ui";
import { qor } from "@/lib/format";

const recorded = { A: "0", B: "0", C: String(BigInt(Math.round(Number(challenge.stillHolds) * 1e6)) * 10n ** 12n) };

const FAILURES = [
  { title: "A key is stolen", body: "Someone holds a copy of the daily ML-DSA key. Nothing else is wrong." },
  { title: "The family is forgeable", body: "Every ML-DSA signature can be forged. Every ML-DSA key fails at once." },
  { title: "The verifier fails", body: "Valid signatures are rejected. Nothing is stolen, but nothing signed with ML-DSA goes through." },
];

const STEPS = [
  { n: "1", title: "Normal", body: "ML-DSA-87 signs daily operations. Each root alone can commit only a bounded amount; the LMS key stays offline." },
  { n: "2", title: "Incident", body: "One LMS signature, delivered by anyone, declares an incident. The ML-DSA root is retired and whatever it left pending is void." },
  { n: "3", title: "Recovery", body: "The contract keeps running on the LMS root. Users' own funds never depended on either root, so they withdraw as before." },
];

export default function Home() {
  const results = [
    { value: `${evidence.lmsgo.agree} / ${evidence.lmsgo.total}`, label: "LMS verdicts agree with Trail of Bits' independent lms-go", kind: "reference" as const },
    { value: evidence.drill.replace(" checks passed", "").replace("/", " / "), label: `recovery drill checks on diana, over ${drill.transactions.length} transactions`, kind: "onchain" as const },
    { value: `${evidence.verifyLive.passed} / ${evidence.verifyLive.passed + evidence.verifyLive.failed}`, label: "live claims re-read from diana, sending nothing", kind: "onchain" as const },
    { value: String(evidence.tests), label: "Foundry tests, with invariants and planted-defect checks", kind: "local" as const },
  ];
  return (
    <>
      <section className="shell grid grid-cols-1 items-center gap-6 pt-10 pb-20 sm:pt-14 lg:grid-cols-[1.08fr_1fr] lg:gap-10 lg:pt-14 lg:pb-24">
        <div>
          <Kicker className="rise">Post-quantum continuity · built on QoreChain</Kicker>
          <h1 className="rise mt-5 text-[2.6rem] leading-[1.03] sm:text-[3.5rem] lg:text-[3.8rem]" style={{ ["--d" as string]: "60ms" }}>
            Digital ownership should outlive the cryptography that protects it.
          </h1>
          <p className="rise mt-6 max-w-xl text-[1.1rem] leading-relaxed text-ink-2" style={{ ["--d" as string]: "120ms" }}>
            Bedrock gives a smart contract a second, independent line of authority. If its daily keys are stolen or their cryptography fails, a recovery
            key from a different signature family retires them, and users keep everything they own.
          </p>
          <div className="rise mt-8 flex flex-wrap gap-3" style={{ ["--d" as string]: "180ms" }}>
            <Button href="/challenge">See the live experiment</Button>
            <Button href="/verify" variant="ghost">
              Verify it yourself
            </Button>
          </div>
          <div className="rise" style={{ ["--d" as string]: "200ms" }}>
            <ChallengeStrip vaults={challenge.vaults} fundedEach={challenge.fundedEach} recorded={recorded} />
          </div>
        </div>
        <div className="rise mx-auto w-full max-w-[26rem] lg:max-w-none" style={{ ["--d" as string]: "240ms" }}>
          <Hero3D />
        </div>
      </section>

      <section className="border-t border-rule-soft">
        <div className="shell py-24 sm:py-28">
          <SectionHead index="01" kicker="The problem" title="What happens to a contract on the day its signature family fails?">
            <p>
              <Md text={docs.why[0]} />
            </p>
          </SectionHead>
          <ul className="mt-14 grid grid-cols-1 gap-x-10 gap-y-8 md:grid-cols-3">
            {FAILURES.map((f) => (
              <li key={f.title} className="border-t border-rule pt-5">
                <h3 className="text-[1.2rem]">{f.title}</h3>
                <p className="mt-2 text-[0.95rem] leading-relaxed text-muted">{f.body}</p>
              </li>
            ))}
          </ul>
          <p className="mt-10 max-w-3xl text-[0.95rem] leading-relaxed text-muted">
            In every test and live run here, the failure is simulated: a key is handed to an attacker, published, or a verifier is replaced. No algorithm
            is broken.
          </p>
        </div>
      </section>

      <section className="border-t border-rule-soft">
        <div className="shell py-24 sm:py-28">
          <SectionHead index="02" kicker="The idea" title={docs.quote.replace(/-/g, "‑")}>
            <p>
              Daily operations run on ML-DSA-87. A second root, an RFC 8554 LMS key built only on SHA-256, stays offline. A failure of one family does not
              carry over to the other.
            </p>
          </SectionHead>
          <ol className="mt-14 grid grid-cols-1 gap-x-10 gap-y-10 md:grid-cols-3">
            {STEPS.map((s) => (
              <li key={s.n}>
                <p className="font-mono text-[0.75rem] text-idle">{s.n}</p>
                <h3 className="mt-3 text-[1.2rem]">{s.title}</h3>
                <p className="mt-2 text-[0.95rem] leading-relaxed text-muted">{s.body}</p>
              </li>
            ))}
          </ol>
          <a href="/how" className="link mt-12 inline-block text-[0.95rem] text-ink-2">
            The invariant, property by property →
          </a>
        </div>
      </section>

      <section className="border-t border-rule-soft">
        <div className="shell py-24 sm:py-28">
          <SectionHead index="03" kicker="The experiment · diana testnet" title="We published every daily key. Two vaults were emptied. Bedrock’s held.">
            <p>
              Three vaults, each funded with {qor(challenge.fundedEach)} QOR. Every ML-DSA-87 secret key that controls them is public, which simulates a
              failure of the whole family. The balances below are read from diana now.
            </p>
          </SectionHead>
          <div className="mt-12">
            <ChallengeBoard vaults={challenge.vaults} fundedEach={challenge.fundedEach} recorded={recorded} variant="full" />
          </div>
          <ul className="mt-12 grid grid-cols-1 gap-x-10 gap-y-8 md:grid-cols-2 lg:grid-cols-3">
            <li className="border-t border-rule pt-5">
              <Status kind="onchain" />
              <h3 className="mt-3 text-[1.2rem]">Recovery drill</h3>
              <p className="mt-2 text-[0.95rem] leading-relaxed text-muted">
                An attacker held the ML-DSA key and queued payments to itself. An unrelated relayer delivered one LMS-signed incident: the attacker&rsquo;s
                obligation became void, and the user&rsquo;s withdrawal paid out.
              </p>
              <a href="/drill" className="link mt-3 inline-block text-[0.9rem] text-ink-2">
                {drill.transactions.length} transactions, recorded {drill.ranAt.slice(0, 10)} →
              </a>
            </li>
            <li className="border-t border-rule pt-5">
              <Status kind="onchain" />
              <h3 className="mt-3 text-[1.2rem]">Exposure cap</h3>
              <p className="mt-2 text-[0.95rem] leading-relaxed text-muted">
                One copied key, five periods, nobody responding. A period limit alone kept paying out. Bedrock&rsquo;s cumulative cap stopped at{" "}
                {qor(exposure.cap)} QOR and refused the rest.
              </p>
              <a href="/compare#exposure" className="link mt-3 inline-block text-[0.9rem] text-ink-2">
                The ledger, recorded {exposure.ranAt.slice(0, 10)} →
              </a>
            </li>
            <li className="border-t border-rule pt-5">
              <Status kind="onchain" />
              <h3 className="mt-3 text-[1.2rem]">Bedrock Vault, after the incident</h3>
              <p className="mt-2 text-[0.95rem] leading-relaxed text-muted">
                The drill&rsquo;s vault has stayed in Recovery mode since {drill.ranAt.slice(0, 10)}: its daily key can authorize nothing. Deposits,
                withdrawal requests and claims never needed it, so they still work.
              </p>
              <a href="/use" className="link mt-3 inline-block text-[0.9rem] text-ink-2">
                Try it with QoreX →
              </a>
            </li>
          </ul>
          <div className="mt-12">
            <Button href="/challenge">Open the experiment</Button>
          </div>
        </div>
      </section>

      <section className="border-t border-rule-soft">
        <div className="shell grid grid-cols-1 gap-12 py-24 sm:py-28 lg:grid-cols-[0.85fr_1.15fr]">
          <SectionHead index="04" kicker="Build with Bedrock" title="Add a recovery root to your contract.">
            <p>
              Inherit <code className="inline-code">BedrockCore</code>, authorize each action with <code className="inline-code">_authorize</code>, and charge
              its value with <code className="inline-code">_charge</code>. The TypeScript SDK and CLI prepare, check and submit what each root signs.
            </p>
            <div className="pt-4">
              <Button href="/build" variant="ghost">
                Read the quickstart
              </Button>
            </div>
          </SectionHead>
          <div className="min-w-0 space-y-3">
            <CodeBlock title="install">{"npm install bedrock-continuity viem"}</CodeBlock>
            <CodeBlock title="src/Treasury.sol · compiles in a fresh project" small>
              {docs.integration}
            </CodeBlock>
          </div>
        </div>
      </section>

      <section className="border-t border-rule-soft">
        <div className="shell py-24 sm:py-28">
          <SectionHead index="05" kicker="Verify" title="Don’t take our word for it.">
            <p>
              Every figure on this site links to the record that produced it and says how it was established. Your browser can re-read every live claim
              from diana; one command reruns everything else.
            </p>
          </SectionHead>
          <dl className="mt-14 grid grid-cols-1 gap-x-10 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">
            {results.map((r) => (
              <div key={r.label} className="flex flex-col border-t border-rule pt-5">
                <dd className="num order-1 font-display text-[2.4rem] leading-none font-light tracking-[-0.03em] text-ink">{r.value}</dd>
                <dt className="order-2 mt-3 text-[0.9rem] leading-snug text-muted">{r.label}</dt>
                <dd className="order-3 mt-4">
                  <Status kind={r.kind} />
                </dd>
              </div>
            ))}
          </dl>
          <div className="mt-12 flex flex-wrap items-center gap-x-6 gap-y-4">
            <Button href="/verify">Verify in your browser</Button>
            <code className="font-mono text-[0.85rem] text-muted">
              <span className="text-idle">$ </span>make verify-live
            </code>
          </div>

          <div id="limits" className="mt-24 grid grid-cols-1 gap-10 border-t border-rule pt-12 lg:grid-cols-[0.6fr_1.4fr]">
            <div>
              <Kicker>Limits</Kicker>
              <h3 className="mt-4 text-[1.45rem] leading-tight">What Bedrock does not claim.</h3>
            </div>
            <ul className="grid grid-cols-1 gap-x-10 gap-y-6 md:grid-cols-2">
              {docs.limits.map((l) => (
                <li key={l.title}>
                  <p className="text-[0.93rem] leading-relaxed text-muted">
                    <span className="font-medium text-ink">{l.title}</span>
                    {/^[,.;:]/.test(l.body) ? "" : " "}
                    <Md text={l.body} />
                  </p>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>
    </>
  );
}
