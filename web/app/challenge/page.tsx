import type { Metadata } from "next";
import challenge from "@/data/challenge.json";
import { ChallengeBoard } from "@/components/ChallengeBoard";
import { RefusalProbe } from "@/components/RefusalProbe";
import { Address, Command, Ext, Kicker, PageHead, SectionHead, Source, Status, Tx } from "@/components/ui";
import { int, qor } from "@/lib/format";
import { REPO, source } from "@/lib/site";

export const metadata: Metadata = {
  title: "The public challenge",
  description: "Three vaults on diana with every ML-DSA secret key published. Two were emptied; Bedrock lost only its budget and locked the key out.",
};

const recorded = { A: "0", B: "0", C: String(BigInt(Math.round(Number(challenge.stillHolds) * 1e6)) * 10n ** 12n) };
const time = (iso: string) => iso.slice(11, 19);

type Event = (typeof challenge.events)[number];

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
  if ("response" in e && e.response) {
    return (
      <div>
        <p className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-lms-soft px-2 py-0.5 font-mono text-[0.68rem] text-lms uppercase">LMS response</span>
          <span className="font-medium text-ink">{e.response}</span>
        </p>
        <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.84rem] text-muted">
          {e.tx && (
            <>
              <Tx hash={e.tx.hash} /> <span>relayed by an unrelated account</span> <span className="num">{int(e.tx.gasUsed)} gas</span>
            </>
          )}
        </p>
      </div>
    );
  }
  const refused = "outcome" in e && e.outcome === "refused";
  const budget = !refused && "attempt" in e && /budget/.test(e.attempt ?? "");
  const badge = refused ? "bg-ok-soft text-ok" : budget ? "bg-lms-soft text-lms" : "bg-loss-soft text-loss";
  return (
    <div>
      <p className="flex flex-wrap items-center gap-2">
        <span className={`rounded-full px-2 py-0.5 font-mono text-[0.68rem] uppercase ${badge}`}>{refused ? "refused" : budget ? "within budget" : "taken"}</span>
        <span className="font-medium text-ink">{"attempt" in e ? e.attempt : ""}</span>
      </p>
      <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.84rem] text-muted">
        {refused && "reason" in e ? (
          <>
            <code className="inline-code">{e.reason}</code>
            <span>refused when simulated, so no transaction was sent</span>
          </>
        ) : e.tx ? (
          <>
            <Tx hash={e.tx.hash} /> <span className="num">{int(e.tx.gasUsed)} gas</span>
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
  return (
    <div className="shell">
      <PageHead kicker="Open challenge · diana testnet" title="Every ML-DSA key is public. The claim is still open.">
        <p>
          Three vaults on QoreChain&rsquo;s diana testnet each started with {qor(challenge.fundedEach)} QOR. Every ML-DSA-87 secret key that controls
          them is published in <Ext href={source("challenge/keys.json")}>challenge/keys.json</Ext>. That simulates a failure of the whole ML-DSA family:
          anyone can sign as any of these keys. Vault C&rsquo;s LMS recovery key is the only key that stays secret.
        </p>
      </PageHead>

      <p className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-[0.85rem] text-muted">
        <Status kind="live" />
        Balances and C&rsquo;s mode, read from diana now. If diana is unreachable, the board says so and shows the last recorded state.
      </p>
      <ChallengeBoard vaults={challenge.vaults} fundedEach={challenge.fundedEach} recorded={recorded} variant="full" />

      <div className="mt-12 grid grid-cols-1 gap-8 border-y border-rule py-10 lg:grid-cols-[auto_1fr] lg:gap-16">
        <Kicker className="pt-1.5">The claim under test</Kicker>
        <p className="max-w-3xl font-serif text-[1.55rem] leading-snug sm:text-[1.8rem]">
          With every ML-DSA key public, nobody can take more than the {qor(p.periodLimit)} QOR budget C has already paid out, and nobody could stop
          C&rsquo;s recovery root from retiring the published key.
        </p>
      </div>

      <section className="mt-16">
        <RefusalProbe vault={challenge.vaults.C} primaryKey={challenge.cPrimaryKey} />
      </section>

      <section className="mt-24">
        <SectionHead kicker="The first attempt · ours · 2026-12-01" title="Two vaults emptied. One held.">
          <p>
            We made the first attempt ourselves, with the published keys and a separate attacker account. Every event is in{" "}
            <Ext href={source("docs/results/challenge-live.json")}>challenge-live.json</Ext>; every hash opens on QoreChain&rsquo;s explorer.
          </p>
        </SectionHead>
        <p className="mt-8 flex flex-wrap items-center gap-x-3 gap-y-2 text-[0.85rem] text-muted">
          <Status kind="onchain" />
          Recorded 2026-12-01; every transaction re-read by <code className="inline-code">make verify-live</code>. This is history, not the live state above.
        </p>
        <ol className="relative mt-6 border-l border-rule pl-0">
          {challenge.events.map((e, i) => (
            <li key={i} className="relative grid grid-cols-1 gap-2 pb-7 pl-6 sm:grid-cols-[8.5rem_1fr] sm:gap-6 sm:pl-8">
              <span
                aria-hidden="true"
                className={`absolute top-1.5 -left-[5px] h-2.5 w-2.5 rounded-full ring-4 ring-paper ${"status" in e ? "bg-rule" : "response" in e ? "bg-lms" : "outcome" in e && e.outcome === "refused" ? "bg-ok" : /budget/.test(("attempt" in e && e.attempt) || "") ? "bg-lms" : "bg-loss"}`}
              />
              <p className="font-mono text-[0.75rem] text-muted">
                {time(e.at)} UTC
                <span className="block text-idle">block {int(e.block)}</span>
              </p>
              <EventRow e={e} />
            </li>
          ))}
        </ol>
        <p className="mt-2 max-w-3xl text-[0.95rem] leading-relaxed text-muted">
          A and B are empty. C holds {challenge.stillHolds} QOR, guarded by a published ML-DSA key and an LMS key that is not published. An earlier set of
          challenge vaults, built before the QCAI Stage 1 fix and with different keys, behaved the same way:{" "}
          <Ext href={source("docs/results/run-1/")}>run-1</Ext>.
        </p>
      </section>

      <section className="mt-24 grid grid-cols-1 gap-10 lg:grid-cols-2">
        <div>
          <SectionHead kicker="Try it" title="Anything you can build with the published keys counts.">
            <p>
              You need a diana account with a registered ML-DSA-87 key and an EVM window (QoreChain&rsquo;s <code className="inline-code">build-before-qday</code>{" "}
              workshop 2 shows how). The script is a convenience.
            </p>
          </SectionHead>
          <div className="panel mt-8 px-5 py-2">
            <Command>cd tools && pnpm install</Command>
            <Command note="your own testnet account">export CHALLENGER_PRIVATE_KEY=0x...</Command>
            <Command>pnpm challenge status</Command>
            <Command>pnpm challenge attempt C 0xYourAddress</Command>
          </div>
        </div>
        <div>
          <SectionHead kicker="Ground rules" title="What is in scope, and what would count as a win." />
          <ul className="mt-8 space-y-5 text-[0.97rem] leading-relaxed text-ink-2">
            {RULES.map((r) => (
              <li key={r.title} className="border-l-2 border-rule pl-5">
                <span className="font-semibold text-ink">{r.title}</span> {r.body}
              </li>
            ))}
            <li className="border-l-2 border-lms/60 pl-5">
              <span className="font-semibold text-ink">What counts as a counterexample.</span> Any one of these on vault C: its treasury (0.25 QOR, not counting anyone&rsquo;s own deposit) shrinks without a signature
              from its LMS recovery key; it accepts any authorization signed with its published ML-DSA key; or its mode, epoch or keys change without its
              LMS key.
            </li>
            <li className="border-l-2 border-rule pl-5">
              <span className="font-semibold text-ink">Reporting.</span> For a challenge result, <Ext href={`${REPO}/issues`}>open an issue</Ext> with the
              transaction hashes. For a defect in Bedrock&rsquo;s code that could affect other deployments, report it privately first through the
              repository&rsquo;s <Ext href={`${REPO}/security`}>Security tab</Ext>. Issues in QoreChain itself belong with QoreChain, under its own
              disclosure policy.
            </li>
          </ul>
        </div>
      </section>

      <section className="mt-24">
        <Kicker>The three contracts</Kicker>
        <div className="panel mt-5 overflow-x-auto">
          <table className="w-full min-w-[40rem] text-left text-[0.9rem]">
            <thead>
              <tr className="border-b border-rule text-[0.8rem] text-muted">
                <th scope="col" className="px-6 py-3 font-medium">Vault</th>
                <th scope="col" className="px-4 py-3 font-medium">Address</th>
                <th scope="col" className="px-4 py-3 font-medium">Deployment</th>
                <th scope="col" className="px-6 py-3 text-right font-medium">Gas</th>
              </tr>
            </thead>
            <tbody>
              {challenge.deployTxs
                .filter((t) => t.label.startsWith("deploy"))
                .map((t) => {
                  const k = t.label.match(/challenge (\w)/)?.[1] as "A" | "B" | "C";
                  return (
                    <tr key={t.hash} className="border-t border-rule-soft">
                      <th scope="row" className="px-6 py-3 text-left font-normal">
                        <span className="font-mono text-muted">{k}</span> <span className="text-ink-2">{t.label.replace(/^deploy challenge \w \(|\)$/g, "")}</span>
                      </th>
                      <td className="px-4 py-3">
                        <Address address={challenge.vaults[k]} />
                      </td>
                      <td className="px-4 py-3">
                        <Tx hash={t.hash} />
                      </td>
                      <td className="num px-6 py-3 text-right text-muted">{int(t.gasUsed)}</td>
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
      </section>
    </div>
  );
}
