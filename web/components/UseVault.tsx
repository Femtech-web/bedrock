"use client";

import { useCallback, useEffect, useState } from "react";
import { decodeFunctionResult, encodeFunctionData, parseEther } from "viem";
import { MODE, VAULT_ABI, decodeView, rpcBatch, viewCall } from "@/lib/chain";
import { int, qor } from "@/lib/format";
import { DIANA_CHAIN_ID, discoverQorex, walletError, type Eip1193 } from "@/lib/qorex";
import { txUrl } from "@/lib/site";

type Withdrawal = { id: number; owner: string; amount: bigint; claimableAt: number; claimed: boolean };
type Chain = { mode: number; epoch: bigint; deposits: bigint; count: number; now: number; recent: Withdrawal[] };
type Mine = { wallet: bigint; inVault: bigint; withdrawals: Withdrawal[] };
type Tx = { label: string; hash?: string; status: "signing" | "pending" | "confirmed" | "failed"; detail?: string; accountRefused?: boolean };

const SCAN = 40;
const call = (to: string, data: `0x${string}`) => ({ method: "eth_call", params: [{ to, data }, "latest"] });
const enc = (functionName: "balanceOf" | "withdrawalCount" | "withdrawals", args: unknown[] = []) =>
  encodeFunctionData({ abi: VAULT_ABI, functionName, args: args as never });

function decodeWithdrawal(id: number, data: unknown): Withdrawal {
  const [owner, amount, claimableAt, claimed] = decodeFunctionResult({ abi: VAULT_ABI, functionName: "withdrawals", data: data as `0x${string}` }) as readonly [
    string,
    bigint,
    bigint,
    boolean,
  ];
  return { id, owner: owner.toLowerCase(), amount, claimableAt: Number(claimableAt), claimed };
}

