import { getAddress, type Abi, type Account, type Address, type Hex, type PublicClient, type WalletClient } from "viem";
import { bedrockAbi } from "./abi.js";
import { DIANA_LOG_RANGE } from "./chains.js";
import { actionHash, authorizationDigest } from "./digest.js";
import { explain, type BedrockError } from "./errors.js";
import { checkInstruction, encodeOperation, type Instruction } from "./instruction.js";
import { MODES, signerSet, type Authorization, type Manifest, type Operation, type SignerName } from "./types.js";

export interface Signatures {
  primaryKey?: Hex;
  primarySignature?: Hex;
  recoveryKey?: Hex;
  recoverySignature?: Hex;
}

export interface BedrockEvent {
  name: string;
  args: Record<string, unknown>;
  blockNumber: bigint;
  transactionHash: Hex;
  logIndex: number;
}

/** Builds the Authorization a contract expects from an instruction and the signatures produced for it. */
export function authorization(ins: Instruction, sigs: Signatures): Authorization {
  const set = signerSet(ins.signers);
  const need = (v: Hex | undefined, what: string) => {
    if (!v || v === "0x") throw new Error(`${ins.signers} authorization needs ${what}`);
    return v;
  };
  return {
    deadline: BigInt(ins.deadline),
    primaryKey: set & 1 ? need(sigs.primaryKey, "the primary key") : "0x",
    primarySignature: set & 1 ? need(sigs.primarySignature, "a primary signature") : "0x",
    recoveryKey: set & 2 ? need(sigs.recoveryKey, "the recovery key") : "0x",
    recoverySignature: set & 2 ? need(sigs.recoverySignature, "a recovery signature") : "0x",
  };
}

/** The contract call an operation becomes once authorized. */
export function call(op: Operation, auth: Authorization): { functionName: string; args: readonly unknown[] } {
  switch (op.type) {
    case "declareIncident":
      return {
        functionName: "declareIncident",
        args: [op.successorVerifier ?? "0x0000000000000000000000000000000000000000", op.successorKeyHash ?? `0x${"0".repeat(64)}`, op.reason, auth],
      };
    case "rotateRecoveryKey":
      return { functionName: "rotateRecoveryKey", args: [op.newKey, auth] };
    case "tightenPolicy":
    case "setPolicy":
      return { functionName: op.type, args: [op.policy, auth] };
    case "checkpoint":
      return { functionName: "checkpoint", args: [auth] };
    case "payout":
      return { functionName: "payout", args: [op.to, op.amount, auth] };
    case "scheduleObligation":
      return { functionName: "scheduleObligation", args: [op.beneficiary, op.amount, op.unlockAt, auth] };
    case "delegate":
      return { functionName: "delegate", args: [op.operator, op.allowance, op.expiry, auth] };
  }
}

export type SubmitResult =
  | { ok: true; hash: Hex; blockNumber: bigint; gasUsed: bigint }
  | { ok: false; stage: "stale" | "simulation" | "reverted"; error?: BedrockError; message: string; hash?: Hex };

/**
 * A Bedrock contract on one chain. Reads go through `client`; nothing here
 * holds or uses a private key. Signing happens elsewhere: the ML-DSA-87 key in
 * the owner's wallet or signer, the LMS key in the offline `bedrock-lms` keystore.
 */
export interface Bedrock {
  address: Address;
  client: PublicClient;
  abi: Abi;
  read<T>(functionName: string, args?: readonly unknown[]): Promise<T>;
  manifest(): Promise<Manifest>;
  prepare(op: Operation, opts: { signers: SignerName; ttlSeconds?: number; deadline?: bigint }): Promise<Instruction>;
  staleness(ins: Instruction): Promise<string | null>;
  simulate(ins: Instruction, sigs: Signatures, account: Account | Address): Promise<BedrockError | null>;
  submit(ins: Instruction, sigs: Signatures, wallet: WalletClient): Promise<SubmitResult>;
  history(opts: { fromBlock: bigint; toBlock?: bigint; range?: bigint }): Promise<BedrockEvent[]>;
  watch(
    on: { event?: (e: BedrockEvent) => void; transition?: (from: Manifest, to: Manifest) => void; error?: (e: unknown) => void },
    opts?: { pollMs?: number; fromBlock?: bigint },
  ): () => void;
}

