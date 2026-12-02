// End to end on a local anvil chain: a BedrockVault with a mock ML-DSA verifier
// (anvil has no pqcVerify) and a real LMS recovery key in a throwaway keystore,
// signed by the repository's Go signer. Needs anvil, go and `forge build`.
import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  encodeAbiParameters,
  http,
  keccak256,
  parseAbiParameters,
  parseEther,
  toHex,
  zeroAddress,
  zeroHash,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { mnemonicToAccount } from "viem/accounts";
import {
  actionHash,
  authorizationDigest,
  checkInstruction,
  createVault,
  reason,
  recognize,
  Signers,
  type Instruction,
  type Operation,
  type Vault,
} from "../src/index.js";

const ROOT = resolve(import.meta.dirname, "../..");
const OUT = join(ROOT, "contracts/evm/out");
const PORT = 18545 + Math.floor(Math.random() * 1000);
const RPC = `http://127.0.0.1:${PORT}`;
// anvil's default development accounts
const MNEMONIC = "test test test test test test test test test test test junk";
const [owner, relayer, user] = [0, 1, 2].map((addressIndex) => mnemonicToAccount(MNEMONIC, { addressIndex }));
const RELAYER_KEY = toHex(relayer.getHdKey().privateKey!);
const chain = defineChain({ id: 31337, name: "anvil", nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain, transport: http(RPC) }) as PublicClient;
const wallet = (account: typeof owner) => createWalletClient({ account, chain, transport: http(RPC) });
const artifact = (file: string, name: string) => {
  const a = JSON.parse(readFileSync(join(OUT, file, `${name}.json`), "utf8"));
  return { abi: a.abi, bytecode: a.bytecode.object as Hex };
};

const PRIMARY_KEY = `0x${"11".repeat(64)}` as Hex;
/** MockPrimaryVerifier accepts keccak256(abi.encode(key, digest)). */
const mockSign = (digest: Hex) => keccak256(encodeAbiParameters(parseAbiParameters("bytes,bytes32"), [PRIMARY_KEY, digest]));

let anvil: ChildProcess;
let tmp: string;
let lms: string;
let ks: string;
let vault: Vault;
let recoveryKey: Hex;

const lmsSign = (ins: Instruction) =>
  JSON.parse(execFileSync(lms, ["sign", "--dir", ks, "--digest", ins.digest, "--chain-high-water", String(ins.recoveryNextLeaf)], { encoding: "utf8" })) as {
    leaf: number;
    signature: Hex;
  };
