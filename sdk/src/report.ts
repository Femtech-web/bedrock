import { formatEther, getAddress, hexToBytes, sha256, zeroAddress, type Address, type Hex, type PublicClient } from "viem";
import { knownCode } from "./abi.js";
import { createBedrock } from "./client.js";
import { checkReceipts, recordedTransactions } from "./evidence.js";
import type { Manifest } from "./types.js";

/**
 * How a property was established.
 * - read: returned by the contract's own view functions; says nothing about what its code does
 * - recognized: the runtime code is an unmodified build of the published source, whose tests define the semantics
 * - evidence: recorded transactions re-read from the chain and matched
 * - unknown: could not be established from the chain and the supplied evidence
 * - unsupported: Bedrock does not provide this property
 */
export type Basis = "read" | "recognized" | "evidence" | "unknown" | "unsupported";

export interface Property {
  property: string;
  value: string;
  basis: Basis;
  detail?: string;
}

export interface ContinuityReport {
  address: Address;
  chainId: number;
  block: bigint;
  /** The published contract this code is an unmodified build of, if any. */
  recognizedAs: string | null;
  properties: Property[];
}

/** Matches runtime code against the published contracts, with each one's immutables zeroed. */
export function recognize(code: Hex | undefined): (typeof knownCode)[number] | null {
  if (!code || code === "0x") return null;
  const bytes = hexToBytes(code);
  for (const k of knownCode) {
    if (bytes.length !== k.size) continue;
    const masked = bytes.slice();
    for (const [start, length] of k.immutables) masked.fill(0, start, start + length);
    if (sha256(masked) === k.sha256) return k;
  }
  return null;
}

const ALWAYS_UNSUPPORTED: Property[] = [
  {
    property: "recovery if the hash family fails",
    value: "not provided",
    basis: "unsupported",
    detail: "A SHA-256 break or an LMS verifier defect affects the recovery root of every deployment. Users can still withdraw what they own.",
  },
  {
    property: "stopping a stolen recovery key",
    value: "not provided",
    basis: "unsupported",
    detail: "Its holder can declare an incident and rotate the recovery key in one transaction. Watchers see it; the owner cannot block it.",
  },
];

/**
 * Bedrock Check: what can and cannot be established about one contract's continuity, from the chain alone plus any
 * results files supplied. Read-only. Never scores: a property it cannot establish is reported as unknown.
 */
export async function inspectContinuity(client: PublicClient, address: Address, opts: { evidence?: { name: string; json: unknown }[] } = {}): Promise<ContinuityReport> {
  const contract = getAddress(address);
  const [chainId, block, code] = await Promise.all([client.getChainId(), client.getBlockNumber({ cacheTime: 0 }), client.getCode({ address: contract })]);
  const known = recognize(code);
  const report: ContinuityReport = { address: contract, chainId, block, recognizedAs: known && `${known.contract} (${known.version})`, properties: [] };
  const add = (p: Property) => report.properties.push(p);

  if (!code || code === "0x") {
    add({ property: "contract", value: "no code at this address", basis: "unknown" });
    return report;
  }

  let m: Manifest;
  try {
    m = await createBedrock({ client, address: contract }).manifest();
  } catch {
    add({ property: "Bedrock interface", value: "manifest() is not available", basis: "unknown", detail: "Not a Bedrock contract, or a different version. Nothing about its authorities can be established here." });
    return report;
  }
  const core = known?.contract === "BedrockVault" || known?.contract === "BedrockDirectory";

  add({ property: "interface", value: m.version, basis: "read" });
  add(
    core
      ? { property: "code", value: `unmodified ${known!.contract}`, basis: "recognized", detail: "Runtime code matches the published source with immutables zeroed, so its tests and reviews apply." }
      : { property: "code", value: "not a published Bedrock build", basis: "unknown", detail: "It may inherit BedrockCore with its own functions. Whether every value path goes through _authorize cannot be read from the chain." },
  );
  add({ property: "mode", value: `${m.mode}, epoch ${m.epoch}`, basis: "read" });

  const retired = m.mode === "Recovery" && m.primaryVerifier === zeroAddress;
  if (retired) {
    add({ property: "primary authority", value: "retired by an incident", basis: core ? "recognized" : "read", detail: core ? "In Recovery mode the code refuses primary signatures before calling any verifier." : undefined });
  } else {
    add({ property: "primary authority", value: `verifier ${m.primaryVerifier}, key hash ${m.primaryKeyHash}`, basis: "read" });
    const verifier = recognize(await client.getCode({ address: m.primaryVerifier }));
    add(
      verifier?.contract === "MLDSAVerifier"
        ? { property: "primary family", value: "ML-DSA-87 through QoreChain's pqcVerify", basis: "recognized" }
        : { property: "primary family", value: "verifier not recognized", basis: "unknown", detail: "Which signature family it checks cannot be established from its code here." },
    );
  }
  add({ property: "recovery authority", value: `key hash ${m.recoveryKeyHash}, next leaf ${m.recoveryNextLeaf}`, basis: "read" });
  add(
    core
      ? { property: "recovery family", value: "LMS (RFC 8554), verified in the contract's own code", basis: "recognized" }
      : { property: "recovery family", value: "not established", basis: "unknown", detail: "The recovery check is compiled into the contract, and this code is not a published build." },
  );
  add(
    core && (retired || recognize(await client.getCode({ address: m.primaryVerifier }))?.contract === "MLDSAVerifier")
      ? { property: "family diversity", value: retired ? "primary retired; the hash-based root operates alone" : "lattice primary, hash-based recovery", basis: "recognized" }
      : { property: "family diversity", value: "not established", basis: "unknown" },
  );

  const q = (w: bigint) => `${formatEther(w)} QOR`;
  add({
    property: "exposure policy",
    value: `${q(m.activePolicy.periodLimit)} per ${m.activePolicy.periodLength}s, cap ${q(m.activePolicy.cap)}${m.activePolicy.cap !== m.basePolicy.cap || m.activePolicy.periodLimit !== m.basePolicy.periodLimit ? ` (tightened from ${q(m.basePolicy.periodLimit)} / ${q(m.basePolicy.cap)})` : ""}`,
    basis: "read",
    detail: core ? "The recognized code charges every single-root commitment to this budget until both roots sign a checkpoint." : "What the code charges to it is not established.",
  });
  add({ property: "remaining allowance", value: `primary ${retired ? "none (retired)" : q(m.primaryAvailable)}, recovery ${q(m.recoveryAvailable)}`, basis: "read" });
  add({ property: "dual activation delay", value: `${m.dualActivationDelay}s`, basis: "read" });

  const supplied = opts.evidence ?? [];
  if (!supplied.length) add({ property: "recorded evidence", value: "none supplied", basis: "unknown", detail: "Pass a results file to re-read its transactions." });
  for (const e of supplied) {
    if (!JSON.stringify(e.json).toLowerCase().includes(contract.toLowerCase())) {
      add({ property: `evidence ${e.name}`, value: "does not mention this contract", basis: "unknown" });
      continue;
    }
    const results = await checkReceipts(client, recordedTransactions(e.json));
    const ok = results.filter((r) => r.ok).length;
    add({
      property: `evidence ${e.name}`,
      value: results.length ? `${ok} of ${results.length} recorded transactions match their receipts` : "no recorded transactions",
      basis: results.length && ok === results.length ? "evidence" : "unknown",
      detail: "What each transaction demonstrates is as the file describes it; the receipts establish that they happened.",
    });
  }

  report.properties.push(...ALWAYS_UNSUPPORTED);
  return report;
}
