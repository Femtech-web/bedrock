"use client";

import { useEffect, useState } from "react";
import { MODE, decodeView, rpcBatch, viewCall } from "@/lib/chain";
import { int, qor, short } from "@/lib/format";
import { addressUrl } from "@/lib/site";

type Key = "A" | "B" | "C";
type Live = { balances: Record<Key, bigint>; mode: number; epoch: bigint; recoveryAvailable: bigint; block: number };

const DESIGN: Record<Key, { name: string; keys: string; families: ("mldsa" | "lms")[] }> = {
  A: { name: "Single ML-DSA key", keys: "its only key is published", families: ["mldsa"] },
  B: { name: "ML-DSA + ML-DSA guardian", keys: "both keys are published", families: ["mldsa", "mldsa"] },
  C: { name: "Bedrock: ML-DSA + LMS recovery", keys: "ML-DSA key published, LMS key secret", families: ["mldsa", "lms"] },
};

export function useChallenge(vaults: Record<Key, string>) {
  const [live, setLive] = useState<Live | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    const read = async () => {
      try {
        const r = await rpcBatch([
          { method: "eth_getBalance", params: [vaults.A, "latest"] },
          { method: "eth_getBalance", params: [vaults.B, "latest"] },
          { method: "eth_getBalance", params: [vaults.C, "latest"] },
          viewCall(vaults.C, "mode"),
          viewCall(vaults.C, "epoch"),
          { method: "eth_blockNumber", params: [] },
          viewCall(vaults.C, "available", [2]),
        ]);
        if (r.some((x) => x.error)) throw new Error("read failed");
        if (!alive) return;
        setLive({
          balances: { A: BigInt(r[0].result as string), B: BigInt(r[1].result as string), C: BigInt(r[2].result as string) },
          mode: Number(decodeView("mode", r[3].result)),
          epoch: decodeView("epoch", r[4].result),
          block: Number(r[5].result),
          recoveryAvailable: decodeView("available", r[6].result),
        });
        setFailed(false);
      } catch {
        if (alive) setFailed(true);
      }
    };
    read();
    const id = setInterval(read, 15000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [vaults.A, vaults.B, vaults.C]);
  return { live, failed };
}

function Bar({ funded, held, loading }: { funded: bigint; held: bigint | null; loading: boolean }) {
  const pct = held === null ? 0 : Number((held * 10000n) / funded) / 100;
  return (
    <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-loss-soft" role="presentation">
      <div
        className={`fill absolute inset-y-0 left-0 rounded-full ${loading ? "animate-pulse bg-rule" : "bg-ok"}`}
        style={{ width: loading ? "100%" : `${pct}%` }}
      />
    </div>
  );
}

function Dots({ families }: { families: ("mldsa" | "lms")[] }) {
  return (
    <span className="inline-flex gap-1" aria-hidden="true">
      {families.map((f, i) => (
        <span key={i} className={`h-2 w-2 rounded-full ${f === "mldsa" ? "bg-mldsa" : "bg-lms"}`} />
      ))}
    </span>
  );
}

