"use client";

import { useState } from "react";
import { PRIMARY_UNAVAILABLE, primaryPayoutCall, rpcBatch } from "@/lib/chain";
import { int } from "@/lib/format";

type Result = { kind: "refused"; data: string; block: number } | { kind: "other"; detail: string };

/**
 * Asks vault C, through eth_call, to pay 1 wei on the authority of its published ML-DSA key.
 * eth_call simulates against the latest state; nothing is signed or sent.
 */
export function RefusalProbe({ vault, primaryKey }: { vault: string; primaryKey: string }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  async function run() {
    setBusy(true);
    setResult(null);
    try {
      const [call, block] = await rpcBatch([primaryPayoutCall(vault, primaryKey), { method: "eth_blockNumber", params: [] }]);
      const data = call.error?.data ?? "";
      if (typeof data === "string" && data.startsWith(PRIMARY_UNAVAILABLE)) setResult({ kind: "refused", data, block: Number(block.result) });
      else setResult({ kind: "other", detail: call.error ? `${call.error.message} ${data}` : `call returned ${String(call.result)}` });
    } catch (e) {
      setResult({ kind: "other", detail: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel overflow-hidden">
      <div className="grid gap-6 p-6 sm:p-8 md:grid-cols-[1fr_auto] md:items-center">
        <div>
          <p className="kicker">Try it from this page</p>
          <p className="mt-3 max-w-xl text-[1.02rem] leading-relaxed text-ink-2">
            Ask vault C to pay 1 wei on the authority of its published ML-DSA key. This is an <code className="inline-code">eth_call</code>: diana
            simulates the call against its latest state and nothing is signed or sent.
          </p>
        </div>
        <button
          type="button"
          onClick={run}
          disabled={busy}
          className="inline-flex items-center justify-center gap-2 rounded-md bg-ink px-5 py-2.5 text-[0.95rem] font-medium text-paper transition-colors hover:bg-white disabled:opacity-60"
        >
          {busy && <span className="h-3.5 w-3.5 animate-[spin_0.8s_linear_infinite] rounded-full border-2 border-paper/40 border-t-paper" aria-hidden="true" />}
          {busy ? "Asking diana…" : result ? "Ask again" : "Ask vault C to pay"}
        </button>
      </div>
      <div className="border-t border-rule bg-sunk/70 px-6 py-4 font-mono text-[0.8rem] sm:px-8" aria-live="polite">
        {!result && !busy && <span className="text-muted">payout(0x…dEaD, 1, {"{"}primaryKey: C_primary.publicKey{"}"})</span>}
        {busy && <span className="text-muted">eth_call → {vault.slice(0, 10)}…</span>}
        {result?.kind === "refused" && (
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="rounded-full bg-ok-soft px-2 py-0.5 text-ok">refused</span>
            <span className="text-ink">PrimaryUnavailable()</span>
            <span className="text-muted">
              revert {result.data.slice(0, 10)} · block #{int(result.block)}
            </span>
            <span className="basis-full font-sans text-[0.88rem] text-ink-2">Refused, as it should be: the published key is retired.</span>
          </span>
        )}
        {result?.kind === "other" && <span className="text-loss">unexpected answer: {result.detail}</span>}
      </div>
    </div>
  );
}
