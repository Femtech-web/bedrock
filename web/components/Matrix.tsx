import baselines from "@/data/baselines.json";

type Design = (typeof baselines.designs)[number];
type Cell = Design["cells"]["K"];

export const SCENARIOS = [
  { id: "K", title: "One ML-DSA key stolen", short: "Key stolen" },
  { id: "F", title: "Every ML-DSA signature forgeable", short: "Family forgeable" },
  { id: "O", title: "ML-DSA verifier rejects everything", short: "Verifier outage" },
] as const;

const OUTAGE: Record<string, string> = {
  A: "no other root",
  B: "guardian is ML-DSA too",
  D1: "the LMS signer pays alone",
  D2: "every payout needs ML-DSA",
  D3: "two LMS keys sign",
  C: "LMS root, no pqcVerify call",
};

function Value({ design, scenario, cell }: { design: Design; scenario: "K" | "F" | "O"; cell: Cell }) {
  if (scenario === "O") {
    return (
      <>
        <span className={`font-medium ${cell.payout ? "text-ok" : "text-idle"}`}>{cell.payout ? "keeps paying" : "frozen"}</span>
        <span className="mt-0.5 block text-[0.78rem] text-muted">{OUTAGE[design.id]}</span>
      </>
    );
  }
  const take = Number(cell.take);
  const color = take === 0 ? "text-ok" : take >= Number(baselines.treasury) ? "text-loss" : "text-ink-2";
  return (
    <>
      <span className={`num font-medium ${color}`}>{take} lost</span>
      <span className="mt-0.5 block text-[0.78rem] text-muted">{cell.control ? (take > 0 ? "then recovers" : "keeps control") : "control lost"}</span>
    </>
  );
}

export function Matrix({ ids, lmsColumn = true }: { ids?: string[]; lmsColumn?: boolean }) {
  const order = ids ?? ["A", "B", "D1", "D2", "D3", "C"];
  const rows = order.map((id) => baselines.designs.find((d) => d.id === id)!);
  const stacked = [...rows.filter((d) => d.id === "C"), ...rows.filter((d) => d.id !== "C")];
  return (
    <>
    <ul className="space-y-3 md:hidden">
      {stacked.map((d) => (
        <li key={d.id} className={`panel p-5 ${d.id === "C" ? "shadow-[inset_3px_0_0_var(--lms)]" : ""}`}>
          <p className="flex items-baseline gap-2">
            <span className="font-mono text-[0.75rem] text-muted">{d.id}</span>
            <span className="font-medium text-ink">{d.name}</span>
          </p>
          <p className="mt-0.5 text-[0.8rem] text-muted">{d.detail}</p>
          <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-[0.9rem]">
            {SCENARIOS.map((s) => (
              <div key={s.id}>
                <dt className="text-[0.75rem] text-idle">{s.title}</dt>
                <dd className="mt-0.5">
                  <Value design={d} scenario={s.id} cell={d.cells[s.id]} />
                </dd>
              </div>
            ))}
            {lmsColumn && (
              <div>
                <dt className="text-[0.75rem] text-idle">Routine payout needs</dt>
                <dd className={`mt-0.5 ${d.lmsPerPayout ? "text-ink" : "text-ink-2"}`}>{d.lmsPerPayout ? `ML-DSA + ${d.lmsPerPayout} LMS signature` : "ML-DSA alone"}</dd>
              </div>
            )}
          </dl>
        </li>
      ))}
    </ul>
    <div className="panel hidden overflow-x-auto md:block">
      <table className="w-full min-w-[44rem] border-collapse text-left text-[0.92rem]">
        <caption className="sr-only">Attacker take, out of a {baselines.treasury} QOR treasury, for each design under each failure</caption>
        <thead>
          <tr className="border-b border-rule">
            <th scope="col" className="px-5 pt-5 pb-3 font-mono text-[0.7rem] font-normal tracking-[0.12em] text-muted uppercase sm:px-6">
              Design
            </th>
            {SCENARIOS.map((s) => (
              <th key={s.id} scope="col" className="px-4 pt-5 pb-3 align-bottom text-[0.82rem] font-medium text-ink-2">
                <span className="mr-1.5 font-mono text-[0.72rem] text-muted">{s.id}</span>
                {s.title}
              </th>
            ))}
            {lmsColumn && (
              <th scope="col" className="px-4 pt-5 pb-3 pr-6 align-bottom text-[0.82rem] font-medium text-ink-2">
                Routine payout needs
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((d) => {
            const bedrock = d.id === "C";
            return (
              <tr key={d.id} className={`border-t border-rule-soft align-top ${bedrock ? "bg-raised" : ""}`}>
                <th scope="row" className={`px-5 py-4 font-normal sm:px-6 ${bedrock ? "shadow-[inset_3px_0_0_var(--lms)]" : ""}`}>
                  <span className="flex items-baseline gap-2">
                    <span className="font-mono text-[0.75rem] text-muted">{d.id}</span>
                    <span className="font-medium text-ink">{d.name}</span>
                  </span>
                  <span className="mt-0.5 block pl-0 text-[0.8rem] text-muted sm:pl-7">{d.detail}</span>
                </th>
                {SCENARIOS.map((s) => (
                  <td key={s.id} className="px-4 py-4">
                    <Value design={d} scenario={s.id} cell={d.cells[s.id]} />
                  </td>
                ))}
                {lmsColumn && (
                  <td className="px-4 py-4 pr-6">
                    <span className={d.lmsPerPayout ? "text-ink" : "text-ink-2"}>{d.lmsPerPayout ? `ML-DSA + ${d.lmsPerPayout} LMS signature` : "ML-DSA alone"}</span>
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
    </>
  );
}
