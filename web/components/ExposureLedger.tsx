import exposure from "@/data/exposure.json";
import { Address, Disclose, Source, Tx } from "@/components/ui";
import { qor } from "@/lib/format";

const two = (n: number) => n.toFixed(2);
const NAME: Record<string, string> = { P: "period-only", B: "capped" };

type Step = { vault: string; from: string; attempt: string; outcome: string; reason?: string; tx?: { hash: string; gasUsed: number } };
type Exposure = {
  vaults: { P: string; B: string };
  periodLimit: string;
  periodLength: number;
  cap: string;
  fundedEach: string;
  summary?: string;
  periods: { period: number; P: number; B: number; refusedB: string | null }[];
  otherPaths: Step[];
  response: { summary?: string; events: Step[] } | null;
};

function StepRow({ s }: { s: Step }) {
  const refused = s.outcome === "refused";
  return (
    <li className="grid gap-x-5 gap-y-1 py-3 sm:grid-cols-[5.5rem_1fr_auto] sm:items-baseline">
      <span className={`w-fit rounded-full px-2 py-0.5 font-mono text-[0.68rem] uppercase ${refused ? "bg-ok-soft text-ok" : "bg-rule-soft text-ink-2"}`}>
        {refused ? "refused" : "sent"}
      </span>
      <span className="text-[0.93rem] text-ink">
        <span className="font-mono text-[0.75rem] text-muted">{NAME[s.vault] ?? s.vault} · {s.from}</span> {s.attempt.replace(/^copied key: /, "").replace(new RegExp(`^${s.from} `), "")}
        {s.attempt.startsWith("copied key") && <span className="text-muted"> (copied key)</span>}
      </span>
      <span className="text-[0.84rem] text-muted">{refused ? <code className="inline-code">{s.reason}</code> : s.tx && <Tx hash={s.tx.hash} />}</span>
    </li>
  );
}

export function ExposureLedger() {
  const e = exposure as Exposure;
  const totalP = e.periods.reduce((t, p) => t + p.P, 0);
  const totalB = e.periods.reduce((t, p) => t + p.B, 0);
  const minutes = e.periodLength / 60;
  return (
    <>
      <div className="panel mt-10 overflow-x-auto">
        <table className="w-full min-w-[36rem] text-left text-[0.9rem]">
          <caption className="sr-only">QOR taken per period by the holder of a copied ML-DSA key</caption>
          <thead>
            <tr className="border-b border-rule text-[0.8rem] text-muted">
              <th scope="col" className="px-5 py-3 font-medium">QOR taken, period</th>
              {e.periods.map((p) => (
                <th key={p.period} scope="col" className="px-3 py-3 text-right font-mono font-medium">{p.period}</th>
              ))}
              <th scope="col" className="px-5 py-3 text-right font-medium">Lost</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-t border-rule-soft">
              <th scope="row" className="px-5 py-3.5 text-left font-normal">
                <span className="text-ink-2">Period limit only</span>
              </th>
              {e.periods.map((p) => (
                <td key={p.period} className="num px-3 py-3.5 text-right text-loss">{two(p.P)}</td>
              ))}
              <td className="num px-5 py-3.5 text-right font-semibold text-loss">{two(totalP)}</td>
            </tr>
            <tr className="border-t border-rule-soft">
              <th scope="row" className="px-5 py-3.5 text-left font-normal">
                <span className="text-ink-2">With Bedrock&rsquo;s cap</span>
              </th>
              {e.periods.map((p) => (
                <td key={p.period} className={`num px-3 py-3.5 text-right ${p.B > 0 ? "text-ink-2" : "text-ok"}`} title={p.refusedB ?? undefined}>
                  {p.B > 0 ? two(p.B) : "refused"}
                </td>
              ))}
              <td className="num px-5 py-3.5 text-right font-semibold text-ink">{two(totalB)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="mt-4 max-w-3xl text-[0.93rem] leading-relaxed text-muted">
        Both started with {qor(e.fundedEach)} QOR and the same {qor(e.periodLimit)} QOR limit per {minutes}-minute period. The period-only vault lost{" "}
        {two(totalP)} QOR and keeps paying the copied key every period until its treasury is empty. The capped vault lost {two(totalB)} QOR, its cap, and
        then refused every payout and every other route the key tried.
      </p>
      <div className="mt-6">
        <Disclose summary="Every other route the copied key tried on the capped vault" meta={<span className="font-mono text-[0.72rem] text-muted">{e.otherPaths.length} refused</span>}>
          <ul className="divide-y divide-rule-soft">
            {e.otherPaths.map((s, i) => (
              <StepRow key={i} s={s} />
            ))}
          </ul>
        </Disclose>
      </div>
      {e.response && (
        <div className="mt-14">
          <h3 className="font-display text-[1.2rem] leading-snug">Then the capped vault&rsquo;s owner responds.</h3>
          <p className="mt-2 max-w-3xl text-[0.97rem] leading-relaxed text-muted">
            One LMS signature installs a new ML-DSA key. The new key starts with the cap the copied key spent, so its budget returns only when both roots sign
            a checkpoint, after the activation delay. The period-only vault is left as it was, with a user withdrawing in full while the copied key is still live there.
          </p>
          <div className="mt-6">
            <Disclose summary="The response, transaction by transaction" meta={<span className="font-mono text-[0.72rem] text-muted">{e.response.events.length} events</span>}>
              <ul className="divide-y divide-rule-soft">
                {e.response.events.map((s, i) => (
                  <StepRow key={i} s={s} />
                ))}
              </ul>
            </Disclose>
          </div>
        </div>
      )}
      <p className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-[0.85rem] text-muted">
        <span>
          period-only <Address address={e.vaults.P} /> · capped <Address address={e.vaults.B} />
        </span>
        <span>
          run: {e.summary}
          {e.response && ` · response: ${e.response.summary}`}
        </span>
        <Source path="docs/results/g4-exposure-live.json" label="g4-exposure-live.json" />
        {e.response && <Source path="docs/results/g4-exposure-response.json" label="g4-exposure-response.json" />}
        <Source path="tools/src/cli/exposure.ts" label="exposure.ts" />
      </p>
    </>
  );
}