const cli = (args: string[], env: Record<string, string> = {}) =>
  execFileSync(process.execPath, ["--import", "tsx", join(import.meta.dirname, "../src/cli.ts"), ...args, "--rpc", RPC], {
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
const send = async (account: typeof owner, req: { to: Address; data?: Hex; value?: bigint }) =>
  pub.waitForTransactionReceipt({ hash: await wallet(account).sendTransaction({ ...req, chain }) });
const warp = async (seconds: number) => {
  await pub.request({ method: "evm_increaseTime" as never, params: [seconds] as never });
  await pub.request({ method: "evm_mine" as never, params: [] as never });
};

before(async () => {
  tmp = mkdtempSync(join(tmpdir(), "bedrock-sdk-"));
  lms = join(tmp, "bedrock-lms");
  ks = join(tmp, "keystore");
  execFileSync("go", ["build", "-o", lms, "./cmd/bedrock-lms"], { cwd: join(ROOT, "signer") });
  recoveryKey = JSON.parse(execFileSync(lms, ["keygen", "--dir", ks, "--lms", "5", "--ots", "3"], { encoding: "utf8" })).publicKey;
  writeFileSync(join(tmp, "pub.json"), JSON.stringify({ publicKey: recoveryKey }));

  anvil = spawn("anvil", ["--port", String(PORT), "--silent"], { stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try {
      await pub.getChainId();
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  const mock = artifact("Mocks.sol", "MockPrimaryVerifier");
  const v = artifact("BedrockVault.sol", "BedrockVault");
  const deploy = async (a: { abi: unknown; bytecode: Hex }, args: unknown[] = []) => {
    const hash = await wallet(owner).deployContract({ abi: a.abi as never, bytecode: a.bytecode, args: args as never, chain });
    return (await pub.waitForTransactionReceipt({ hash })).contractAddress!;
  };
  const verifier = await deploy(mock);
  const address = await deploy(v, [
    verifier,
    PRIMARY_KEY,
    zeroAddress,
    recoveryKey,
    { periodLimit: parseEther("1"), cap: parseEther("2"), periodLength: 3600n },
    300n,
    60n,
    120n,
  ]);
  vault = createVault({ client: pub, address });
  await send(owner, { to: address, value: parseEther("5") });
});

after(() => {
  anvil?.kill();
  if (tmp) rmSync(tmp, { recursive: true, force: true });
});

test("action hashes and digests match the contract's own", async () => {
  const policy = { periodLimit: parseEther("0.5"), cap: parseEther("1"), periodLength: 7200n };
  const ops: [Operation, string, unknown[]][] = [
    [{ type: "declareIncident", reason: reason("test") }, "incidentAction", [zeroAddress, zeroHash, reason("test")]],
    [{ type: "rotateRecoveryKey", newKey: recoveryKey }, "rotateRecoveryAction", [keccak256(recoveryKey)]],
    [{ type: "tightenPolicy", policy }, "policyAction", [policy, false]],
    [{ type: "setPolicy", policy }, "policyAction", [policy, true]],
    [{ type: "checkpoint" }, "checkpointAction", []],
    [{ type: "payout", to: user.address, amount: 7n }, "payoutAction", [user.address, 7n]],
    [{ type: "scheduleObligation", beneficiary: user.address, amount: 7n, unlockAt: 9n }, "obligationAction", [user.address, 7n, 9n]],
    [{ type: "delegate", operator: relayer.address, allowance: 7n, expiry: 9n }, "delegationAction", [relayer.address, 7n, 9n]],
  ];
  for (const [op, fn, args] of ops) assert.equal(actionHash(op, 0n), await vault.read<Hex>(fn, args), op.type);

  const m = await vault.manifest();
  for (const signers of [Signers.Primary, Signers.Recovery, Signers.Both]) {
    const action = actionHash(ops[5][0]);
    const local = authorizationDigest({ chainId: 31337, contract: vault.address, signers, action, epoch: m.epoch, primaryNonce: m.primaryNonce, recoveryNonce: m.recoveryNonce, deadline: 123n });
    assert.equal(local, await vault.read<Hex>("authorizationDigest", [signers, action, 123n]));
  }
  // A fresh deployment, with its own immutables, is recognized as the published build.
  assert.equal(recognize(await pub.getCode({ address: vault.address }))?.contract, "BedrockVault");
});

let primaryBeforeIncident: Instruction;

test("the primary pays within its budget and is refused beyond it", async () => {
  const ins = await vault.prepare({ type: "payout", to: user.address, amount: parseEther("0.6") }, { signers: "primary" });
  const r = await vault.submit(ins, { primaryKey: PRIMARY_KEY, primarySignature: mockSign(ins.digest) }, wallet(relayer));
  assert.ok(r.ok, r.ok ? "" : r.message);
  assert.equal((await vault.manifest()).primaryAvailable, parseEther("0.4"));

  const over = await vault.prepare({ type: "payout", to: user.address, amount: parseEther("0.5") }, { signers: "primary" });
  const err = await vault.simulate(over, { primaryKey: PRIMARY_KEY, primarySignature: mockSign(over.digest) }, relayer.address);
  assert.equal(err?.name, "ExposureExceeded");
  primaryBeforeIncident = over;
});

test("a tampered instruction fails the offline check", async () => {
  const ins = await vault.prepare({ type: "payout", to: user.address, amount: 1n }, { signers: "primary" });
  assert.throws(() => checkInstruction({ ...ins, operation: { ...ins.operation, amount: "2" } }), /action mismatch/);
  assert.throws(() => checkInstruction({ ...ins, deadline: String(BigInt(ins.deadline) + 1n) }), /digest mismatch/);
  assert.throws(() => checkInstruction({ ...ins, contract: relayer.address }), /digest mismatch/);
});

test("a user deposits and asks for a withdrawal", async () => {
  await send(user, vault.userCalls.deposit(parseEther("1")));
  await send(user, vault.userCalls.requestWithdrawal(parseEther("0.4")));
  assert.equal(await vault.balanceOf(user.address), parseEther("0.6"));
  const [w] = await vault.withdrawals({ owner: user.address });
  assert.equal(w.amount, parseEther("0.4"));
  assert.equal(w.claimed, false);
});

test("an unrelated relayer delivers an LMS-signed incident through the CLI", async () => {
  const transitions: string[] = [];
  const stop = vault.watch({ transition: (a, b) => transitions.push(`${a.mode}/${a.epoch} -> ${b.mode}/${b.epoch}`) }, { pollMs: 100 });
  await new Promise((r) => setTimeout(r, 300));

  const file = join(tmp, "incident.json");
  cli(["prepare", vault.address, "incident", "--reason", "drill: simulated ML-DSA failure", "--signers", "recovery", "--out", file]);
  const ins = JSON.parse(readFileSync(file, "utf8")) as Instruction;
  assert.match(cli(["check", file]), /enter Recovery mode/);
  writeFileSync(join(tmp, "sig.json"), JSON.stringify(lmsSign(ins)));
  const out = cli(["submit", file, "--recovery-key", `@${join(tmp, "pub.json")}`, "--recovery-signature", `@${join(tmp, "sig.json")}`], {
    BEDROCK_SUBMITTER_KEY: RELAYER_KEY,
  });
  assert.match(out, /^sent 0x/);

  const m = await vault.manifest();
  assert.equal(m.mode, "Recovery");
  assert.equal(m.epoch, 1n);
  assert.equal(m.recoveryNextLeaf, 1);
  await new Promise((r) => setTimeout(r, 400));
  stop();
  assert.deepEqual(transitions, ["Normal/0 -> Recovery/1"]);
});

test("the retired primary is refused, and old instructions are stale", async () => {
  assert.equal(await vault.staleness(primaryBeforeIncident), "epoch moved from 0 to 1");
  const err = await vault.simulate(primaryBeforeIncident, { primaryKey: PRIMARY_KEY, primarySignature: mockSign(primaryBeforeIncident.digest) }, relayer.address);
  assert.equal(err?.name, "PrimaryUnavailable");
  await assert.rejects(vault.prepare({ type: "payout", to: user.address, amount: 1n }, { signers: "primary" }), /Recovery mode/);
});

test("users keep their rights: the pending withdrawal pays after the incident", async () => {
  await warp(61);
  const before = await pub.getBalance({ address: user.address });
  const [w] = await vault.withdrawals({ owner: user.address });
  await send(relayer, vault.userCalls.claimWithdrawal(w.id));
  assert.equal(await pub.getBalance({ address: user.address }), before + parseEther("0.4"));
  assert.equal((await vault.withdrawals({ owner: user.address }))[0].claimed, true);
});

test("the recovery root pays within its own budget, and its signature cannot be replayed", async () => {
  const ins = await vault.prepare({ type: "payout", to: user.address, amount: parseEther("0.3") }, { signers: "recovery" });
  const sig = lmsSign(ins);
  assert.equal(sig.leaf, 1);
  const r = await vault.submit(ins, { recoveryKey, recoverySignature: sig.signature }, wallet(relayer));
  assert.ok(r.ok, r.ok ? "" : r.message);
  assert.equal((await vault.manifest()).recoveryNextLeaf, 2);

  // the recovery nonce moved, so the old signature no longer verifies, and its leaf (1) is below the next leaf (2)
  assert.equal(await vault.staleness(ins), "the recovery nonce moved; prepare again");
  const again = await vault.prepare({ type: "payout", to: user.address, amount: parseEther("0.3") }, { signers: "recovery" });
  const err = await vault.simulate(again, { recoveryKey, recoverySignature: sig.signature }, relayer.address);
  assert.equal(err?.name, "RecoverySignatureInvalid");
});

test("history returns the incident and every authorization", async () => {
  const events = await vault.history({ fromBlock: 0n });
  const names = events.map((e) => e.name);
  assert.equal(names.filter((n) => n === "IncidentDeclared").length, 1);
  assert.equal(names.filter((n) => n === "Authorized").length, 3);
  assert.ok(names.includes("WithdrawalClaimed"));
});
