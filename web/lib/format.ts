import { formatEther } from "viem";

export const short = (hex: string, head = 6, tail = 4) => `${hex.slice(0, head + 2)}…${hex.slice(-tail)}`;
export const int = (n: number | bigint | string) => Number(n).toLocaleString("en-US");

/** QOR with trailing zeros trimmed, never in exponent form. */
export function qor(wei: bigint | string, digits = 4): string {
  const [whole, frac = ""] = formatEther(BigInt(wei)).split(".");
  const f = frac.slice(0, digits).replace(/0+$/, "");
  return f ? `${whole}.${f}` : whole;
}

export function utc(iso: string, withSeconds = false): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}${withSeconds ? `:${p(d.getUTCSeconds())}` : ""} UTC`;
}
