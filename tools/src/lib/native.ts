import { StargateClient } from "@cosmjs/stargate";
import { evmWindowCost, evmWindowStatus } from "@qorechain/evm";
import {
  EthNativeSigner,
  buildRegisterPqcKeyMsg,
  fetchPqcStatus,
  isRegisteredPqcKey,
  openEvmWindowMsg,
  signProofOfPossession,
  type UnifiedAccount,
} from "@qorechain/sdk";
import { DIANA } from "./network.js";

type Messages = Parameters<EthNativeSigner["sign"]>[0]["messages"];

/** Hybrid transactions are large; the workshop's fee and gas are kept. */
const FEE = { amount: [{ denom: "uqor", amount: "100000" }], gas: "800000" };

async function sequence(address: string): Promise<{ accountNumber: bigint; sequence: bigint }> {
  const res = await fetch(`${DIANA.rest}/cosmos/auth/v1beta1/accounts/${address}`);
  if (res.status === 404) throw new Error(`${address} has no on-chain account yet: fund it first`);
  if (!res.ok) throw new Error(`account query failed: HTTP ${res.status}`);
  const body = (await res.json()) as { account?: Record<string, unknown> };
  const acc = (body.account?.base_account ?? body.account ?? {}) as Record<string, string>;
  return { accountNumber: BigInt(acc.account_number ?? "0"), sequence: BigInt(acc.sequence ?? "0") };
}

export async function broadcast(acc: UnifiedAccount, mode: "hybrid" | "classical", messages: Messages): Promise<string> {
  const { accountNumber, sequence: seq } = await sequence(acc.cosmos);
  const signer = new EthNativeSigner(acc, { signMode: mode, rest: DIANA.rest });
  const transport = await StargateClient.connect(DIANA.rpc);
  try {
    const res = await signer.signAndBroadcast(transport, {
      chainId: DIANA.chainId,
      accountNumber,
      sequence: seq,
      fee: FEE,
      messages,
    });
    return res.transactionHash;
  } finally {
    transport.disconnect();
  }
}

/** Registers the account's ML-DSA-87 key with a proof of possession (once). */
export async function registerPqcKey(acc: UnifiedAccount): Promise<string | undefined> {
  const status = await fetchPqcStatus({ rest: DIANA.rest, address: acc.cosmos });
  if (status.registered) {
    if (isRegisteredPqcKey(status, acc.pqc.publicKey) === false) throw new Error("a different PQC key is registered");
    return undefined;
  }
  const proofOfPossession = signProofOfPossession({ chainId: DIANA.chainId, account: acc.cosmos, keypair: acc.pqc });
  return broadcast(acc, "classical", [buildRegisterPqcKeyMsg(acc.cosmos, { pqcKeypair: acc.pqc, proofOfPossession })]);
}

export interface WindowRequest {
  blocks: bigint;
  maxTxs: bigint;
  /** Value the window's transactions may move, in QOR, on top of fees. */
  valueQor: number;
  gasPerTx: bigint;
  /** Restrict recipients; omit only for contract creation. */
  allowedTargets?: string[];
}

export async function openWindow(acc: UnifiedAccount, req: WindowRequest): Promise<{ hash: string; maxValue: bigint }> {
  const fees = evmWindowCost({ gas: req.gasPerTx, maxFeePerGas: 250_000_000_000n }) * req.maxTxs;
  const maxValue = fees + BigInt(Math.ceil(req.valueQor * 1e6));
  const msg = openEvmWindowMsg({
    sender: acc.cosmos,
    blocks: req.blocks,
    maxTxs: req.maxTxs,
    maxValue,
    ...(req.allowedTargets?.length ? { allowedTargets: req.allowedTargets } : {}),
  });
  return { hash: await broadcast(acc, "hybrid", [msg]), maxValue };
}

export async function windowStatus(acc: UnifiedAccount) {
  return evmWindowStatus({ rest: DIANA.rest, address: acc.cosmos });
}

/** Native-lane QOR transfer, signed hybrid; no EVM window needed. */
export async function sendQor(from: UnifiedAccount, to: string, qor: number): Promise<string> {
  const amount = BigInt(Math.round(qor * 1e6)).toString();
  return broadcast(from, "hybrid", [
    {
      typeUrl: "/cosmos.bank.v1beta1.MsgSend",
      value: { fromAddress: from.cosmos, toAddress: to, amount: [{ denom: "uqor", amount }] },
    },
  ]);
}
