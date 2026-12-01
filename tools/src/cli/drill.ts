/**
 * pnpm drill   G3 on diana: a simulated compromise of the owner's ML-DSA-87
 * authority, contained by the LMS recovery root through an independent relayer.
 *
 * Simulation boundary: the "attacker" role is handed a copy of the owner's
 * ML-DSA-87 key. Nothing about ML-DSA itself is broken; the contract cannot
 * tell a stolen key from a forged signature, which is the point of the drill.
 *
 * Needs windows scoped to the vault for owner, attacker, relayer and user
 * (see README, "Run the drill").
 */
import { resolve } from "node:path";
import { keccak256, parseEther, stringToHex, zeroAddress, zeroHash, type Address, type Hex } from "viem";
import { account } from "../lib/accounts.js";
import { RESULTS, Signers, artifact, authorize, publicClient, readDeployment, writeJson, type TxRecord } from "../lib/bedrock.js";
import { call, expectRevert, sendValue } from "../lib/tx.js";

const { abi } = artifact("BedrockVault");
const dep = readDeployment();
const vault = dep.BedrockVault as Address;
const owner = account("owner");
const user = account("user");
const attacker = account("attacker");
const relayerAddr = account("relayer").evm as Address;

const txs: TxRecord[] = [];
const checks: { check: string; expected: string; actual: string; pass: boolean }[] = [];
const read = (functionName: string, args: readonly unknown[] = []) =>
  publicClient.readContract({ address: vault, abi, functionName, args });
const sleep = (s: number) => new Promise((r) => setTimeout(r, s * 1000));
const now = async () => (await publicClient.getBlock()).timestamp;

function check(name: string, expected: unknown, actual: unknown) {
  const pass = String(expected) === String(actual);
  checks.push({ check: name, expected: String(expected), actual: String(actual), pass });
  console.log(`  ${pass ? "PASS" : "FAIL"} ${name}: ${actual}`);
}

console.log(`vault ${vault}`);
check("starts in Normal mode", 0, await read("mode"));

console.log("1. legitimate state before the incident");
txs.push(await call("user", "user deposits 0.2 QOR", vault, abi, "deposit", [], parseEther("0.2")));
txs.push(await call("user", "user requests withdrawal of 0.05 QOR", vault, abi, "requestWithdrawal", [parseEther("0.05")]));
const withdrawalId = (await read("withdrawalCount")) as bigint - 1n;
txs.push(await sendValue("owner", "owner funds treasury 0.5 QOR", vault, parseEther("0.5")));

const payAction = (await read("payoutAction", [owner.evm, parseEther("0.02")])) as Hex;
const payAuth = await authorize(vault, Signers.Primary, payAction, { primary: owner });
txs.push(await call("owner", "owner payout 0.02 QOR, ML-DSA-87 via pqcVerify", vault, abi, "payout", [owner.evm, parseEther("0.02"), payAuth]));

const unlock = (await now()) + 60n;
const legitObAction = (await read("obligationAction", [user.evm, parseEther("0.05"), unlock])) as Hex;
const legitObId = (await read("obligationCount")) as bigint;
const dualAuth = await authorize(vault, Signers.Both, legitObAction, { primary: owner });
txs.push(await call("owner", "owner obligation 0.05 QOR to user, ML-DSA-87 + LMS (binding at once)", vault, abi, "scheduleObligation", [user.evm, parseEther("0.05"), unlock, dualAuth]));
check("dual-signed obligation is binding", true, await read("isBinding", [legitObId]));

console.log("2. simulated compromise: the attacker holds a copy of the owner's ML-DSA-87 key");
const t = await now();
const evilObAction = (await read("obligationAction", [attacker.evm, parseEther("0.1"), t])) as Hex;
const evilObId = (await read("obligationCount")) as bigint;
const evilAuth = await authorize(vault, Signers.Primary, evilObAction, { primary: owner });
txs.push(await call("attacker", "attacker queues obligation 0.1 QOR to itself", vault, abi, "scheduleObligation", [attacker.evm, parseEther("0.1"), t, evilAuth]));
const expiry = (await now()) + 7n * 86_400n;
const delAction = (await read("delegationAction", [attacker.evm, parseEther("0.05"), expiry])) as Hex;
const delAuth = await authorize(vault, Signers.Primary, delAction, { primary: owner });
txs.push(await call("attacker", "attacker delegates 0.05 QOR allowance to itself", vault, abi, "delegate", [attacker.evm, parseEther("0.05"), expiry, delAuth]));
check("attacker obligation is pending, not binding", false, await read("isBinding", [evilObId]));

