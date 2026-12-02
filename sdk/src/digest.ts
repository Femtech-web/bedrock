import { concat, encodeAbiParameters, keccak256, parseAbiParameters, stringToHex, toHex, zeroAddress, zeroHash, type Address, type Hex } from "viem";
import type { Operation, SignerSet } from "./types.js";

const id = (s: string) => keccak256(toHex(s));

const DOMAIN_TYPEHASH = id("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
const AUTHORIZATION_TYPEHASH = id(
  "Authorization(uint8 signers,bytes32 action,uint64 epoch,uint64 primaryNonce,uint64 recoveryNonce,uint64 deadline)",
);
const INCIDENT_TYPEHASH = id("DeclareIncident(address successorVerifier,bytes32 successorKeyHash,bytes32 reason)");
const ROTATE_RECOVERY_TYPEHASH = id("RotateRecoveryKey(bytes32 newKeyHash)");
const POLICY_TYPEHASH = id("Policy(uint128 periodLimit,uint128 cap,uint64 periodLength,bool base)");
const CHECKPOINT_TYPEHASH = id("Checkpoint(uint64 epoch)");
const PAYOUT_TYPEHASH = id("Payout(address to,uint256 amount)");
const OBLIGATION_TYPEHASH = id("ScheduleObligation(address beneficiary,uint256 amount,uint64 unlockAt)");
const DELEGATION_TYPEHASH = id("Delegate(address operator,uint256 allowance,uint64 expiry)");

const hashOf = (types: string, values: readonly unknown[]) =>
  keccak256(encodeAbiParameters(parseAbiParameters(types), values as never));

/** A short, readable incident reason (at most 32 bytes), as BedrockCore stores it. */
export const reason = (text: string): Hex => stringToHex(text, { size: 32 });

/**
 * The action hash a contract authorizes for `op`. `epoch` is needed only for
 * checkpoints. Computed locally, so an offline signer can recompute it from
 * the operation it is shown.
 */
export function actionHash(op: Operation, epoch = 0n): Hex {
  switch (op.type) {
    case "declareIncident":
      return hashOf("bytes32,address,bytes32,bytes32", [
        INCIDENT_TYPEHASH,
        op.successorVerifier ?? zeroAddress,
        op.successorKeyHash ?? zeroHash,
        op.reason,
      ]);
    case "rotateRecoveryKey":
      return hashOf("bytes32,bytes32", [ROTATE_RECOVERY_TYPEHASH, keccak256(op.newKey)]);
    case "tightenPolicy":
    case "setPolicy":
      return hashOf("bytes32,uint128,uint128,uint64,bool", [
        POLICY_TYPEHASH,
        op.policy.periodLimit,
        op.policy.cap,
        op.policy.periodLength,
        op.type === "setPolicy",
      ]);
    case "checkpoint":
      return hashOf("bytes32,uint64", [CHECKPOINT_TYPEHASH, epoch]);
    case "payout":
      return hashOf("bytes32,address,uint256", [PAYOUT_TYPEHASH, op.to, op.amount]);
    case "scheduleObligation":
      return hashOf("bytes32,address,uint256,uint64", [OBLIGATION_TYPEHASH, op.beneficiary, op.amount, op.unlockAt]);
    case "delegate":
      return hashOf("bytes32,address,uint256,uint64", [DELEGATION_TYPEHASH, op.operator, op.allowance, op.expiry]);
  }
}

export function domainSeparator(chainId: bigint | number, contract: Address): Hex {
  return hashOf("bytes32,bytes32,bytes32,uint256,address", [DOMAIN_TYPEHASH, id("Bedrock"), id("1"), BigInt(chainId), contract]);
}

export interface DigestInput {
  chainId: bigint | number;
  contract: Address;
  signers: SignerSet;
  action: Hex;
  epoch: bigint;
  primaryNonce: bigint;
  recoveryNonce: bigint;
  deadline: bigint;
}

/**
 * What the roots sign: EIP-712 typed data with domain ("Bedrock", "1", chain
 * id, contract), binding the signer set, action, epoch, the nonces of the
 * roots that sign, and a deadline. Matches BedrockCore.authorizationDigest.
 */
export function authorizationDigest(d: DigestInput): Hex {
  const pn = d.signers & 1 ? d.primaryNonce : 0n;
  const rn = d.signers & 2 ? d.recoveryNonce : 0n;
  const structHash = hashOf("bytes32,uint8,bytes32,uint64,uint64,uint64,uint64", [
    AUTHORIZATION_TYPEHASH,
    d.signers,
    d.action,
    d.epoch,
    pn,
    rn,
    d.deadline,
  ]);
  return keccak256(concat(["0x1901", domainSeparator(d.chainId, d.contract), structHash]));
}
