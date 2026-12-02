import type { Metadata } from "next";
import docs from "@/data/docs.json";
import evidence from "@/data/evidence.json";
import { Md } from "@/components/Md";
import { Ext, Family, Kicker, PageHead, Source, SubNav } from "@/components/ui";
import { RESEARCH } from "@/lib/nav";
import { source } from "@/lib/site";

export const metadata: Metadata = {
  title: "How it works",
  description: "Bedrock's two roots, its continuity invariant property by property, what it uses from QoreChain, and what it does not guarantee.",
};

const TOC = [
  ["roots", "Two roots"],
  ["why", "Why a second family"],
  ["invariant", "The invariant"],
  ["properties", "Ten properties"],
  ["strength", "How strong the evidence is"],
  ["qorechain", "What it uses from QoreChain"],
  ["build", "Build on it"],
  ["limits", "Non-guarantees"],
];

function H({ id, kicker, children }: { id: string; kicker: string; children: React.ReactNode }) {
  return (
    <header id={id} className="scroll-mt-28">
      <Kicker>{kicker}</Kicker>
      <h2 className="mt-2 text-[1.9rem] leading-tight sm:text-[2.2rem]">{children}</h2>
    </header>
  );
}

export default function HowPage() {
  const inv = docs.invariant;
  const owner = evidence.windows.byRole.find((r) => r.role === "owner")!;
  const others = evidence.windows.byRole.filter((r) => r.role !== "owner");
  const othersScoped = others.reduce((a, r) => a + r.scoped, 0);
  const othersTotal = others.reduce((a, r) => a + r.windows, 0);

  return (
    <div className="shell">
      <SubNav items={RESEARCH} current="/how" />
      <PageHead kicker="How it works" title="Two roots, a budget, and an epoch.">
        <p>
          The invariant, its properties, the non-guarantees and the integration example below are read from{" "}
          <Ext href={source("docs/guarantees.md")}>docs/guarantees.md</Ext>, the README and the audit record when the site is built, so they match the
          repository word for word. Each property names the code that enforces it and the test that checks it.
        </p>
      </PageHead>

      <div className="grid gap-12 lg:grid-cols-[13rem_1fr] lg:gap-16">
        <nav aria-label="On this page" className="hidden lg:block">
          <ol className="sticky top-28 space-y-2 border-l border-rule text-[0.88rem]">
            {TOC.map(([id, label]) => (
              <li key={id}>
                <a href={`#${id}`} className="-ml-px block border-l border-transparent pl-4 text-muted hover:border-ink hover:text-ink">
                  {label}
                </a>
              </li>
            ))}
          </ol>
        </nav>

        <div className="min-w-0 space-y-24">
          <section>
            <H id="roots" kicker="Setting">
              Two authority roots from families that share no assumption.
            </H>
            <div className="mt-8 grid gap-4 md:grid-cols-2">
              {docs.roots.map(([root, family, verified, stored]) => (
                <div key={root} className="panel p-6">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[1.4rem]">{root}</h3>
                    <Family family={root === "Recovery" ? "lms" : "mldsa"} />
                  </div>
                  <dl className="mt-4 space-y-3 text-[0.92rem]">
                    <div>
                      <dt className="text-[0.78rem] text-muted">Family</dt>
                      <dd className="text-ink-2">
                        <Md text={family} />
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[0.78rem] text-muted">Verified by</dt>
                      <dd className="text-ink-2">
                        <Md text={verified} />
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[0.78rem] text-muted">Stored on chain as</dt>
                      <dd className="text-ink-2">
                        <Md text={stored} />
                      </dd>
                    </div>
                  </dl>
                </div>
              ))}
            </div>
            <p className="mt-6 max-w-3xl text-[0.97rem] leading-relaxed text-muted">
              ML-DSA rests on module-lattice problems and on SHAKE (SHA-3); LMS rests only on properties of SHA-256 (SHA-2). The application runs in{" "}
              <span className="text-ink">Normal</span> mode with both roots, or in <span className="text-ink">Recovery</span> mode, where the primary is retired
              and its verifier is never called. An <span className="text-ink">epoch</span> counter increments with every incident.
            </p>
          </section>

          <section>
            <H id="why" kicker="Why">
              A strong base, and one family under everything.
            </H>
            <div className="mt-6 max-w-3xl space-y-4 text-[1.02rem] leading-relaxed text-ink-2">
              {docs.why.map((p, i) => (
                <p key={i}>
                  <Md text={p} />
                </p>
              ))}
            </div>
          </section>

          <section>
            <H id="invariant" kicker="The Bedrock Continuity Invariant">
              Six clauses, for an adversary who controls the ML-DSA family.
            </H>
            <figure className="panel mt-8 p-6 sm:p-8">
              <blockquote>
                <p className="font-display text-[1.25rem] leading-relaxed font-light text-ink">{inv.lead}</p>
                <ol className="mt-5 space-y-3">
                  {inv.clauses.map((c, i) => (
                    <li key={i} className="flex gap-4 text-[1rem] leading-relaxed text-ink-2">
                      <span className="num font-mono text-[0.85rem] text-idle">{i + 1}</span>
                      <span>
                        <Md text={c} />
                      </span>
                    </li>
                  ))}
                </ol>
              </blockquote>
              <figcaption className="mt-6">
                <Source path="docs/guarantees.md" />
              </figcaption>
            </figure>
            <div className="mt-8 border-t border-lms/60 pt-6">
              <p className="kicker text-lms">The roots are not symmetric</p>
              <p className="mt-2 max-w-3xl text-[0.98rem] leading-relaxed text-ink-2">
                <Md text={inv.asymmetry} />
              </p>
            </div>
          </section>

          <section>
            <H id="properties" kicker="Properties P1 to P10">
              Each clause, tied to code and to a test.
            </H>
            <ol className="mt-8">
              {inv.properties.map((p) => (
                <li key={p.id} className="border-t border-rule-soft last:border-b">
                  <details className="group">
                    <summary className="flex cursor-pointer list-none items-baseline gap-4 py-4 [&::-webkit-details-marker]:hidden">
                      <span className="w-8 shrink-0 font-mono text-[0.8rem] text-idle">{p.id}</span>
                      <span className="flex-1 font-medium text-ink">{p.title}</span>
                      <svg viewBox="0 0 12 12" className="h-3 w-3 shrink-0 self-center text-muted transition-transform group-open:rotate-180" aria-hidden="true">
                        <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
                      </svg>
                    </summary>
                    <div className="grid gap-5 pb-6 text-[0.92rem] leading-relaxed sm:pl-12 md:grid-cols-3">
                      <p className="text-ink-2 md:col-span-3">
                        <Md text={p.body} />
                      </p>
                      <div>
                        <p className="text-[0.75rem] text-muted">Enforced in</p>
                        <p className="mt-1 text-ink-2">
                          <Md text={p.enforced} />
                        </p>
                      </div>
                      <div className="md:col-span-2">
                        <p className="text-[0.75rem] text-muted">Evidence</p>
                        <p className="mt-1 text-ink-2">
                          <Md text={p.evidence} />
                        </p>
                      </div>
                    </div>
                  </details>
                </li>
              ))}
            </ol>
          </section>

          <section>
            <H id="strength" kicker="How strong the evidence is">
              Evidence, not proof.
            </H>
            <ul className="mt-8 grid gap-6 md:grid-cols-2">
              {docs.strength.map((b) => (
                <li key={b.title} className="border-l-2 border-rule pl-5">
                  <p className="font-medium text-ink">{b.title.replace(/\.$/, "")}</p>
                  <p className="mt-1.5 text-[0.93rem] leading-relaxed text-muted">
                    <Md text={b.body} />
                  </p>
                  {b.items.length > 0 && (
                    <ul className="mt-2 space-y-1 text-[0.9rem] text-muted">
                      {b.items.map((it) => (
                        <li key={it}>
                          · <Md text={it} />
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          </section>

          <section>
            <H id="qorechain" kicker="Built on QoreChain">
              What Bedrock uses from QoreChain&rsquo;s PQC layer.
            </H>
            <div className="mt-8 space-y-8">
              {docs.pqcUse.map((u) => (
                <div key={u.call} className="grid gap-4 border-t border-rule-soft pt-6 md:grid-cols-[11rem_1fr]">
                  <p className="font-mono text-[0.9rem] text-ink">
                    <Md text={u.call} />
                  </p>
                  <div className="space-y-3 text-[0.92rem] leading-relaxed">
                    <p className="text-ink-2">
                      <span className="text-muted">Where: </span>
                      <Md text={u.where} />
                    </p>
                    <p className="text-ink-2">
                      <span className="text-muted">Protects: </span>
                      <Md text={u.protects} />
                    </p>
                    <p className="text-muted">
                      <span>Tests: </span>
                      <Md text={u.tests} />
                    </p>
                  </div>
                </div>
              ))}
              <div className="grid gap-4 border-t border-rule-soft pt-6 md:grid-cols-[11rem_1fr]">
                <p className="font-mono text-[0.9rem] text-ink">EVM windows</p>
                <p className="text-[0.92rem] leading-relaxed text-ink-2">
                  {evidence.windows.total} windows from the four roles, read from the chain. All {othersScoped} of {othersTotal} opened by the relayer, attacker
                  and user are scoped to Bedrock&rsquo;s contracts; the owner&rsquo;s {owner.windows - owner.scoped} unscoped windows are the deployment
                  sessions, since a scoped window cannot create contracts. <Source path="docs/results/windows-live.json" className="ml-1" />
                </p>
              </div>
              <p className="text-[0.92rem] text-muted">
                Tooling uses <code className="inline-code">@qorechain/sdk</code> and <code className="inline-code">@qorechain/evm</code>, following the
                patterns of QoreChain&rsquo;s <code className="inline-code">build-before-qday</code> workshops.
              </p>
            </div>
          </section>

          <section>
            <H id="build" kicker="Build on it">
              Inherit two roots in a few lines.
            </H>
            <p className="mt-4 max-w-3xl text-[0.98rem] leading-relaxed text-muted">
              A contract inherits <code className="inline-code">BedrockCore</code>, authorizes each action with{" "}
              <code className="inline-code">_authorize</code>, and charges its value to the signers&rsquo; budgets with{" "}
              <code className="inline-code">_charge</code>. Install it with <code className="inline-code">forge install</code>, or from npm as <code className="inline-code">bedrock-continuity</code> (SDK, CLI and contracts); the example compiles in a fresh project. The integration guide lists the rules that keep the guarantee intact.
            </p>
            <pre className="mt-6 overflow-x-auto rounded-xl border border-rule bg-sunk px-6 py-4 text-[0.82rem] leading-relaxed text-ink">
              <code>{docs.install}</code>
            </pre>
            <pre className="mt-3 overflow-x-auto rounded-xl border border-rule bg-bedrock p-6 text-[0.82rem] leading-relaxed text-on-dark">
              <code>{docs.integration}</code>
            </pre>
            <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2">
              <Source path="docs/integration.md" />
              <Source path="sdk/README.md" label="SDK: bedrock-continuity" />
              <Source path="contracts/evm/src/core/BedrockCore.sol" label="BedrockCore.sol" />
              <Source path="contracts/evm/src/examples/BedrockVault.sol" label="BedrockVault.sol" />
            </div>
          </section>

          <section>
            <H id="limits" kicker="Non-guarantees">
              What the invariant does not cover.
            </H>
            <ul className="mt-8 space-y-5">
              {docs.nonGuarantees.map((b) => (
                <li key={b.title} className="border-l-2 border-rule pl-5">
                  <p className="text-[0.97rem] leading-relaxed text-ink-2">
                    <span className="font-semibold text-ink">{b.title}</span> <Md text={b.body} />
                  </p>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
