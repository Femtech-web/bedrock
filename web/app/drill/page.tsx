import type { Metadata } from "next";
import deployment from "@/data/deployment.json";
import drill from "@/data/drill.json";
import { ReceiptCheck, ReceiptSummary, Receipts } from "@/components/Receipts";
import { VaultNow } from "@/components/VaultNow";
import { Address, Ext, PageHead, Pass, SectionHead, Source, SubNav, Tx } from "@/components/ui";
import { EXPERIENCE } from "@/lib/nav";
import { int, qor, utc } from "@/lib/format";
import { source } from "@/lib/site";

export const metadata: Metadata = {
  title: "The incident drill",
  description: "On diana: an attacker with a copy of the ML-DSA key, one LMS-signed incident from an unrelated relayer, and a contract that keeps paying its users.",
};

const ROLE = Object.fromEntries(Object.entries(deployment.roles).map(([role, addr]) => [addr, role]));

const CAST = [
  { role: "owner", about: "Runs the vault day to day with the ML-DSA key. The LMS recovery key is held separately." },
  { role: "user", about: "Deposits and asks for a withdrawal. Never signs anything that gives authority." },
  { role: "attacker", about: "Holds a copy of the owner's ML-DSA key. A simulation: the key is handed over, nothing is broken." },
  { role: "relayer", about: "An unrelated account. Delivers the LMS-signed incident and later actions; holds no authority." },
];

const incident = drill.transactions.findIndex((t) => t.label.includes("incident"));
const PHASES = [
  { title: "Normal operation", note: "ML-DSA-87 through pqcVerify, within the daily budget; one obligation signed by both roots.", txs: drill.transactions.slice(0, incident).filter((t) => ROLE[t.from] !== "attacker") },
  { title: "A copy of the daily key", note: "The attacker queues an obligation to itself and delegates an allowance. An over-budget payout is refused.", txs: drill.transactions.slice(0, incident).filter((t) => ROLE[t.from] === "attacker") },
  { title: "One LMS signature", note: "The relayer submits the incident. The epoch advances, the ML-DSA root is retired, the vault enters Recovery mode.", txs: drill.transactions.slice(incident, incident + 1) },
  { title: "Carrying on", note: "The void grant's reserve is released, the LMS root pays without pqcVerify, and everything owed to the user pays out.", txs: drill.transactions.slice(incident + 1) },
];

const value = (v: string) => (/^\d{15,}$/.test(v) ? `${qor(v)} QOR` : v);

export default function DrillPage() {
  return (
    <div className="shell">
      <SubNav items={EXPERIENCE} current="/drill" />
      <PageHead kicker={`Incident drill · diana testnet · ${utc(drill.ranAt)}`} title="One LMS signature, and the contract carries on.">
        <p>
          A copy of the owner&rsquo;s ML-DSA key is given to an attacker. The attacker queues a malicious obligation and a delegation. An unrelated relayer
          then submits one LMS-signed incident. The malicious grants are void, the user&rsquo;s withdrawal and the pre-incident obligation pay out, the
          surviving root pays without <code className="inline-code">pqcVerify</code>, and the retired root cannot undo any of it.
        </p>
      </PageHead>

      <div className="grid gap-px overflow-hidden rounded-xl border border-rule bg-rule sm:grid-cols-2 lg:grid-cols-4">
        {CAST.map((c) => (
          <div key={c.role} className="bg-card p-5">
            <p className="flex items-center justify-between">
              <span className="font-display text-[1.2rem] capitalize">{c.role}</span>
              <Address address={deployment.roles[c.role as keyof typeof deployment.roles]} className="text-[0.72rem] text-muted" />
            </p>
            <p className="mt-2 text-[0.88rem] leading-relaxed text-muted">{c.about}</p>
          </div>
        ))}
      </div>

      <Receipts hashes={drill.transactions.map((t) => t.hash)}>
        <section className="mt-20">
          <SectionHead kicker={`${drill.transactions.length} transactions`} title="What happened, in order.">
            <p className="font-mono text-[0.82rem]">
              <ReceiptSummary txs={drill.transactions} />
            </p>
          </SectionHead>
          <div className="mt-10 space-y-10">
            {PHASES.map((p, i) => (
              <div key={p.title} className="grid gap-5 lg:grid-cols-[17rem_1fr] lg:gap-10">
                <div>
                  <p className="font-mono text-[0.75rem] text-idle">0{i + 1}</p>
                  <h3 className="mt-1 text-[1.2rem] leading-snug">{p.title}</h3>
                  <p className="mt-2 text-[0.9rem] leading-relaxed text-muted">{p.note}</p>
                </div>
                <ul className={`panel divide-y divide-rule-soft self-start overflow-hidden `}>
                  {p.txs.map((t) => (
                    <li key={t.hash} className="grid gap-x-4 gap-y-1.5 px-5 py-4 sm:grid-cols-[1fr_auto] sm:items-center">
                      <div className="min-w-0">
                        <p className="text-[0.95rem] text-ink">{t.label}</p>
                        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.8rem] text-muted">
                          <span className="rounded-full bg-sunk px-2 py-0.5 font-mono text-[0.68rem] capitalize">{ROLE[t.from] ?? "account"}</span>
                          <Tx hash={t.hash} />
                          <span className="num">block {int(t.block)}</span>
                          <span className="num">{int(t.gasUsed)} gas</span>
                        </p>
                      </div>
                      <ReceiptCheck hash={t.hash} gas={t.gasUsed} block={t.block} />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      </Receipts>

      <section className="mt-24">
        <SectionHead kicker={drill.summary} title="Every check, read from the chain during the run.">
          <p>
            Refusals were checked with simulated calls, so nothing was spent on them. Each check is recorded with what was expected and what diana returned.
          </p>
        </SectionHead>
        <div className="panel mt-10 overflow-x-auto">
          <table className="w-full min-w-[38rem] text-left text-[0.9rem]">
            <thead>
              <tr className="border-b border-rule text-[0.8rem] text-muted">
                <th scope="col" className="w-10 py-3 pl-6" />
                <th scope="col" className="px-3 py-3 font-medium">Check</th>
                <th scope="col" className="px-3 py-3 font-medium">Expected</th>
                <th scope="col" className="px-6 py-3 font-medium">Diana returned</th>
              </tr>
            </thead>
            <tbody>
              {drill.checks.map((c) => (
                <tr key={c.check} className="border-t border-rule-soft">
                  <td className="py-3 pl-6">
                    <Pass ok={c.pass} />
                  </td>
                  <th scope="row" className="px-3 py-3 font-normal text-ink">
                    {c.check}
                  </th>
                  <td className="px-3 py-3 font-mono text-[0.8rem] text-muted">{value(c.expected)}</td>
                  <td className="px-6 py-3 font-mono text-[0.8rem] text-ink">{value(c.actual)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-[0.88rem] text-muted">
          <span>{drill.simulation}</span>
          <Source path="docs/results/g3-live-drill.json" />
        </p>
      </section>

      <section className="mt-24 grid gap-10 lg:grid-cols-[1fr_1.4fr] lg:items-start">
        <SectionHead kicker="Still true today" title="The vault is still in Recovery mode.">
          <p>
            Vault <Address address={drill.vault} />, read live. Its mode and epoch have not moved since the incident; deposits move whenever anyone{" "}
            <a href="/use" className="link">
              use it with QoreX
            </a>
            . <Ext href={source("docs/integration.md#4-prove-it-the-drill")}>Run the drill yourself</Ext> against a fresh deployment.
          </p>
        </SectionHead>
        <VaultNow vault={drill.vault} />
      </section>
    </div>
  );
}
