import { decodeFunctionResult, encodeFunctionData, toFunctionSelector, type Abi } from "viem";
import { RPC } from "./site";

type Call = { method: string; params: unknown[] };
type Reply = { result?: unknown; error?: { code: number; message: string; data?: string } };

/** JSON-RPC reads against diana, batched. Nothing here signs or sends a transaction. */
export async function rpcBatch(calls: Call[], size = 25): Promise<Reply[]> {
  const out: Reply[] = [];
  for (let i = 0; i < calls.length; i += size) {
    const chunk = calls.slice(i, i + size);
    const res = await fetch(RPC, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(chunk.map((c, j) => ({ jsonrpc: "2.0", id: i + j, ...c }))),
    });
    if (!res.ok) throw new Error(`RPC ${res.status}`);
    const body = (await res.json()) as (Reply & { id: number })[];
    const byId = new Map(body.map((r) => [r.id, r]));
    chunk.forEach((_, j) => out.push(byId.get(i + j) ?? { error: { code: -1, message: "no reply" } }));
  }
  return out;
}

export async function rpc<T = string>(method: string, params: unknown[] = []): Promise<T> {
  const [r] = await rpcBatch([{ method, params }]);
  if (r.error) throw Object.assign(new Error(r.error.message), { data: r.error.data });
  return r.result as T;
}

export const VAULT_ABI = [
  { type: "function", name: "mode", inputs: [], outputs: [{ type: "uint8" }], stateMutability: "view" },
  { type: "function", name: "epoch", inputs: [], outputs: [{ type: "uint64" }], stateMutability: "view" },
  { type: "function", name: "treasury", inputs: [], outputs: [{ type: "uint256" }], stateMutability: "view" },
  { type: "function", name: "totalDeposits", inputs: [], outputs: [{ type: "uint256" }], stateMutability: "view" },
  { type: "function", name: "available", inputs: [{ type: "uint8" }], outputs: [{ type: "uint256" }], stateMutability: "view" },
  { type: "function", name: "balanceOf", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }], stateMutability: "view" },
  { type: "function", name: "withdrawalCount", inputs: [], outputs: [{ type: "uint256" }], stateMutability: "view" },
  {
    type: "function",
    name: "withdrawals",
    inputs: [{ type: "uint256" }],
    outputs: [
      { name: "owner", type: "address" },
      { name: "amount", type: "uint128" },
      { name: "claimableAt", type: "uint64" },
      { name: "claimed", type: "bool" },
    ],
    stateMutability: "view",
  },
  { type: "function", name: "deposit", inputs: [], outputs: [], stateMutability: "payable" },
  { type: "function", name: "requestWithdrawal", inputs: [{ name: "amount", type: "uint256" }], outputs: [{ name: "id", type: "uint256" }], stateMutability: "nonpayable" },
  { type: "function", name: "claimWithdrawal", inputs: [{ name: "id", type: "uint256" }], outputs: [], stateMutability: "nonpayable" },
  {
    type: "function",
    name: "payout",
    inputs: [
      { name: "to", type: "address" },
      { name: "amount", type: "uint256" },
      {
        name: "auth",
        type: "tuple",
        components: [
          { name: "deadline", type: "uint64" },
          { name: "primaryKey", type: "bytes" },
          { name: "primarySignature", type: "bytes" },
          { name: "recoveryKey", type: "bytes" },
          { name: "recoverySignature", type: "bytes" },
        ],
      },
    ],
    outputs: [],
    stateMutability: "nonpayable",
  },
] as const satisfies Abi;

export const PRIMARY_UNAVAILABLE = toFunctionSelector("PrimaryUnavailable()");

type ViewName = "mode" | "epoch" | "treasury" | "totalDeposits" | "available";

export const viewCall = (to: string, name: ViewName, args: readonly [number] | readonly [] = []): Call => ({
  method: "eth_call",
  params: [{ to, data: encodeFunctionData({ abi: VAULT_ABI, functionName: name, args: args as never }) }, "latest"],
});

export const decodeView = (name: ViewName, data: unknown) =>
  BigInt(decodeFunctionResult({ abi: VAULT_ABI, functionName: name, data: data as `0x${string}` }) as bigint | number);

/** The calldata the CLI uses: a payout of 1 wei authorized by the published primary key, no signature needed. */
export const primaryPayoutCall = (vault: string, primaryKey: string): Call => ({
  method: "eth_call",
  params: [
    {
      to: vault,
      data: encodeFunctionData({
        abi: VAULT_ABI,
        functionName: "payout",
        args: [
          "0x000000000000000000000000000000000000dEaD",
          1n,
          { deadline: 18446744073709551615n, primaryKey: primaryKey as `0x${string}`, primarySignature: "0x01", recoveryKey: "0x", recoverySignature: "0x" },
        ],
      }),
    },
    "latest",
  ],
});

export const MODE = ["Normal", "Recovery"] as const;
