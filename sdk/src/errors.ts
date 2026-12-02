import { BaseError, ContractFunctionRevertedError } from "viem";

const WHY: Record<string, string> = {
  AuthorizationExpired: "the deadline has passed; prepare a new instruction",
  NoSignature: "no root signed",
  PrimaryUnavailable: "the contract is in Recovery mode: primary signatures are refused before the primary verifier is called",
  PrimaryKeyMismatch: "the primary key does not match the key hash the contract stores",
  PrimarySignatureInvalid: "the primary verifier rejected the signature",
  RecoveryKeyMismatch: "the recovery key does not match the key hash the contract stores",
  RecoverySignatureInvalid: "the LMS signature did not verify",
  RecoveryLeafUsed: "this LMS leaf is below the contract's next leaf; it has been used and must never be signed with again",
  RecoveryRequired: "only an authorization that includes the recovery root may do this",
  DualRequired: "this needs both roots",
  PrimaryNotYetDualCapable: "a newly installed primary cannot co-sign dual actions until its activation delay has passed",
  PolicyNotTighter: "the new policy would allow something the active policy forbids",
  InvalidPolicy: "the policy is malformed (zero period, or period limit above cap)",
  InvalidRecoveryKey: "not a supported LMS public key",
  InvalidSuccessor: "give both a successor verifier and key hash, or neither",
  RegistryKeyMismatch: "the primary key is not the registered, proven ML-DSA-87 key of the registry account",
  ExposureExceeded: "more than this root may commit on its own right now (period limit or cumulative cap)",
  ZeroAmount: "amount is zero",
  InsufficientBalance: "more than your deposited balance",
  InsufficientTreasury: "more than the unencumbered treasury",
  NotClaimable: "already claimed, or the withdrawal delay has not passed",
  NotVoid: "the obligation is not void",
  DelegationInvalid: "no live delegation for this operator in the current epoch, or allowance exhausted",
  TransferFailed: "the recipient refused the transfer",
  DelayTooShort: "delay is zero",
  AmountTooLarge: "amount does not fit in 128 bits",
};

export interface BedrockError {
  name: string;
  args: readonly unknown[];
  explanation: string;
}

/** Names a Bedrock revert and says what it means; returns null for other errors. */
export function explain(err: unknown): BedrockError | null {
  if (!(err instanceof BaseError)) return null;
  const revert = err.walk((e) => e instanceof ContractFunctionRevertedError);
  if (!(revert instanceof ContractFunctionRevertedError) || !revert.data) return null;
  const name = revert.data.errorName;
  return { name, args: revert.data.args ?? [], explanation: WHY[name] ?? "reverted" };
}
