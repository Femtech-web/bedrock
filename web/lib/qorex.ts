/** The QoreX wallet's EVM provider, found the way QoreChain's docs describe: EIP-6963, rdns network.qore.qorex. */
export type Eip1193 = {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
  on?(event: string, handler: (...args: unknown[]) => void): void;
  removeListener?(event: string, handler: (...args: unknown[]) => void): void;
};

type Announce = CustomEvent<{ info: { rdns: string; name: string }; provider: Eip1193 }>;

export const QOREX_RDNS = "network.qore.qorex";
export const DIANA_CHAIN_ID = "0x2648";

export function discoverQorex(timeoutMs = 800): Promise<Eip1193 | null> {
  return new Promise((resolve) => {
    let done = false;
    const onAnnounce = (e: Event) => {
      const d = (e as Announce).detail;
      if (d?.info?.rdns === QOREX_RDNS && !done) {
        done = true;
        window.removeEventListener("eip6963:announceProvider", onAnnounce);
        resolve(d.provider);
      }
    };
    window.addEventListener("eip6963:announceProvider", onAnnounce);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    setTimeout(() => {
      if (done) return;
      window.removeEventListener("eip6963:announceProvider", onAnnounce);
      const injected = (window as unknown as { qorex?: { evm?: Eip1193 } }).qorex?.evm;
      resolve(injected ?? null);
    }, timeoutMs);
  });
}

/** Plain-language reasons for the errors QoreX documents. */
export function walletError(e: unknown, sending = false): string {
  const err = e as { code?: number; message?: string };
  if (err?.code === 4001) return "You declined it in QoreX. Nothing was sent.";
  if (err?.code === 4100 && sending)
    return "QoreX refused it: only its Ethereum (coin 60) account can send on QoreChain's EVM lane. Switch QoreX to that account. Nothing was signed.";
  if (err?.code === 4100)
    return "QoreX refused the request. Switch QoreX to testnet (diana), and to its Ethereum (coin 60) account.";
  if (err?.code === 4200) return "This QoreX version does not support that request.";
  if (err?.code === -32002 || /already (pending|waiting)/i.test(err?.message ?? ""))
    return "QoreX already has a request from this site open. Open QoreX, answer it, then try again.";
  return err?.message ?? String(e);
}