const bigAction = (await read("payoutAction", [attacker.evm, parseEther("0.3")])) as Hex;
const bigAuth = await authorize(vault, Signers.Primary, bigAction, { primary: owner, ttlSeconds: 600 });
check("over-budget payout refused (simulated call)", "ExposureExceeded", await expectRevert("attacker", vault, abi, "payout", [attacker.evm, parseEther("0.3"), bigAuth]));
const rogueKey = ("0x00000006" + "00000003" + "ab".repeat(48)) as Hex;
const rotAction = (await read("rotateRecoveryAction", [keccak256(rogueKey)])) as Hex;
const rotAuth = await authorize(vault, Signers.Primary, rotAction, { primary: owner, ttlSeconds: 600 });
check("recovery-key replacement refused (simulated call)", "DualRequired", await expectRevert("attacker", vault, abi, "rotateRecoveryKey", [rogueKey, rotAuth]));

console.log("3. the recovery root declares the incident; an independent relayer submits it");
const reason = stringToHex("drill:simulated-mldsa-failure", { size: 32 });
const incAction = (await read("incidentAction", [zeroAddress, zeroHash, reason])) as Hex;
const incAuth = await authorize(vault, Signers.Recovery, incAction);
const preAttackerAuth = await authorize(vault, Signers.Primary, (await read("payoutAction", [attacker.evm, parseEther("0.01")])) as Hex, { primary: owner, ttlSeconds: 1200 });
txs.push(await call("relayer", "relayer submits LMS-signed incident (Recovery mode)", vault, abi, "declareIncident", [zeroAddress, zeroHash, reason, incAuth]));
check("mode is Recovery", 1, await read("mode"));
check("epoch advanced", 1, await read("epoch"));

console.log("4. malicious authority invalidated");
check("attacker obligation is void", true, await read("isVoid", [evilObId]));
check("attacker delegation refused (simulated call)", "DelegationInvalid", await expectRevert("attacker", vault, abi, "operatorPayout", [attacker.evm, parseEther("0.01")]));
check("pre-signed ML-DSA payout refused (simulated call)", "PrimaryUnavailable", await expectRevert("attacker", vault, abi, "payout", [attacker.evm, parseEther("0.01"), preAttackerAuth]));
const undoAction = (await read("incidentAction", [dep.MLDSAVerifier, dep.primaryKeyHash, stringToHex("undo", { size: 32 })])) as Hex;
const undoAuth = await authorize(vault, Signers.Primary, undoAction, { primary: owner, ttlSeconds: 600 });
check("retired ML-DSA root cannot reverse the incident (simulated call)", "PrimaryUnavailable", await expectRevert("attacker", vault, abi, "declareIncident", [dep.MLDSAVerifier, dep.primaryKeyHash, stringToHex("undo", { size: 32 }), undoAuth]));
txs.push(await call("relayer", "relayer releases the void obligation's reserve", vault, abi, "releaseObligation", [evilObId]));

console.log("5. legitimate operation under the surviving root, without pqcVerify");
const safeAction = (await read("payoutAction", [owner.evm, parseEther("0.1")])) as Hex;
const safeAuth = await authorize(vault, Signers.Recovery, safeAction);
txs.push(await call("relayer", "relayer submits LMS-signed payout 0.1 QOR to the owner's safe address", vault, abi, "payout", [owner.evm, parseEther("0.1"), safeAuth]));

console.log("6. legitimate state preserved");
const [, , claimableAt] = (await read("withdrawals", [withdrawalId])) as [Address, bigint, bigint, boolean];
const [, , , , obUnlock] = (await read("obligations", [legitObId])) as [Address, bigint, bigint, bigint, bigint, boolean];
const waitUntil = (claimableAt > obUnlock ? claimableAt : obUnlock) + 5n;
for (let ts = await now(); ts < waitUntil; ts = await now()) await sleep(Number(waitUntil - ts));
check("user balance untouched", parseEther("0.15"), await read("balanceOf", [user.evm]));
const userBefore = await publicClient.getBalance({ address: user.evm as Address });
txs.push(await call("relayer", "relayer completes the user's pending withdrawal", vault, abi, "claimWithdrawal", [withdrawalId]));
txs.push(await call("relayer", "relayer settles the pre-incident obligation to the user", vault, abi, "settleObligation", [legitObId]));
check("user received withdrawal + obligation", parseEther("0.1"), (await publicClient.getBalance({ address: user.evm as Address })) - userBefore);

const manifest = await read("manifest");
const passed = checks.filter((c) => c.pass).length;
writeJson(resolve(RESULTS, "g3-live-drill.json"), {
  network: "qorechain-diana (EVM chain id 9800)",
  ranAt: new Date().toISOString(),
  simulation: "The attacker role holds a copy of the owner's ML-DSA-87 key. No cryptanalysis is claimed or performed.",
  vault,
  relayer: relayerAddr,
  transactions: txs,
  checks,
  summary: `${passed}/${checks.length} checks passed`,
  finalManifest: manifest,
});
console.log(`\n${passed}/${checks.length} checks passed; results in ${resolve(RESULTS, "g3-live-drill.json")}`);
if (passed !== checks.length) process.exitCode = 1;