export function createBedrock({ client, address, abi = bedrockAbi as Abi }: { client: PublicClient; address: Address; abi?: Abi }): Bedrock {
  const contract = getAddress(address);
  const read = <T>(functionName: string, args: readonly unknown[] = []) =>
    client.readContract({ address: contract, abi, functionName, args }) as Promise<T>;

  async function manifest(): Promise<Manifest> {
    const m = await read<Record<string, unknown>>("manifest");
    return { ...(m as unknown as Manifest), mode: MODES[Number(m.mode)], recoveryNextLeaf: Number(m.recoveryNextLeaf) };
  }

  /**
   * Prepares an instruction for `signers` to sign, from the live epoch and
   * nonces. The digest is computed locally and checked against the
   * contract's own authorizationDigest before it is returned.
   */
  async function prepare(op: Operation, opts: { signers: SignerName; ttlSeconds?: number; deadline?: bigint }): Promise<Instruction> {
    const [m, chainId, block] = await Promise.all([manifest(), client.getChainId(), client.getBlock()]);
    const set = signerSet(opts.signers);
    if (m.mode === "Recovery" && set & 1) throw new Error("the contract is in Recovery mode: the primary root cannot sign");
    const deadline = opts.deadline ?? block.timestamp + BigInt(opts.ttlSeconds ?? 1800);
    const action = actionHash(op, m.epoch);
    const digest = authorizationDigest({
      chainId,
      contract,
      signers: set,
      action,
      epoch: m.epoch,
      primaryNonce: m.primaryNonce,
      recoveryNonce: m.recoveryNonce,
      deadline,
    });
    const onChain = await read<Hex>("authorizationDigest", [set, action, deadline]);
    if (onChain !== digest) throw new Error(`digest mismatch with the contract (${onChain}); is this a Bedrock contract on chain ${chainId}?`);
    const ins: Instruction = {
      format: "bedrock-instruction/1",
      chainId,
      contract,
      operation: encodeOperation(op),
      signers: opts.signers,
      action,
      epoch: m.epoch.toString(),
      primaryNonce: (set & 1 ? m.primaryNonce : 0n).toString(),
      recoveryNonce: (set & 2 ? m.recoveryNonce : 0n).toString(),
      deadline: deadline.toString(),
      digest,
      recoveryNextLeaf: m.recoveryNextLeaf,
      mode: m.mode,
    };
    checkInstruction(ins);
    return ins;
  }

  /** Why an instruction can no longer be used, or null if it is still current. */
  async function staleness(ins: Instruction): Promise<string | null> {
    const [m, chainId, block] = await Promise.all([manifest(), client.getChainId(), client.getBlock()]);
    if (chainId !== ins.chainId || getAddress(ins.contract) !== contract) return "instruction is for another contract or chain";
    if (m.epoch.toString() !== ins.epoch) return `epoch moved from ${ins.epoch} to ${m.epoch}`;
    const set = signerSet(ins.signers);
    if (set & 1 && m.primaryNonce.toString() !== ins.primaryNonce) return "the primary nonce moved; prepare again";
    if (set & 2 && m.recoveryNonce.toString() !== ins.recoveryNonce) return "the recovery nonce moved; prepare again";
    if (block.timestamp > BigInt(ins.deadline)) return "the deadline has passed";
    return null;
  }

  /** Simulates the authorized call from `account` (eth_call): nothing is sent. */
  async function simulate(ins: Instruction, sigs: Signatures, account: Account | Address): Promise<BedrockError | null> {
    const { operation } = checkInstruction(ins);
    const c = call(operation, authorization(ins, sigs));
    try {
      await client.simulateContract({ address: contract, abi, functionName: c.functionName, args: c.args, account });
      return null;
    } catch (e) {
      return explain(e) ?? { name: "Error", args: [], explanation: (e as Error).message.split("\n")[0] };
    }
  }

  /**
   * Submits an authorized instruction from any account: the authority is the
   * signatures, not the sender, so an unrelated relayer can deliver it. Checks
   * the instruction offline, checks it is still current, simulates, then sends.
   * On QoreChain the sender needs an open EVM window (QoreX opens one when the
   * transaction is approved).
   */
  async function submit(ins: Instruction, sigs: Signatures, wallet: WalletClient): Promise<SubmitResult> {
    const { operation } = checkInstruction(ins);
    const stale = await staleness(ins);
    if (stale) return { ok: false, stage: "stale", message: stale };
    const account = wallet.account;
    if (!account) throw new Error("wallet client has no account");
    const error = await simulate(ins, sigs, account);
    if (error) return { ok: false, stage: "simulation", error, message: `${error.name}: ${error.explanation}` };
    const c = call(operation, authorization(ins, sigs));
    const hash = await wallet.writeContract({ address: contract, abi, functionName: c.functionName, args: c.args, account, chain: wallet.chain ?? null });
    const r = await client.waitForTransactionReceipt({ hash });
    if (r.status !== "success") return { ok: false, stage: "reverted", hash, message: "the transaction reverted on chain" };
    return { ok: true, hash, blockNumber: r.blockNumber, gasUsed: r.gasUsed };
  }

  /** Bedrock events in [fromBlock, toBlock], fetched in ranges diana accepts. */
  async function history({ fromBlock, toBlock, range = DIANA_LOG_RANGE }: { fromBlock: bigint; toBlock?: bigint; range?: bigint }): Promise<BedrockEvent[]> {
    const end = toBlock ?? (await client.getBlockNumber({ cacheTime: 0 }));
    const out: BedrockEvent[] = [];
    for (let from = fromBlock; from <= end; from += range) {
      const to = from + range - 1n < end ? from + range - 1n : end;
      const logs = await client.getContractEvents({ address: contract, abi, fromBlock: from, toBlock: to });
      for (const l of logs as unknown as { eventName: string; args: Record<string, unknown>; blockNumber: bigint; transactionHash: Hex; logIndex: number }[]) {
        out.push({ name: l.eventName, args: l.args, blockNumber: l.blockNumber, transactionHash: l.transactionHash, logIndex: l.logIndex });
      }
    }
    return out;
  }

  /**
   * Polls for new events and mode or epoch changes. Returns a stop function.
   * Transitions are reported from the manifest, so none is missed between polls.
   */
  function watch(
    on: { event?: (e: BedrockEvent) => void; transition?: (from: Manifest, to: Manifest) => void; error?: (e: unknown) => void },
    { pollMs = 6000, fromBlock }: { pollMs?: number; fromBlock?: bigint } = {},
  ): () => void {
    let stopped = false;
    let last: Manifest | null = null;
    let next = fromBlock;
    const tick = async () => {
      try {
        const head = await client.getBlockNumber({ cacheTime: 0 });
        if (next === undefined) next = head + 1n;
        if (on.event && next <= head) for (const e of await history({ fromBlock: next, toBlock: head })) on.event(e);
        next = head + 1n;
        const m = await manifest();
        if (last && (last.mode !== m.mode || last.epoch !== m.epoch)) on.transition?.(last, m);
        last = m;
      } catch (e) {
        on.error?.(e);
      }
      if (!stopped) setTimeout(tick, pollMs);
    };
    void tick();
    return () => {
      stopped = true;
    };
  }

  return { address: contract, client, abi, read, manifest, prepare, staleness, simulate, submit, history, watch };
}