export function UseVault({ vault, delay }: { vault: string; delay: number }) {
  const [wallet, setWallet] = useState<Eip1193 | null | undefined>(undefined);
  const [account, setAccount] = useState<string | null>(null);
  const [chainId, setChainId] = useState<string | null>(null);
  const [chain, setChain] = useState<Chain | null>(null);
  const [mine, setMine] = useState<Mine | null>(null);
  const [amount, setAmount] = useState("0.01");
  const [txs, setTxs] = useState<Tx[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    discoverQorex().then(setWallet);
  }, []);

  // eth_accounts never prompts: it returns the account only if this site is already connected in QoreX.
  useEffect(() => {
    if (!wallet) return;
    (async () => {
      const [a] = (await wallet.request({ method: "eth_accounts" })) as string[];
      if (!a) return;
      setChainId(String(await wallet.request({ method: "eth_chainId" })));
      setAccount((cur) => cur ?? a.toLowerCase());
    })().catch(() => {});
  }, [wallet]);

  const read = useCallback(async () => {
    const head = await rpcBatch([
      viewCall(vault, "mode"),
      viewCall(vault, "epoch"),
      viewCall(vault, "totalDeposits"),
      call(vault, enc("withdrawalCount")),
      { method: "eth_getBlockByNumber", params: ["latest", false] },
      ...(account ? [{ method: "eth_getBalance", params: [account, "latest"] }, call(vault, enc("balanceOf", [account]))] : []),
    ]);
    if (head.some((r) => r.error)) throw new Error("diana read failed");
    const count = Number(BigInt(head[3].result as string));
    const ids = Array.from({ length: Math.min(count, SCAN) }, (_, i) => count - 1 - i);
    const ws = ids.length ? await rpcBatch(ids.map((id) => call(vault, enc("withdrawals", [BigInt(id)])))) : [];
    const list = ws.map((r, i) => decodeWithdrawal(ids[i], r.result));
    setChain({
      mode: Number(decodeView("mode", head[0].result)),
      epoch: decodeView("epoch", head[1].result),
      deposits: decodeView("totalDeposits", head[2].result),
      count,
      now: Number((head[4].result as { timestamp: string }).timestamp),
      recent: list.slice(0, 6),
    });
    if (account) {
      setMine({
        wallet: BigInt(head[5].result as string),
        inVault: decodeFunctionResult({ abi: VAULT_ABI, functionName: "balanceOf", data: head[6].result as `0x${string}` }) as bigint,
        withdrawals: list.filter((w) => w.owner === account.toLowerCase()),
      });
    }
  }, [vault, account]);

  useEffect(() => {
    read().catch(() => setError("diana could not be reached from this browser."));
    const id = setInterval(() => read().catch(() => {}), 8000);
    return () => clearInterval(id);
  }, [read]);

  useEffect(() => {
    if (!wallet?.on) return;
    const onAccounts = (a: unknown) => setAccount(((a as string[])[0] ?? null)?.toLowerCase() ?? null);
    const onChain = (c: unknown) => setChainId(String(c));
    wallet.on("accountsChanged", onAccounts);
    wallet.on("chainChanged", onChain);
    return () => {
      wallet.removeListener?.("accountsChanged", onAccounts);
      wallet.removeListener?.("chainChanged", onChain);
    };
  }, [wallet]);

  async function connect() {
    if (!wallet) return;
    setError("");
    try {
      const [a] = (await wallet.request({ method: "eth_requestAccounts" })) as string[];
      setAccount(a?.toLowerCase() ?? null);
      setChainId(String(await wallet.request({ method: "eth_chainId" })));
    } catch (e) {
      setError(walletError(e));
    }
  }

  async function send(label: string, data: `0x${string}`, value = 0n) {
    if (!wallet || !account) return;
    setError("");
    const idx = txs.length;
    const update = (t: Partial<Tx>) => setTxs((all) => all.map((x, i) => (i === idx ? { ...x, ...t } : x)));
    setTxs((all) => [...all, { label, status: "signing" }]);
    try {
      const hash = (await wallet.request({
        method: "eth_sendTransaction",
        params: [{ from: account, to: vault, data, value: `0x${value.toString(16)}` }],
      })) as string;
      update({ hash, status: "pending" });
      for (let i = 0; i < 60; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        const [r] = await rpcBatch([{ method: "eth_getTransactionReceipt", params: [hash] }]);
        const receipt = r.result as { status: string; blockNumber: string; gasUsed: string } | null;
        if (receipt) {
          update({
            status: receipt.status === "0x1" ? "confirmed" : "failed",
            detail: `block ${int(Number(receipt.blockNumber))} · ${int(Number(receipt.gasUsed))} gas`,
          });
          read().catch(() => {});
          return;
        }
      }
      update({ detail: "still pending after two minutes; check the explorer" });
    } catch (e) {
      update({ status: "failed", detail: walletError(e, true), accountRefused: (e as { code?: number })?.code === 4100 });
    }
  }

  let wei = 0n;
  try {
    wei = amount.trim() ? parseEther(amount.trim() as `${number}`) : 0n;
  } catch {
    wei = -1n;
  }
  const wrongChain = !!chainId && chainId.toLowerCase() !== DIANA_CHAIN_ID;
  const ready = !!account && !wrongChain;

  return (
    <div className="grid gap-6 lg:grid-cols-[1.25fr_1fr]">
      <div className="panel overflow-hidden">
        <div className="border-b border-rule p-6 sm:p-7">
          <p className="kicker">Your wallet</p>
          {wallet === undefined && <p className="mt-3 font-mono text-[0.8rem] text-idle">looking for QoreX…</p>}
          {wallet === null && (
            <div className="mt-3 text-[0.95rem] leading-relaxed text-ink-2">
              <p>QoreX was not found in this browser.</p>
              <p className="mt-2 text-[0.9rem] text-muted">
                Install the QoreX extension, or open this page in the QoreX app&rsquo;s browser, then reload. The vault&rsquo;s state below is read without a
                wallet.
              </p>
            </div>
          )}
          {wallet && !account && (
            <div className="mt-4 flex flex-wrap items-center gap-4">
              <button type="button" onClick={connect} className="rounded-md bg-ink px-5 py-2.5 text-[0.95rem] font-medium text-paper hover:bg-ink-2">
                Connect QoreX
              </button>
              <span className="text-[0.88rem] text-muted">
                QoreX must be on testnet (diana) first.{" "}
                <a href="#qorex-testnet" className="link text-ink-2">
                  How to switch
                </a>
              </span>
            </div>
          )}
          {account && (
            <div className="mt-3 space-y-1 text-[0.92rem]">
              <p className="font-mono text-[0.82rem] break-all text-ink">{account}</p>
              {wrongChain ? (
                <p className="text-loss">
                  QoreX is on another network ({chainId}). Switch it to testnet (diana, chain 9800) in QoreX itself.{" "}
                  <a href="#qorex-testnet" className="link text-ink-2">
                    How to switch
                  </a>
                </p>
              ) : (
                mine && (
                  <>
                    <p className="text-muted">
                      <span className="num text-ink">{qor(mine.wallet)} QOR</span> in your wallet ·{" "}
                      <span className="num text-ink">{qor(mine.inVault)} QOR</span> deposited in the vault
                    </p>
                    {mine.wallet === 0n && (
                      <p className="text-[0.85rem] text-muted">
                        This address holds no test QOR on diana, so it cannot pay for a transaction.{" "}
                        <a href="#qorex-account" className="link text-ink-2">
                          Which account to use
                        </a>
                      </p>
                    )}
                  </>
                )
              )}
            </div>
          )}
        </div>

        <div className="grid gap-px bg-rule sm:grid-cols-2">
          <div className="bg-card p-6 sm:p-7">
            <p className="font-mono text-[0.75rem] text-idle">01 · deposit</p>
            <label htmlFor="amount" className="mt-2 block text-[0.92rem] text-ink-2">
              Amount of test QOR
            </label>
            <div className="mt-2 flex items-center rounded-lg border border-rule bg-paper focus-within:border-ink-2">
              <input
                id="amount"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="num w-full bg-transparent px-3 py-2 font-mono text-[0.95rem] outline-none"
                aria-invalid={wei < 0n}
              />
              <span className="pr-3 font-mono text-[0.78rem] text-muted">QOR</span>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={!ready || wei <= 0n}
                onClick={() => send(`deposit ${amount} QOR`, encodeFunctionData({ abi: VAULT_ABI, functionName: "deposit" }), wei)}
                className="rounded-md bg-ink px-4 py-2 text-[0.9rem] font-medium text-paper hover:bg-white disabled:opacity-40"
              >
                Deposit
              </button>
              <button
                type="button"
                disabled={!ready || wei <= 0n || !mine || wei > mine.inVault}
                onClick={() =>
                  send(`request withdrawal of ${amount} QOR`, encodeFunctionData({ abi: VAULT_ABI, functionName: "requestWithdrawal", args: [wei] }))
                }
                className="rounded-full border border-rule bg-card px-4 py-2 text-[0.9rem] font-medium hover:border-ink-2 disabled:opacity-40"
              >
                Request withdrawal
              </button>
            </div>
            <p className="mt-3 text-[0.82rem] leading-relaxed text-muted">
              A withdrawal can be claimed {Math.round(delay / 60)} minutes after it is requested. Anyone may claim it; the funds always go to you.
            </p>
          </div>

          <div className="bg-card p-6 sm:p-7">
            <p className="font-mono text-[0.75rem] text-idle">02 · your withdrawals</p>
            {!account ? (
              <p className="mt-2 text-[0.9rem] text-muted">Connect to see yours.</p>
            ) : !mine || mine.withdrawals.length === 0 ? (
              <p className="mt-2 text-[0.9rem] text-muted">None among the latest {SCAN} requests.</p>
            ) : (
              <ul className="mt-2 divide-y divide-rule-soft">
                {mine.withdrawals.map((w) => {
                  const left = chain ? w.claimableAt - chain.now : 0;
                  return (
                    <li key={w.id} className="flex items-center justify-between gap-3 py-2.5">
                      <span className="text-[0.9rem]">
                        <span className="num text-ink">{qor(w.amount)} QOR</span>
                        <span className="ml-2 font-mono text-[0.72rem] text-muted">#{w.id}</span>
                      </span>
                      {w.claimed ? (
                        <span className="rounded-full bg-ok-soft px-2 py-0.5 font-mono text-[0.68rem] text-ok">paid</span>
                      ) : left > 0 ? (
                        <span className="font-mono text-[0.75rem] text-muted">claimable in ~{left}s</span>
                      ) : (
                        <button
                          type="button"
                          disabled={!ready}
                          onClick={() => send(`claim withdrawal #${w.id}`, encodeFunctionData({ abi: VAULT_ABI, functionName: "claimWithdrawal", args: [BigInt(w.id)] }))}
                          className="rounded-md bg-ink px-3 py-1 text-[0.82rem] font-medium text-paper hover:bg-white disabled:opacity-40"
                        >
                          Claim
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        {(txs.length > 0 || error) && (
          <div className="border-t border-rule bg-sunk/70 px-6 py-4 sm:px-7" aria-live="polite">
            {error && <p className="text-[0.88rem] text-loss">{error}</p>}
            <ul className="space-y-2">
              {txs.map((t, i) => (
                <li key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[0.78rem]">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[0.68rem] uppercase ${
                      t.status === "confirmed" ? "bg-ok-soft text-ok" : t.status === "failed" ? "bg-loss-soft text-loss" : "bg-card text-muted"
                    }`}
                  >
                    {t.status === "signing" ? "approve in QoreX" : t.status}
                  </span>
                  <span className="text-ink">{t.label}</span>
                  {t.hash && (
                    <a href={txUrl(t.hash)} target="_blank" rel="noreferrer" className="link text-muted">
                      {t.hash.slice(0, 10)}…
                    </a>
                  )}
                  {t.detail && <span className="font-sans text-[0.82rem] text-muted">{t.detail}</span>}
                  {t.accountRefused && (
                    <a href="#qorex-account" className="link font-sans text-[0.82rem] text-ink-2">
                      How to switch
                    </a>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <aside className="panel self-start p-6 sm:p-7">
        <p className="kicker">The vault, live</p>
        {!chain ? (
          <p className="mt-4 font-mono text-[0.8rem] text-idle">{error || "reading diana…"}</p>
        ) : (
          <>
            <dl className="mt-4 grid grid-cols-3 gap-4">
              <div>
                <dt className="text-[0.78rem] text-muted">mode</dt>
                <dd className="font-display text-[1.3rem] text-lms">{MODE[chain.mode] ?? chain.mode}</dd>
              </div>
              <div>
                <dt className="text-[0.78rem] text-muted">epoch</dt>
                <dd className="num font-display text-[1.3rem]">{String(chain.epoch)}</dd>
              </div>
              <div>
                <dt className="text-[0.78rem] text-muted">deposits</dt>
                <dd className="num font-display text-[1.3rem] whitespace-nowrap">
                  {qor(chain.deposits)} <span className="font-sans text-[0.75rem] text-muted">QOR</span>
                </dd>
              </div>
            </dl>
            <p className="mt-6 text-[0.82rem] text-muted">Latest withdrawal requests ({int(chain.count)} in all)</p>
            <ul className="mt-2 divide-y divide-rule-soft">
              {chain.recent.map((w) => (
                <li key={w.id} className="flex items-center justify-between gap-3 py-2 font-mono text-[0.75rem]">
                  <span className="text-muted">#{w.id}</span>
                  <span className="text-ink-2">{w.owner.slice(0, 8)}…{w.owner.slice(-4)}</span>
                  <span className="num text-ink">{qor(w.amount)}</span>
                  <span className={w.claimed ? "text-ok" : "text-idle"}>{w.claimed ? "paid" : chain.now >= w.claimableAt ? "claimable" : "waiting"}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </aside>
    </div>
  );
}
