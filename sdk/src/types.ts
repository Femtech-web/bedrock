import type { Address, Hex } from "viem";

/** Which roots sign. Values double as a bitmask: 1 primary, 2 recovery. */
export const Signers = { None: 0, Primary: 1, Recovery: 2, Both: 3 } as const;
export type SignerSet = (typeof Signers)[keyof typeof Signers];
export type SignerName = "primary" | "recovery" | "both";

export const MODES = ["Normal", "Recovery"] as const;
export type Mode = (typeof MODES)[number];

export interface Policy {
  periodLimit: bigint;
  cap: bigint;
  periodLength: bigint;
}

/** One authorization; leave a signature empty ("0x") to omit that root. */
export interface Authorization {
  deadline: bigint;
  primaryKey: Hex;
  primarySignature: Hex;
  recoveryKey: Hex;
  recoverySignature: Hex;
}

/** BedrockCore.manifest(), with the mode named. */
export interface Manifest {
  version: string;
  mode: Mode;
  epoch: bigint;
  primaryVerifier: Address;
  primaryKeyHash: Hex;
  primaryDualAfter: bigint;
  recoveryKeyHash: Hex;
  recoveryNextLeaf: number;
  primaryNonce: bigint;
  recoveryNonce: bigint;
  basePolicy: Policy;
  activePolicy: Policy;
  primaryAvailable: bigint;
  recoveryAvailable: bigint;
  dualActivationDelay: bigint;
}

/** A privileged call on a Bedrock contract. Vault operations apply to BedrockVault only. */
export type Operation =
  | { type: "declareIncident"; reason: Hex; successorVerifier?: Address; successorKeyHash?: Hex }
  | { type: "rotateRecoveryKey"; newKey: Hex }
  | { type: "tightenPolicy"; policy: Policy }
  | { type: "setPolicy"; policy: Policy }
  | { type: "checkpoint" }
  | { type: "payout"; to: Address; amount: bigint }
  | { type: "scheduleObligation"; beneficiary: Address; amount: bigint; unlockAt: bigint }
  | { type: "delegate"; operator: Address; allowance: bigint; expiry: bigint };

export const signerSet = (name: SignerName): SignerSet =>
  name === "primary" ? Signers.Primary : name === "recovery" ? Signers.Recovery : Signers.Both;

export const signerName = (set: number): SignerName | "none" =>
  set === 1 ? "primary" : set === 2 ? "recovery" : set === 3 ? "both" : "none";
