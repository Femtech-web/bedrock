"use client";

import { useEffect, useState } from "react";
import { MODE, decodeView, rpcBatch, viewCall } from "@/lib/chain";
import { int, qor } from "@/lib/format";

type Now = { mode: number; epoch: bigint; deposits: bigint; treasury: bigint; balance: bigint; block: number };

/** The drill vault's state today, read from diana in the browser. */
export function VaultNow({ vault }: { vault: string }) {
  const [now, setNow] = useState<Now | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    rpcBatch([
      viewCall(vault, "mode"),
      viewCall(vault, "epoch"),
      viewCall(vault, "totalDeposits"),
      viewCall(vault, "treasury"),
      { method: "eth_getBalance", params: [vault, "latest"] },
      { method: "eth_blockNumber", params: [] },
    ])
      .then((r) => {
        if (r.some((x) => x.error)) throw new Error();
        setNow({
          mode: Number(decodeView("mode", r[0].result)),
          epoch: decodeView("epoch", r[1].result),
          deposits: decodeView("totalDeposits", r[2].result),
          treasury: decodeView("treasury", r[3].result),
          balance: BigInt(r[4].result as string),
          block: Number(r[5].result),
        });
      })
      .catch(() => setFailed(true));
  }, [vault]);

  const items: [string, string][] = now
    ? [
        ["mode", MODE[now.mode] ?? String(now.mode)],
        ["epoch", String(now.epoch)],
        ["user deposits", `${qor(now.deposits)} QOR`],
        ["treasury", `${qor(now.treasury)} QOR`],
        ["balance", `${qor(now.balance)} QOR`],
      ]
    : [];

  return (
    <div className="panel p-6 sm:p-7">
      <p className="kicker">The drill vault today</p>
      {failed ? (
        <p className="mt-4 text-[0.92rem] text-muted">diana could not be reached from this browser.</p>
      ) : !now ? (
        <p className="mt-4 font-mono text-[0.8rem] text-idle">reading diana…</p>
      ) : (
        <>
          <dl className="mt-5 grid grid-cols-2 gap-x-5 gap-y-4 sm:grid-cols-3 xl:grid-cols-5">
            {items.map(([k, v]) => (
              <div key={k}>
                <dt className="text-[0.78rem] text-muted">{k}</dt>
                <dd className={`num mt-0.5 font-display text-[1.25rem] leading-tight whitespace-nowrap ${k === "mode" ? "text-lms" : "text-ink"}`}>{v}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-5 font-mono text-[0.7rem] text-muted">read from diana in your browser · block #{int(now.block)}</p>
        </>
      )}
    </div>
  );
}
