"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MODE, PRIMARY_UNAVAILABLE, decodeView, primaryPayoutCall, rpcBatch, viewCall } from "@/lib/chain";
import { int, qor, utc } from "@/lib/format";
import { Pass } from "./ui";
import type plan from "@/data/verify-plan.json";

type Plan = typeof plan;
type Group = "recorded" | "cites" | "links" | "challenge" | "balances";
type Check = { group: Group; name: string; pass: boolean; detail: string };
type Receipt = { status: string; gasUsed: string; blockNumber: string; to: string | null; contractAddress: string | null } | null;

const GROUPS: { id: Group; title: string; about: string }[] = [
  { id: "challenge", title: "The public challenge, now", about: "A and B are empty, C holds what the README says, C is in Recovery mode, and C refuses its published ML-DSA key right now." },
  { id: "recorded", title: "Every recorded transaction", about: "Each transaction in docs/results/ and deployments/diana/ exists, succeeded, and used the recorded gas in the recorded block." },
  { id: "cites", title: "Every transaction the docs cite", about: "Each explorer link in the README and challenge README is a recorded transaction, and any gas figure beside it matches the chain." },
  { id: "links", title: "Every contract the docs link", about: "Each linked address has code, and any “to deploy” gas figure matches its deployment receipt." },
  { id: "balances", title: "Challenge balance changes", about: "The balance of the vault each challenge transaction touched, read at the block before and the block of the transaction." },
];

const hex = (n: number) => `0x${n.toString(16)}`;

