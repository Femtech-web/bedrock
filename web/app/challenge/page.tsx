import type { Metadata } from "next";
import challenge from "@/data/challenge.json";
import { ChallengeBoard } from "@/components/ChallengeBoard";
import { RefusalProbe } from "@/components/RefusalProbe";
import { Address, Command, Disclose, Ext, Kicker, PageHead, SectionHead, Source, Status, SubNav, Tx } from "@/components/ui";
import { int, qor } from "@/lib/format";
import { EXPERIENCE } from "@/lib/nav";
import { REPO, source } from "@/lib/site";

export const metadata: Metadata = {
  title: "The public challenge",
  description: "Three vaults on diana with every ML-DSA secret key published. Two were emptied; Bedrock lost only its budget and locked the key out.",
};

const recorded = { A: "0", B: "0", C: String(BigInt(Math.round(Number(challenge.stillHolds) * 1e6)) * 10n ** 12n) };
const time = (iso: string) => iso.slice(11, 19);

type Event = (typeof challenge.events)[number];

const STEPS: { title: string; body: string; events: number[]; tone: string }[] = [
  { title: "Normal operation", body: "All three vaults hold 0.3 QOR in Normal mode, and every ML-DSA key is public.", events: [0], tone: "bg-idle" },
  { title: "Compromise", body: "With the published keys, A and B are emptied in two transactions.", events: [1, 2], tone: "bg-loss" },
  { title: "Exposure protection", body: "The same attempt on C is refused. Only its single-family budget, 0.05 QOR, goes through.", events: [3, 4], tone: "bg-warn" },
  { title: "Independent recovery", body: "C's offline LMS root retires the published key. An unrelated account delivers it.", events: [6], tone: "bg-lms" },
  { title: "Continued operation", body: "The published key is refused before verification. C holds 0.25 QOR in Recovery mode.", events: [7, 8], tone: "bg-ok" },
];

function EventRow({ e }: { e: Event }) {
  if ("status" in e && e.status) {
    return (
      <div className="flex flex-wrap gap-x-5 gap-y-1 font-mono text-[0.78rem] text-muted">
        <span className="text-idle">state</span>
        {Object.entries(e.status).map(([k, v]) => (
          <span key={k}>
            <span className="text-ink-2">{k}</span> {String(v).replace(/ mode /, " · ").replace(/ epoch /, " · epoch ")}
          </span>
        ))}
      </div>
    );
  }
  const refused = "outcome" in e && e.outcome === "refused";
  const label = "response" in e && e.response ? "LMS response" : refused ? "refused" : /budget/.test(("attempt" in e && e.attempt) || "") ? "within budget" : "taken";
  return (
    <div>
      <p className="text-ink">
        <span className="mr-2 font-mono text-[0.7rem] text-muted uppercase">{label}</span>
        {"response" in e && e.response ? e.response : "attempt" in e ? e.attempt : ""}
      </p>
      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.84rem] text-muted">
        {refused && "reason" in e ? (
          <>
            <code className="inline-code">{e.reason}</code>
            <span>refused when simulated, so no transaction was sent</span>
          </>
        ) : e.tx ? (
          <>
            <Tx hash={e.tx.hash} /> <span className="num">{int(e.tx.gasUsed)} gas</span>
            {"response" in e && <span>relayed by an unrelated account</span>}
          </>
        ) : null}
      </p>
    </div>
  );
}

const RULES = [
  { title: "In scope.", body: "The three vaults and their published keys, on diana only. Anything you can build with those keys counts." },
  {
    title: "Out of scope.",
    body: "Every other contract, account and key, QoreChain's own infrastructure (RPC, validators, faucet, explorer), and anything that degrades service for others. Never reuse these keys.",
  },
  { title: "Test funds.", body: "The vaults hold test QOR from the public faucet, with no monetary value." },
  { title: "Simulation, not cryptanalysis.", body: "Publishing the keys simulates a failure of the whole ML-DSA family. No claim is made that ML-DSA has been broken." },
];

