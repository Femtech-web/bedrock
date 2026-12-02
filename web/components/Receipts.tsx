"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { rpcBatch } from "@/lib/chain";

type Receipt = { status: string; gasUsed: number; block: number } | null;
type State = { receipts: Map<string, Receipt>; failed: boolean };

const Ctx = createContext<State>({ receipts: new Map(), failed: false });

/** Fetches the receipts of the given transactions from diana once, for the badges inside it. */
export function Receipts({ hashes, children }: { hashes: string[]; children: ReactNode }) {
  const [state, setState] = useState<State>({ receipts: new Map(), failed: false });
  const key = hashes.join(",");
  useEffect(() => {
    let alive = true;
    const list = key.split(",");
    rpcBatch(list.map((h) => ({ method: "eth_getTransactionReceipt", params: [h] })))
      .then((rs) => {
        if (!alive) return;
        const m = new Map<string, Receipt>();
        rs.forEach((r, i) => {
          const x = r.result as { status: string; gasUsed: string; blockNumber: string } | null;
          m.set(list[i], x ? { status: x.status, gasUsed: Number(x.gasUsed), block: Number(x.blockNumber) } : null);
        });
        setState({ receipts: m, failed: false });
      })
      .catch(() => alive && setState({ receipts: new Map(), failed: true }));
    return () => {
      alive = false;
    };
  }, [key]);
  return <Ctx.Provider value={state}>{children}</Ctx.Provider>;
}

/** Whether diana's receipt matches the recorded status, gas and block. */
export function ReceiptCheck({ hash, gas, block }: { hash: string; gas: number; block: number }) {
  const { receipts, failed } = useContext(Ctx);
  if (failed) return <span className="font-mono text-[0.7rem] text-idle">not checked</span>;
  if (!receipts.has(hash))
    return (
      <span className="inline-flex items-center gap-1.5 font-mono text-[0.7rem] text-idle">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-idle" aria-hidden="true" />
        checking
      </span>
    );
  const r = receipts.get(hash);
  const ok = !!r && r.status === "0x1" && r.gasUsed === gas && r.block === block;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-mono text-[0.68rem] ${ok ? "bg-ok-soft text-ok" : "bg-loss-soft text-loss"}`}
      title={r ? `status ${r.status}, gas ${r.gasUsed}, block ${r.block}` : "not found"}
    >
      {ok ? "✓ on chain" : r ? "differs" : "not found"}
    </span>
  );
}

export function ReceiptSummary({ txs }: { txs: { hash: string; gasUsed: number; block: number }[] }) {
  const { receipts, failed } = useContext(Ctx);
  if (failed) return <span className="text-muted">diana unreachable from this browser; receipts not checked</span>;
  if (receipts.size === 0) return <span className="text-muted">checking {txs.length} receipts on diana…</span>;
  const ok = txs.filter((t) => {
    const r = receipts.get(t.hash);
    return r && r.status === "0x1" && r.gasUsed === t.gasUsed && r.block === t.block;
  }).length;
  return (
    <span>
      <span className={ok === txs.length ? "text-ok" : "text-loss"}>
        {ok} of {txs.length}
      </span>{" "}
      receipts match the record (status, gas and block), read from diana by your browser
    </span>
  );
}
