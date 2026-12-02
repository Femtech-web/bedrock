import { keccak256, type Address, type Hex, type PublicClient } from "viem";

export interface RecordedTx {
  hash: Hex;
  label?: string;
  gasUsed?: string | number | bigint;
  block?: string | number | bigint | null;
}

export interface ReceiptCheck {
  hash: Hex;
  label?: string;
  ok: boolean;
  detail: string;
}

/** Re-reads each recorded transaction and checks status, gas used and block against the record. */
export async function checkReceipts(client: PublicClient, records: RecordedTx[]): Promise<ReceiptCheck[]> {
  return Promise.all(
    records.map(async (rec) => {
      try {
        const r = await client.getTransactionReceipt({ hash: rec.hash });
        const gasOk = rec.gasUsed === undefined || BigInt(rec.gasUsed) === r.gasUsed;
        const blockOk = rec.block === undefined || rec.block === null || BigInt(rec.block) === r.blockNumber;
        return {
          hash: rec.hash,
          label: rec.label,
          ok: r.status === "success" && gasOk && blockOk,
          detail: `status ${r.status}, gas ${r.gasUsed}${gasOk ? "" : ` (recorded ${rec.gasUsed})`}, block ${r.blockNumber}${blockOk ? "" : ` (recorded ${rec.block})`}`,
        };
      } catch (e) {
        return { hash: rec.hash, label: rec.label, ok: false, detail: `not found: ${(e as Error).message.split("\n")[0]}` };
      }
    }),
  );
}

/** Every object with a 32-byte `hash` field in a JSON value, as published in Bedrock's results files. */
export function recordedTransactions(json: unknown): RecordedTx[] {
  const out = new Map<string, RecordedTx>();
  const walk = (o: unknown) => {
    if (Array.isArray(o)) return o.forEach(walk);
    if (o && typeof o === "object") {
      const r = o as Record<string, unknown>;
      if (typeof r.hash === "string" && /^0x[0-9a-fA-F]{64}$/.test(r.hash) && !out.has(r.hash.toLowerCase())) {
        out.set(r.hash.toLowerCase(), { hash: r.hash as Hex, label: r.label as string, gasUsed: r.gasUsed as string, block: r.block as string });
      }
      Object.values(r).forEach(walk);
    }
  };
  walk(json);
  return [...out.values()];
}

/** keccak256 of the deployed runtime code, to compare with a build of the published source. */
export async function codeHash(client: PublicClient, address: Address): Promise<Hex | null> {
  const code = await client.getCode({ address });
  return code && code !== "0x" ? keccak256(code) : null;
}