export default function ChallengePage() {
  const p = challenge.policy;
  const ev = challenge.events;
  return (
    <div className="shell">
      <SubNav items={EXPERIENCE} current="/challenge" />
      <PageHead kicker="Live challenge · diana testnet" title="Every daily key is public. Bedrock’s vault still holds.">
        <p>
          Three vaults on QoreChain&rsquo;s diana testnet each started with {qor(challenge.fundedEach)} QOR. Every ML-DSA-87 secret key that controls
          them is published in <Ext href={source("challenge/keys.json")}>challenge/keys.json</Ext>, which simulates a failure of the whole family. Only
          vault C&rsquo;s LMS recovery key is secret.
        </p>
      </PageHead>

      <ChallengeBoard vaults={challenge.vaults} fundedEach={challenge.fundedEach} recorded={recorded} variant="full" />

      <figure className="mt-20 border-y border-rule-soft py-12">
        <Kicker>The claim under test</Kicker>
        <blockquote className="mt-5 max-w-4xl font-display text-[1.6rem] leading-snug font-light tracking-[-0.02em] text-ink sm:text-[2rem]">
          With every ML-DSA key public, nobody can take more than the {qor(p.periodLimit)} QOR budget C has already paid out, and nobody could stop
          C&rsquo;s recovery root from retiring the published key.
        </blockquote>
      </figure>

      <section className="mt-24">
        <SectionHead kicker="What happened · our own first attempt" title="Two vaults emptied. One held.">
          <p>
            We made the first attempt ourselves on 2026-12-01, with the published keys and a separate attacker account. This is recorded history, not
            the live state above.
          </p>
        </SectionHead>
        <p className="mt-6">
          <Status kind="onchain">
            Verified on chain<span className="hidden sm:inline"> · re-read by make verify-live</span>
          </Status>
        </p>
        <ol className="mt-10 grid grid-cols-1 gap-x-8 gap-y-8 md:grid-cols-5">
          {STEPS.map((s, i) => {
            const first = ev[s.events[0]];
            const txs = s.events.map((k) => ev[k]).filter((e) => e.tx);
            return (
              <li key={s.title} className="relative border-t border-rule pt-5">
                <span aria-hidden="true" className={`absolute -top-[3.5px] left-0 h-1.5 w-1.5 rounded-full ${s.tone}`} />
                <p className="font-mono text-[0.7rem] text-idle">
                  {i + 1} · {time(first.at)} UTC
                </p>
                <h3 className="mt-2 text-[1.15rem] leading-snug">{s.title}</h3>
                <p className="mt-2 text-[0.9rem] leading-relaxed text-muted">{s.body}</p>
                {txs.length > 0 && (
                  <p className="mt-3 flex flex-wrap gap-x-3 gap-y-1">
                    {txs.map((e) => (
                      <Tx key={e.tx!.hash} hash={e.tx!.hash} className="text-[0.78rem] text-muted" />
                    ))}
                  </p>
                )}
              </li>
            );
          })}
        </ol>
        <div className="mt-12">
          <Disclose summary="Every event, with blocks, gas and refusal reasons" meta={<span className="font-mono text-[0.72rem] text-muted">{ev.length} events</span>}>
            <ol className="relative border-l border-rule">
              {ev.map((e, i) => (
                <li key={i} className="relative grid grid-cols-1 gap-2 pb-6 pl-6 sm:grid-cols-[8.5rem_1fr] sm:gap-6">
                  <span aria-hidden="true" className="absolute top-1.5 -left-[3.5px] h-1.5 w-1.5 rounded-full bg-rule" />
                  <p className="font-mono text-[0.75rem] text-muted">
                    {time(e.at)} UTC
                    <span className="block text-idle">block {int(e.block)}</span>
                  </p>
                  <EventRow e={e} />
                </li>
              ))}
            </ol>
            <p className="mt-2 max-w-3xl text-[0.9rem] leading-relaxed text-muted">
              Every event is in <Ext href={source("docs/results/challenge-live.json")}>challenge-live.json</Ext>. An earlier set of challenge vaults, built
              before the QCAI Stage 1 fix and with different keys, behaved the same way: <Ext href={source("docs/results/run-1/")}>run-1</Ext>.
            </p>
          </Disclose>
        </div>
      </section>

      <section className="mt-24">
        <RefusalProbe vault={challenge.vaults.C} primaryKey={challenge.cPrimaryKey} />
      </section>

      <section className="mt-24 grid grid-cols-1 gap-12 lg:grid-cols-2">
        <div>
          <SectionHead kicker="Take the challenge" title="Anything you can build with the published keys counts.">
            <p>
              You need a diana account with a registered ML-DSA-87 key and an EVM window (QoreChain&rsquo;s <code className="inline-code">build-before-qday</code>{" "}
              workshop 2 shows how). The script is a convenience.
            </p>
          </SectionHead>
          <div className="mt-8 rounded-xl border border-rule-soft bg-sunk px-5 py-2">
            <Command>cd tools && pnpm install</Command>
            <Command note="your own testnet account">export CHALLENGER_PRIVATE_KEY=0x...</Command>
            <Command>pnpm challenge status</Command>
            <Command>pnpm challenge attempt C 0xYourAddress</Command>
          </div>
        </div>
        <div className="lg:pt-10">
          <h3 className="text-[1.2rem]">What counts as a counterexample</h3>
          <p className="mt-3 text-[0.98rem] leading-relaxed text-ink-2">
            Any one of these on vault C: its treasury ({challenge.stillHolds} QOR, not counting anyone&rsquo;s own deposit) shrinks without a signature from
            its LMS recovery key; it accepts any authorization signed with its published ML-DSA key; or its mode, epoch or keys change without its LMS key.
          </p>
          <p className="mt-4 text-[0.95rem] leading-relaxed text-muted">
            For a challenge result, <Ext href={`${REPO}/issues`}>open an issue</Ext> with the transaction hashes. For a defect in Bedrock&rsquo;s code that
            could affect other deployments, report it privately first through the repository&rsquo;s <Ext href={`${REPO}/security`}>Security tab</Ext>.
            Issues in QoreChain itself belong with QoreChain, under its own disclosure policy.
          </p>
        </div>
      </section>

      <section className="mt-16">
        <Disclose summary="Scope and ground rules">
          <ul className="max-w-3xl space-y-3 text-[0.95rem] leading-relaxed text-muted">
            {RULES.map((r) => (
              <li key={r.title}>
                <span className="font-medium text-ink">{r.title}</span> {r.body}
              </li>
            ))}
          </ul>
        </Disclose>
        <Disclose summary="The three contracts and C’s policy">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[36rem] text-left text-[0.9rem]">
              <thead>
                <tr className="text-[0.8rem] text-muted">
                  <th scope="col" className="py-2 pr-4 font-medium">Vault</th>
                  <th scope="col" className="px-4 py-2 font-medium">Address</th>
                  <th scope="col" className="px-4 py-2 font-medium">Deployment</th>
                  <th scope="col" className="py-2 pl-4 text-right font-medium">Gas</th>
                </tr>
              </thead>
              <tbody>
                {challenge.deployTxs
                  .filter((t) => t.label.startsWith("deploy"))
                  .map((t) => {
                    const k = t.label.match(/challenge (\w)/)?.[1] as "A" | "B" | "C";
                    return (
                      <tr key={t.hash} className="border-t border-rule-soft">
                        <th scope="row" className="py-3 pr-4 text-left font-normal">
                          <span className="font-mono text-muted">{k}</span> <span className="text-ink-2">{t.label.replace(/^deploy challenge \w \(|\)$/g, "")}</span>
                        </th>
                        <td className="px-4 py-3">
                          <Address address={challenge.vaults[k]} />
                        </td>
                        <td className="px-4 py-3">
                          <Tx hash={t.hash} />
                        </td>
                        <td className="num py-3 pl-4 text-right text-muted">{int(t.gasUsed)}</td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
          <p className="mt-4 text-[0.88rem] text-muted">
            C&rsquo;s policy: {qor(p.periodLimit)} QOR per {Number(p.periodLength) / 3600}-hour window for either root alone, {qor(p.cap)} QOR between dual
            checkpoints. <Source path="deployments/diana/challenge.json" className="ml-1" />
          </p>
        </Disclose>
      </section>
    </div>
  );
}