export function ChallengeBoard({
  vaults,
  fundedEach,
  recorded,
  variant = "compact",
}: {
  vaults: Record<Key, string>;
  fundedEach: string;
  recorded: Record<Key, string>;
  variant?: "compact" | "full";
}) {
  const { live, failed } = useChallenge(vaults);
  const funded = BigInt(fundedEach);
  const loading = !live && !failed;
  const held = (k: Key) => (live ? live.balances[k] : failed ? BigInt(recorded[k]) : null);

  const status = (k: Key) => {
    const h = held(k);
    if (h === null) return "reading…";
    if (k !== "C") return h === 0n ? "emptied" : `${qor(h)} QOR left`;
    if (!live) return "recorded: Recovery mode";
    return `${MODE[live.mode] ?? live.mode} mode · epoch ${live.epoch}`;
  };

  const footer = (
    <p className="mt-4 font-mono text-[0.7rem] text-muted" aria-live="polite">
      {live ? (
        <>
          <span className="mr-2 inline-block h-1.5 w-1.5 translate-y-[-1px] rounded-full bg-ok" aria-hidden="true" />
          read from diana in your browser · <span className="whitespace-nowrap">block #{int(live.block)}</span>
        </>
      ) : failed ? (
        <>diana unreachable from this browser · showing the recorded state</>
      ) : (
        <>reading diana…</>
      )}
    </p>
  );

  if (variant === "compact") {
    return (
      <div>
        <ul className="divide-y divide-rule-soft">
          {(["A", "B", "C"] as Key[]).map((k) => {
            const h = held(k);
            return (
              <li key={k} className={`py-4 first:pt-0 last:pb-0 ${k === "C" ? "" : ""}`}>
                <div className="flex items-baseline justify-between gap-4">
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 text-[0.95rem] font-medium">
                      <span className="font-mono text-[0.8rem] text-muted">{k}</span>
                      <span>{DESIGN[k].name}</span>
                    </p>
                    <p className="mt-0.5 flex items-center gap-2 text-[0.8rem] text-muted">
                      <Dots families={DESIGN[k].families} />
                      {DESIGN[k].keys}
                    </p>
                  </div>
                  <p className="shrink-0 text-right">
                    <span className={`num font-display text-[1.5rem] leading-none ${h === 0n ? "text-loss" : "text-ink"}`}>{h === null ? "—" : qor(h)}</span>
                    <span className="num text-[0.8rem] text-muted"> / {qor(funded)} QOR</span>
                  </p>
                </div>
                <div className="mt-2.5 flex items-center gap-3">
                  <Bar funded={funded} held={h} loading={loading} />
                  <span className={`shrink-0 font-mono text-[0.68rem] tracking-wide uppercase ${k === "C" ? "text-ok" : "text-loss"}`}>{status(k)}</span>
                </div>
              </li>
            );
          })}
        </ul>
        {footer}
      </div>
    );
  }

  return (
    <div>
      <div className="grid gap-4 md:grid-cols-3">
        {(["A", "B", "C"] as Key[]).map((k) => {
          const h = held(k);
          const isC = k === "C";
          return (
            <article key={k} className={`panel flex flex-col p-6 ${isC ? "ring-1 ring-lms/40" : ""}`}>
              <div className="flex items-center justify-between">
                <span className="font-mono text-[0.78rem] text-muted">Vault {k}</span>
                <Dots families={DESIGN[k].families} />
              </div>
              <h3 className="mt-3 font-display text-[1.3rem] leading-snug">{DESIGN[k].name}</h3>
              <p className="mt-1 text-[0.88rem] text-muted">{DESIGN[k].keys}</p>
              <div className="mt-6 flex items-baseline gap-1.5">
                <span className={`num font-display text-[2.6rem] leading-none ${h === 0n ? "text-loss" : "text-ink"}`}>{h === null ? "—" : qor(h)}</span>
                <span className="num text-[0.9rem] text-muted">/ {qor(funded)} QOR</span>
              </div>
              <div className="mt-4">
                <Bar funded={funded} held={h} loading={loading} />
              </div>
              <p className={`mt-3 font-mono text-[0.72rem] tracking-wide uppercase ${isC ? "text-ok" : "text-loss"}`}>{status(k)}</p>
              {isC && (
                <p className="mt-2 text-[0.82rem] text-muted">
                  {live ? (
                    <>
                      ML-DSA root retired · LMS root may still commit <span className="num text-ink-2">{qor(live.recoveryAvailable)} QOR</span> now (period and cap)
                    </>
                  ) : (
                    "remaining allowance: unavailable until diana answers"
                  )}
                </p>
              )}
              <a href={addressUrl(vaults[k])} target="_blank" rel="noreferrer" title={vaults[k]} className="link mt-auto pt-5 font-mono text-[0.75rem] text-muted">
                {short(vaults[k], 10, 8)} on the explorer
              </a>
            </article>
          );
        })}
      </div>
      {footer}
    </div>
  );
}