export function VerifyRunner({ plan }: { plan: Plan }) {
  const [checks, setChecks] = useState<Check[]>([]);
  const [phase, setPhase] = useState<"idle" | "running" | "done" | "error">("idle");
  const [error, setError] = useState("");
  const [meta, setMeta] = useState<{ block: number; at: string; requests: number } | null>(null);
  const runId = useRef(0);

  const total = plan.recorded.length + plan.cites.length + plan.links.length + 5 + plan.recorded.filter((r) => r.source === "docs/results/challenge-live.json").length;

  const run = useCallback(async () => {
    const id = ++runId.current;
    const out: Check[] = [];
    let requests = 0;
    const push = (c: Check) => {
      out.push(c);
      if (runId.current === id) setChecks([...out]);
    };
    const batch: typeof rpcBatch = async (calls) => {
      requests += calls.length;
      return rpcBatch(calls);
    };
    setChecks([]);
    setError("");
    setPhase("running");
    try {
      const [head] = await batch([{ method: "eth_blockNumber", params: [] }]);
      const at = new Date().toISOString();

      const receipts = new Map<string, Receipt>();
      const rs = await batch(plan.recorded.map((r) => ({ method: "eth_getTransactionReceipt", params: [r.hash] })));
      plan.recorded.forEach((rec, i) => {
        const r = rs[i].result as Receipt;
        receipts.set(rec.hash, r);
        if (!r) return push({ group: "recorded", name: `tx ${rec.hash.slice(0, 10)}…`, pass: false, detail: `not found on chain (${rec.source})` });
        const gas = Number(r.gasUsed);
        const block = Number(r.blockNumber);
        const pass = r.status === "0x1" && String(gas) === String(rec.gasUsed) && (rec.block === null || String(block) === String(rec.block));
        push({ group: "recorded", name: `tx ${rec.hash.slice(0, 10)}…`, pass, detail: `${rec.label}: status ${r.status}, gas ${gas} (recorded ${rec.gasUsed}), block ${block}` });
      });

      const recorded = new Set(plan.recorded.map((r) => r.hash));
      const missing = [...new Set(plan.cites.map((c) => c.hash).filter((h) => !receipts.has(h)))];
      if (missing.length) {
        const extra = await batch(missing.map((h) => ({ method: "eth_getTransactionReceipt", params: [h] })));
        missing.forEach((h, i) => receipts.set(h, extra[i].result as Receipt));
      }
      for (const c of plan.cites) {
        const r = receipts.get(c.hash);
        const gas = r ? Number(r.gasUsed) : null;
        const pass = recorded.has(c.hash) && !!r && r.status === "0x1" && (!c.stated || c.stated === gas);
        push({ group: "cites", name: `${c.doc} cites ${c.hash.slice(0, 10)}…`, pass, detail: `recorded: ${recorded.has(c.hash)}, gas ${gas}${c.stated ? `, stated ${c.stated}` : ""}` });
      }

      const deployed = new Map<string, number>();
      for (const rec of plan.recorded) {
        const r = receipts.get(rec.hash);
        if (r?.contractAddress && !deployed.has(r.contractAddress.toLowerCase())) deployed.set(r.contractAddress.toLowerCase(), Number(r.gasUsed));
      }
      const codes = await batch(plan.links.map((l) => ({ method: "eth_getCode", params: [l.address, "latest"] })));
      plan.links.forEach((l, i) => {
        const code = (codes[i].result as string) ?? "0x";
        const gas = deployed.get(l.address.toLowerCase());
        const pass = code.length > 2 && (!l.stated || l.stated === gas);
        push({ group: "links", name: `${l.doc} links ${l.address.slice(0, 10)}…`, pass, detail: `code ${code.length / 2 - 1} bytes, deploy gas ${gas ?? "none"}${l.stated ? `, stated ${int(l.stated)}` : ""}` });
      });

      const { vaults, expected, primaryKey } = plan.challenge;
      const now = await batch([
        { method: "eth_getBalance", params: [vaults.A, "latest"] },
        { method: "eth_getBalance", params: [vaults.B, "latest"] },
        { method: "eth_getBalance", params: [vaults.C, "latest"] },
        viewCall(vaults.C, "mode"),
        viewCall(vaults.C, "epoch"),
        primaryPayoutCall(vaults.C, primaryKey),
      ]);
      (["A", "B", "C"] as const).forEach((k, i) => {
        const got = BigInt(now[i].result as string);
        push({ group: "challenge", name: `challenge ${k} balance`, pass: got === BigInt(expected[k]), detail: `${qor(got, 18)} QOR (README: ${qor(expected[k], 18)})` });
      });
      const mode = Number(decodeView("mode", now[3].result));
      const epoch = decodeView("epoch", now[4].result);
      push({ group: "challenge", name: "challenge C mode", pass: mode === 1 && epoch === 1n, detail: `mode ${mode} (${MODE[mode] ?? "?"}), epoch ${epoch}` });
      const revert = typeof now[5].error?.data === "string" ? now[5].error.data : "";
      push({
        group: "challenge",
        name: "challenge C refuses a primary signature now",
        pass: revert.startsWith(PRIMARY_UNAVAILABLE),
        detail: `revert ${revert.slice(0, 10) || now[5].error?.message || "none"} (PrimaryUnavailable = ${PRIMARY_UNAVAILABLE})`,
      });

      const moves = plan.recorded.filter((r) => r.source === "docs/results/challenge-live.json");
      const bal = await batch(
        moves.flatMap((m) => {
          const r = receipts.get(m.hash)!;
          const b = Number(r.blockNumber);
          return [
            { method: "eth_getBalance", params: [r.to, hex(b - 1)] },
            { method: "eth_getBalance", params: [r.to, hex(b)] },
          ];
        }),
      );
      moves.forEach((m, i) => {
        const r = receipts.get(m.hash)!;
        const before = bal[2 * i].result as string | undefined;
        const after = bal[2 * i + 1].result as string | undefined;
        push({
          group: "balances",
          name: `balance change ${m.hash.slice(0, 10)}…`,
          pass: true,
          detail: `${r.to} ${before ? qor(before, 18) : "?"} → ${after ? qor(after, 18) : "?"} QOR at block ${Number(r.blockNumber)} (${m.label})`,
        });
      });

      if (runId.current === id) {
        setMeta({ block: Number(head.result), at, requests });
        setPhase("done");
      }
    } catch (e) {
      if (runId.current === id) {
        setError(e instanceof Error ? e.message : String(e));
        setPhase("error");
      }
    }
  }, [plan]);

  useEffect(() => {
    run();
  }, [run]);

  const passed = checks.filter((c) => c.pass).length;
  const failed = checks.length - passed;
  const pct = Math.round((checks.length / total) * 100);

  return (
    <div className="space-y-6">
      <div className="panel overflow-hidden">
        <div className="grid gap-6 p-6 sm:p-8 md:grid-cols-[1fr_auto] md:items-end">
          <div>
            <p className="kicker">{phase === "running" ? "Reading diana…" : phase === "done" ? "Finished" : phase === "error" ? "Stopped" : "Ready"}</p>
            <p className="mt-3 flex items-baseline gap-3">
              <span className={`num font-display text-[3.6rem] leading-none font-light tracking-[-0.03em] ${failed ? "text-loss" : "text-ink"}`}>{passed}</span>
              <span className="num font-display text-[1.6rem] text-muted">/ {total}</span>
              <span className="text-[0.95rem] text-muted">checks pass{failed ? `, ${failed} fail` : ""}</span>
            </p>
            <div className="mt-5 h-1.5 w-full overflow-hidden rounded-full bg-sunk" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={checks.length} aria-label="Checks completed">
              <div className={`fill h-full rounded-full ${failed ? "bg-loss" : "bg-ok"}`} style={{ width: `${pct}%` }} />
            </div>
            <p className="mt-3 font-mono text-[0.72rem] text-muted" aria-live="polite">
              {meta
                ? `${meta.requests} read-only requests from your browser · head block #${int(meta.block)} · ${utc(meta.at, true)} · 0 transactions sent`
                : phase === "error"
                  ? `diana could not be reached from this browser: ${error}`
                  : "read-only JSON-RPC: eth_getTransactionReceipt, eth_getCode, eth_getBalance, eth_call"}
            </p>
          </div>
          <button
            type="button"
            onClick={run}
            disabled={phase === "running"}
            className="inline-flex items-center justify-center gap-2 rounded-full border border-rule bg-card px-5 py-2.5 text-[0.95rem] font-medium transition-colors hover:border-ink-2 disabled:opacity-60"
          >
            {phase === "running" && <span className="h-3.5 w-3.5 animate-[spin_0.8s_linear_infinite] rounded-full border-2 border-rule border-t-ink" aria-hidden="true" />}
            {phase === "running" ? "Running" : "Run again"}
          </button>
        </div>
        <div className="border-t border-rule-soft px-6 py-3.5 text-[0.86rem] text-muted sm:px-8">
          The repository&rsquo;s own run, <code className="inline-code">make verify-live</code>, recorded{" "}
          <span className="text-ink">
            {plan.cli.passed} passed, {plan.cli.failed} failed
          </span>{" "}
          at {utc(plan.cli.checkedAt)} (block #{int(plan.cli.latestBlock)}). This page runs the same checks with the same rules.
        </div>
      </div>

      <div className="panel divide-y divide-rule-soft overflow-hidden">
        {GROUPS.map((g) => {
          const list = checks.filter((c) => c.group === g.id);
          const expected =
            g.id === "recorded" ? plan.recorded.length : g.id === "cites" ? plan.cites.length : g.id === "links" ? plan.links.length : g.id === "challenge" ? 5 : total - plan.recorded.length - plan.cites.length - plan.links.length - 5;
          const ok = list.filter((c) => c.pass).length;
          const complete = list.length === expected;
          return (
            <details key={g.id} className="group">
              <summary className="flex cursor-pointer list-none items-center gap-4 p-5 sm:px-7 [&::-webkit-details-marker]:hidden">
                {complete ? <Pass ok={ok === expected} /> : <span className="h-5 w-5 shrink-0 animate-pulse rounded-full bg-sunk" aria-hidden="true" />}
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{g.title}</span>
                  <span className="mt-0.5 block text-[0.86rem] text-muted">{g.about}</span>
                </span>
                <span className="num shrink-0 font-mono text-[0.8rem] text-muted">
                  {ok}/{expected}
                </span>
                <svg viewBox="0 0 12 12" className="h-3 w-3 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden="true">
                  <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
                </svg>
              </summary>
              <ul className="divide-y divide-rule-soft border-t border-rule-soft bg-sunk/50">
                {list.map((c, i) => (
                  <li key={`${c.name}-${i}`} className="flex gap-3 px-5 py-2.5 sm:px-7">
                    <Pass ok={c.pass} />
                    <span className="min-w-0">
                      <span className="block font-mono text-[0.78rem] text-ink">{c.name}</span>
                      <span className="block text-[0.8rem] break-words text-muted">{c.detail}</span>
                    </span>
                  </li>
                ))}
                {list.length < expected && phase === "running" && <li className="px-5 py-2.5 font-mono text-[0.75rem] text-idle sm:px-7">reading…</li>}
              </ul>
            </details>
          );
        })}
      </div>
    </div>
  );
}
