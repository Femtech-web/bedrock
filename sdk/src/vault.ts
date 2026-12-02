import { encodeFunctionData, getAddress, type Abi, type Address, type Hex, type PublicClient } from "viem";
import { bedrockVaultAbi } from "./abi.js";
import { createBedrock, type Bedrock } from "./client.js";

export interface Withdrawal {
  id: number;
  owner: Address;
  amount: bigint;
  claimableAt: bigint;
  claimed: boolean;
}

export interface Obligation {
  id: number;
  beneficiary: Address;
  amount: bigint;
  epoch: bigint;
  readyAt: bigint;
  unlockAt: bigint;
  closed: boolean;
  /** Matured before its epoch ended (or matured in the current epoch): it will pay. */
  binding: boolean;
  /** Stamped in an earlier epoch and not established before that epoch ended: an incident voided it. */
  void: boolean;
}

export interface TxRequest {
  to: Address;
  data: Hex;
  value: bigint;
}

export interface Vault extends Bedrock {
  totals(): Promise<{ balance: bigint; deposits: bigint; pendingWithdrawals: bigint; reserved: bigint; treasury: bigint }>;
  balanceOf(user: Address): Promise<bigint>;
  withdrawals(opts?: { owner?: Address; last?: number }): Promise<Withdrawal[]>;
  obligations(opts?: { last?: number }): Promise<Obligation[]>;
  delegation(operator: Address): Promise<{ remaining: bigint; epoch: bigint; expiry: bigint; live: boolean }>;
  /** Calls that need no authority: any wallet can send them (QoreX through eth_sendTransaction, for example). */
  userCalls: {
    deposit(value: bigint): TxRequest;
    requestWithdrawal(amount: bigint): TxRequest;
    claimWithdrawal(id: number | bigint): TxRequest;
    settleObligation(id: number | bigint): TxRequest;
    releaseObligation(id: number | bigint): TxRequest;
  };
}

/** A BedrockVault: the Bedrock surface plus its users' balances and commitments. */
export function createVault({ client, address }: { client: PublicClient; address: Address }): Vault {
  const abi = bedrockVaultAbi as Abi;
  const b = createBedrock({ client, address, abi });
  const to = getAddress(address);
  const tx = (functionName: string, args: readonly unknown[] = [], value = 0n): TxRequest => ({
    to,
    data: encodeFunctionData({ abi, functionName, args }),
    value,
  });
  const ids = (count: bigint, last: number) => {
    const n = Number(count);
    return Array.from({ length: Math.min(n, last) }, (_, i) => n - Math.min(n, last) + i);
  };

  return {
    ...b,
    async totals() {
      const [balance, deposits, pendingWithdrawals, reserved, treasury] = await Promise.all([
        client.getBalance({ address: to }),
        b.read<bigint>("totalDeposits"),
        b.read<bigint>("totalPendingWithdrawals"),
        b.read<bigint>("totalReserved"),
        b.read<bigint>("treasury"),
      ]);
      return { balance, deposits, pendingWithdrawals, reserved, treasury };
    },
    balanceOf: (user) => b.read<bigint>("balanceOf", [user]),
    async withdrawals({ owner, last = 100 } = {}) {
      const list = await Promise.all(
        ids(await b.read<bigint>("withdrawalCount"), last).map(async (id) => {
          const [o, amount, claimableAt, claimed] = await b.read<[Address, bigint, bigint, boolean]>("withdrawals", [BigInt(id)]);
          return { id, owner: getAddress(o), amount, claimableAt, claimed };
        }),
      );
      return owner ? list.filter((w) => w.owner === getAddress(owner)) : list;
    },
    async obligations({ last = 100 } = {}) {
      return Promise.all(
        ids(await b.read<bigint>("obligationCount"), last).map(async (id) => {
          const [o, binding, isVoid] = await Promise.all([
            b.read<[Address, bigint, bigint, bigint, bigint, boolean]>("obligations", [BigInt(id)]),
            b.read<boolean>("isBinding", [BigInt(id)]),
            b.read<boolean>("isVoid", [BigInt(id)]),
          ]);
          const [beneficiary, amount, epoch, readyAt, unlockAt, closed] = o;
          return { id, beneficiary: getAddress(beneficiary), amount, epoch, readyAt, unlockAt, closed, binding, void: isVoid };
        }),
      );
    },
    async delegation(operator) {
      const [[remaining, epoch, expiry], current, block] = await Promise.all([
        b.read<[bigint, bigint, bigint]>("delegations", [operator]),
        b.read<bigint>("epoch"),
        client.getBlock(),
      ]);
      return { remaining, epoch, expiry, live: epoch === current && block.timestamp <= expiry && remaining > 0n };
    },
    userCalls: {
      deposit: (value) => tx("deposit", [], value),
      requestWithdrawal: (amount) => tx("requestWithdrawal", [amount]),
      claimWithdrawal: (id) => tx("claimWithdrawal", [BigInt(id)]),
      settleObligation: (id) => tx("settleObligation", [BigInt(id)]),
      releaseObligation: (id) => tx("releaseObligation", [BigInt(id)]),
    },
  };
}
