import { encodeDeployData, encodeFunctionData, type Abi, type Address, type Hex } from "viem";
import type { Role } from "./accounts.js";
import { publicClient, receipt, wallet, type TxRecord } from "./bedrock.js";

/** Fee caps stay under what the EVM windows were sized for (250 gwei). */
const FEES = { maxFeePerGas: 200_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n } as const;

export async function call(
  role: Role,
  label: string,
  to: Address,
  abi: Abi,
  functionName: string,
  args: readonly unknown[] = [],
  value = 0n,
): Promise<TxRecord> {
  const w = wallet(role);
  const data = encodeFunctionData({ abi, functionName, args });
  const estimate = await publicClient.estimateGas({ account: w.account, to, data, value });
  const hash = await w.sendTransaction({ to, data, value, gas: (estimate * 13n) / 10n, ...FEES });
  return receipt(label, hash);
}

export async function sendValue(role: Role, label: string, to: Address, value: bigint): Promise<TxRecord> {
  const w = wallet(role);
  const estimate = await publicClient.estimateGas({ account: w.account, to, value });
  const hash = await w.sendTransaction({ to, value, gas: (estimate * 13n) / 10n, ...FEES });
  return receipt(label, hash);
}

export async function deploy(role: Role, label: string, abi: Abi, bytecode: Hex, args: readonly unknown[] = []) {
  const w = wallet(role);
  // diana charges at least half the gas limit (feemarket min_gas_multiplier 0.5),
  // so the limit follows the estimate and the receipt shows real gas.
  const estimate = await publicClient.estimateGas({ account: w.account, data: encodeDeployData({ abi, bytecode, args }) });
  const hash = await w.deployContract({ abi, bytecode, args, gas: (estimate * 13n) / 10n, ...FEES });
  const rec = await receipt(label, hash);
  const r = await publicClient.getTransactionReceipt({ hash });
  if (!r.contractAddress) throw new Error(`${label}: no contract address`);
  return { ...rec, address: r.contractAddress };
}

/** Runs a call that must revert and returns the revert reason; nothing is sent. */
export async function expectRevert(
  role: Role,
  to: Address,
  abi: Abi,
  functionName: string,
  args: readonly unknown[] = [],
): Promise<string> {
  try {
    await publicClient.simulateContract({ account: wallet(role).account, address: to, abi, functionName, args });
  } catch (e) {
    const err = e as { cause?: { data?: { errorName?: string } }; shortMessage?: string };
    return err.cause?.data?.errorName ?? err.shortMessage ?? String(e);
  }
  throw new Error(`${functionName} was expected to revert but would succeed`);
}
