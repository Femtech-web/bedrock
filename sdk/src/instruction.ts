import { formatEther, getAddress, isHex, type Address, type Hex } from "viem";
import { actionHash, authorizationDigest } from "./digest.js";
import { MODES, signerSet, type Mode, type Operation, type SignerName } from "./types.js";

/**
 * Everything a signer needs to check before signing, as JSON. The operation
 * travels in full, so `checkInstruction` can recompute the action and digest
 * offline: a signer never has to trust a digest it is handed.
 */
export interface Instruction {
  format: "bedrock-instruction/1";
  chainId: number;
  contract: Address;
  operation: Record<string, unknown>;
  signers: SignerName;
  action: Hex;
  epoch: string;
  primaryNonce: string;
  recoveryNonce: string;
  deadline: string;
  digest: Hex;
  /** BedrockCore.recoveryNextLeaf when prepared: pass it to the LMS signer as --chain-high-water. */
  recoveryNextLeaf: number;
  mode: Mode;
}

const BIG = ["amount", "unlockAt", "allowance", "expiry"] as const;

export function encodeOperation(op: Operation): Record<string, unknown> {
  return JSON.parse(JSON.stringify(op, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
}

export function decodeOperation(json: Record<string, unknown>): Operation {
  const op: Record<string, unknown> = { ...json };
  for (const k of BIG) if (k in op) op[k] = BigInt(op[k] as string);
  if (op.policy) {
    const p = op.policy as Record<string, string>;
    op.policy = { periodLimit: BigInt(p.periodLimit), cap: BigInt(p.cap), periodLength: BigInt(p.periodLength) };
  }
  for (const k of ["to", "beneficiary", "operator", "successorVerifier"]) if (typeof op[k] === "string") op[k] = getAddress(op[k] as string);
  return op as Operation;
}

/** A one-line, human-readable statement of what an operation does. */
export function describe(op: Operation): string {
  const q = (wei: bigint) => `${formatEther(wei)} (${wei} wei)`;
  switch (op.type) {
    case "declareIncident":
      return op.successorVerifier
        ? `declare an incident and install a new primary (verifier ${op.successorVerifier}, key hash ${op.successorKeyHash}); reason ${op.reason}`
        : `declare an incident and enter Recovery mode (the primary root is retired); reason ${op.reason}`;
    case "rotateRecoveryKey":
      return `replace the recovery key with ${op.newKey.slice(0, 18)}… (${(op.newKey.length - 2) / 2} bytes)`;
    case "tightenPolicy":
    case "setPolicy":
      return `${op.type === "setPolicy" ? "set the base policy" : "tighten the active policy"}: at most ${q(op.policy.periodLimit)} per ${op.policy.periodLength}s, cap ${q(op.policy.cap)}`;
    case "checkpoint":
      return "checkpoint: both roots confirm the state; single-family caps start again";
    case "payout":
      return `pay ${q(op.amount)} from the treasury to ${op.to}`;
    case "scheduleObligation":
      return `schedule an obligation of ${q(op.amount)} to ${op.beneficiary}, unlocking at ${op.unlockAt}`;
    case "delegate":
      return `delegate an allowance of ${q(op.allowance)} to ${op.operator} until ${op.expiry}`;
  }
}

export interface Checked {
  operation: Operation;
  summary: string[];
}

/**
 * Recomputes the action and digest from the instruction's own fields and
 * throws if either differs. Needs no network: run it on the signing machine.
 * It cannot tell whether the nonces are still current; `submit` checks that.
 */
export function checkInstruction(ins: Instruction): Checked {
  if (ins.format !== "bedrock-instruction/1") throw new Error(`unknown instruction format ${String(ins.format)}`);
  if (!MODES.includes(ins.mode)) throw new Error(`unknown mode ${String(ins.mode)}`);
  if (!isHex(ins.digest) || ins.digest.length !== 66) throw new Error("digest must be 32 bytes of hex");
  const operation = decodeOperation(ins.operation);
  const epoch = BigInt(ins.epoch);
  const action = actionHash(operation, epoch);
  if (action !== ins.action) throw new Error(`action mismatch: the operation hashes to ${action}, the instruction says ${ins.action}`);
  const digest = authorizationDigest({
    chainId: ins.chainId,
    contract: getAddress(ins.contract),
    signers: signerSet(ins.signers),
    action,
    epoch,
    primaryNonce: BigInt(ins.primaryNonce),
    recoveryNonce: BigInt(ins.recoveryNonce),
    deadline: BigInt(ins.deadline),
  });
  if (digest !== ins.digest) throw new Error(`digest mismatch: the fields give ${digest}, the instruction says ${ins.digest}`);
  return {
    operation,
    summary: [
      `contract   ${ins.contract} on chain ${ins.chainId} (${ins.mode} mode, epoch ${ins.epoch})`,
      `operation  ${describe(operation)}`,
      `signers    ${ins.signers}`,
      `deadline   ${new Date(Number(ins.deadline) * 1000).toISOString()}`,
      `digest     ${digest}`,
      ...(ins.signers !== "primary" ? [`LMS        sign with --chain-high-water ${ins.recoveryNextLeaf}`] : []),
    ],
  };
}
