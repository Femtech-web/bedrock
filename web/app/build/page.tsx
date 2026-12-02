import type { Metadata } from "next";
import type { ReactNode } from "react";
import deployment from "@/data/deployment.json";
import docs from "@/data/docs.json";
import { Address, CodeBlock, Disclose, Ext, Family, Kicker, PageHead, SectionHead, Source } from "@/components/ui";
import { qor } from "@/lib/format";
import { CHAIN_ID, EXPLORER, RPC } from "@/lib/site";

export const metadata: Metadata = {
  title: "Build",
  description: "Add an RFC 8554 LMS recovery root to a QoreChain contract: install, a first integration, Bedrock Check, the SDK and CLI, and the rules that keep the guarantee intact.",
};

const PARTS = [
  {
    name: "Contracts",
    what: "BedrockCore, ExposureBudget, the LMS verifier and its ERC-7913 adapter, two example contracts",
    get: "forge install Femtech-web/bedrock",
    status: "On GitHub",
  },
  {
    name: "SDK and CLI",
    what: "bedrock-continuity 0.1.0: inspect, prepare, check offline, submit, watch, re-read receipts, report what a contract establishes (TypeScript, viem)",
    get: "npm install bedrock-continuity viem",
    status: "On npm",
  },
  {
    name: "LMS signer",
    what: "bedrock-lms: a stateful keystore that never signs two messages with one leaf (Go)",
    get: "make signer",
    status: "From source",
  },
  {
    name: "CI",
    what: ".github/workflows/verify.yml runs make verify on a clean runner; started by hand so each run is linkable",
    get: "Actions → verify → Run workflow",
    status: "In the repository",
  },
];

const FLOW = [
  { step: "Prepare", where: "online · no keys", cmd: "bedrock-continuity prepare <contract> incident \\\n  --reason \"…\" --signers recovery --out incident.json", body: "Reads the live epoch, nonces and next leaf. Checks its own digest against the contract's authorizationDigest." },
  { step: "Check", where: "offline", cmd: "bedrock-continuity check incident.json", body: "Recomputes the action and digest from the operation itself and prints, in plain words, what will be signed." },
  { step: "Sign", where: "offline · keystore", cmd: "bedrock-lms sign --dir <keystore> --digest <digest> \\\n  --chain-high-water <recoveryNextLeaf>", body: "Advances the keystore's state on disk before releasing a signature. The SDK never sees the LMS secret." },
  { step: "Submit", where: "online · any account", cmd: "bedrock-continuity submit incident.json --recovery-key @pub.json \\\n  --recovery-signature @sig.json --dry-run", body: "Confirms nothing moved, simulates, then sends. The authority is the signatures, so an unrelated relayer can deliver it." },
];

const CLI = [
  ["inspect <contract> [--vault]", "mode, epoch, roots, nonces, policy, what each root may still commit"],
  ["history <contract> --from <block>", "every Bedrock event, in diana's 10,000-block log ranges"],
  ["prepare <contract> <operation> --signers …", "incident, rotate-recovery, tighten-policy, set-policy, checkpoint, payout"],
  ["check <instruction.json>", "offline recomputation before anything is signed"],
  ["submit <instruction.json> … [--dry-run]", "submitter key from BEDROCK_SUBMITTER_KEY, never a flag"],
  ["receipts <results.json>", "re-read every recorded transaction in a results file"],
  ["report <contract> [--evidence <results.json>]", "Bedrock Check: each property read, recognized, evidenced, unknown or unsupported"],
];

const RULES: [string, ReactNode][] = [
  ["One leaf, one message.", <>An LMS key is stateful. Keep its keystore on one offline machine; never copy it, run two copies, or restore an old backup without the checks in <Source path="docs/signer-state.md" />.</>],
  ["One recovery key per deployment.", "Never point two contracts, or a rehearsal and a deployment, at the same LMS key."],
  ["Every value path goes through _authorize.", "A function that moves value or grants authority without it is outside the bound. Users' own state takes no authority path at all."],
  ["Size the cap to what you could lose unattended.", "The cap is the most one root can commit between dual checkpoints if nobody is watching. An incident does not refund it."],
  ["Keep both families.", "Do not override _checkRecovery or _isRecoveryKey; they are virtual only for the same-family baseline used in the comparison."],
  ["Testnet and unaudited.", "Version 0.1.0 targets diana. Professional cryptographic and smart-contract audits are needed before it holds real value."],
];

const FIT = [
  "A contract that holds value for others and is run by keys that could be stolen, or whose signature family could fail: treasuries, vaults, payroll, escrow.",
  "A team that can keep one LMS keystore on an offline machine and rehearse an incident before depending on it.",
];
const NOT_FIT = [
  "Protection if SHA-256 or Bedrock's LMS verifier fails. The recovery root depends on both.",
  "Production value today. Version 0.1.0 targets diana and has not been professionally audited.",
];

export default function BuildPage() {
  const p = deployment.policy;
  return (
    <div className="shell">
      <PageHead kicker="Build" title="Add a recovery root to your contract.">
        <p>
          Bedrock is a Solidity core your contract inherits, an RFC 8554 LMS verifier, and a TypeScript SDK and CLI that prepare, check and submit what
          each root signs. Version 0.1.0, for QoreChain&rsquo;s diana testnet: read the{" "}
          <a href="#assumptions" className="link">
            assumptions
          </a>{" "}
          before relying on it.
        </p>
      </PageHead>

      <section aria-label="Install" className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <CodeBlock title="Solidity · Foundry">{docs.install}</CodeBlock>
        <CodeBlock title="TypeScript · SDK and CLI · npm">{"npm install bedrock-continuity viem\nnpx bedrock-continuity inspect <contract>"}</CodeBlock>
      </section>

      <section aria-label="Is it a fit" className="mt-16 grid grid-cols-1 gap-x-10 gap-y-8 border-t border-rule-soft pt-10 md:grid-cols-2">
        <div>
          <h2 className="font-sans text-[1rem] font-medium tracking-normal text-ink">A good fit</h2>
          <ul className="mt-3 space-y-2 text-[0.95rem] leading-relaxed text-muted">
            {FIT.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
        <div>
          <h2 className="font-sans text-[1rem] font-medium tracking-normal text-ink">Not what it provides</h2>
          <ul className="mt-3 space-y-2 text-[0.95rem] leading-relaxed text-muted">
            {NOT_FIT.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
      </section>

      <section className="mt-24 grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
        <SectionHead index="01" kicker="Quickstart" title="Inherit two roots, then follow three rules.">
          <ol className="space-y-3 text-[0.98rem]">
            <li>
              <span className="mr-1 font-mono text-[0.75rem] text-idle">1</span> Hash each action with its own typehash and every parameter that matters.
            </li>
            <li>
              <span className="mr-1 font-mono text-[0.75rem] text-idle">2</span> Call <code className="inline-code">_authorize(action, auth)</code>. It returns
              which roots signed; decide whether that set is enough.
            </li>
            <li>
              <span className="mr-1 font-mono text-[0.75rem] text-idle">3</span> Charge any value with <code className="inline-code">_charge(signers, amount)</code>.
              Single-root commitments are bounded; dual ones are not.
            </li>
          </ol>
          <p className="text-[0.92rem] text-muted">
            Stamp anything that takes effect later with <code className="inline-code">epoch</code> and check it with{" "}
            <code className="inline-code">_isEstablished</code>: an incident then voids it if it had not matured.
          </p>
        </SectionHead>
        <div className="min-w-0 space-y-3">
          <CodeBlock title="src/Treasury.sol · compiles in a fresh forge init project">{docs.integration}</CodeBlock>
          <div className="flex flex-wrap gap-x-6 gap-y-2 pt-1">
            <Source path="docs/integration.md" label="integration guide" />
            <Source path="contracts/evm/src/examples/BedrockVault.sol" label="BedrockVault.sol" />
            <Source path="contracts/evm/src/examples/BedrockDirectory.sol" label="BedrockDirectory.sol" />
          </div>
        </div>
      </section>

      <section className="mt-24 grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
        <SectionHead index="02" kicker="Bedrock Check" title="Check what your deployment establishes.">
          <p>
            <code className="inline-code">bedrock-continuity report</code> reads one contract and says, property by property, whether it was read from the
            contract, recognized from its code, shown by evidence you supply, unknown, or unsupported. It never scores.
          </p>
          <p className="text-[0.95rem] text-muted">
            Recognition means the runtime code is an unmodified build of the published source, immutables aside. A contract that inherits BedrockCore with
            its own functions gets its state read and its semantics marked unknown: whether every value path goes through{" "}
            <code className="inline-code">_authorize</code> cannot be read from the chain.
          </p>
        </SectionHead>
        <div className="min-w-0">
          <CodeBlock small title="report 0x4b55…10a1da --evidence g4-exposure-response.json · block 11,150,554 · hashes shortened">{`READ         interface             bedrock-core/0.1.0
RECOGNIZED   code                  unmodified BedrockVault
READ         mode                  Normal, epoch 1
READ         primary authority     verifier 0xef94…bb58, key hash 0xc92c…3774
RECOGNIZED   primary family        ML-DSA-87 through QoreChain's pqcVerify
READ         recovery authority    key hash 0x1a7f…2d33, next leaf 2
RECOGNIZED   recovery family       LMS (RFC 8554), verified in the contract's own code
RECOGNIZED   family diversity      lattice primary, hash-based recovery
READ         exposure policy       0.02 QOR per 180s, cap 0.05 QOR
READ         remaining allowance   primary 0.02 QOR, recovery 0.02 QOR
EVIDENCE     evidence …response    6 of 6 recorded transactions match their receipts
UNSUPPORTED  hash family fails     not provided
UNSUPPORTED  stolen recovery key   not provided`}</CodeBlock>
          <p className="mt-3 text-[0.85rem] text-muted">
            The capped exposure vault on diana after its owner&rsquo;s response. Tested on the live vaults, on a baseline contract (a single <code className="inline-code">unknown</code>),
            on an address without code, and on a fresh local deployment.
          </p>
        </div>
      </section>

      <section className="mt-24">
        <SectionHead index="03" kicker="Authorizing an action" title="The recovery key never touches a networked machine.">
          <p>Every privileged call is an operation that becomes a plain JSON instruction. Each step is a separate command, so each can run where it belongs.</p>
        </SectionHead>
        <ol className="mt-12 grid grid-cols-1 gap-x-8 gap-y-10 md:grid-cols-4">
          {FLOW.map((f, i) => (
            <li key={f.step} className="flex flex-col border-t border-rule pt-5">
              <p className="font-mono text-[0.7rem] text-idle">
                {i + 1} · {f.where}
              </p>
              <h3 className="mt-2 text-[1.2rem]">{f.step}</h3>
              <p className="mt-2 text-[0.9rem] leading-relaxed text-muted">{f.body}</p>
            </li>
          ))}
        </ol>
        <div className="mt-10">
          <CodeBlock title="the four steps">{FLOW.map((f, i) => `# ${i + 1} ${f.step} · ${f.where}\n${f.cmd}`).join("\n")}</CodeBlock>
        </div>
        <p className="mt-8 text-[0.88rem] text-muted">
          The primary root signs the same digest with <code className="inline-code">@qorechain/sdk</code>&rsquo;s <code className="inline-code">pqcSign</code>, using
          the key registered in x/pqc. On QoreChain the submitting account needs an open EVM window.
        </p>
      </section>

      <section className="mt-24">
        <SectionHead id="assumptions" index="04" kicker="Assumptions" title="Rules that keep the guarantee intact." />
        <ul className="mt-10 grid grid-cols-1 gap-x-10 gap-y-7 md:grid-cols-2">
          {RULES.map(([t, b]) => (
            <li key={t} className="border-t border-rule pt-4">
              <p className="font-medium text-ink">{t}</p>
              <p className="mt-1 text-[0.93rem] leading-relaxed text-muted">{b}</p>
            </li>
          ))}
        </ul>
        <div className="mt-8 flex flex-wrap gap-x-6 gap-y-2">
          <Source path="docs/guarantees.md" />
          <Source path="docs/threat-model.md" />
          <Source path="docs/signer-state.md" />
          <Source path="docs/AUDIT.md" />
          <Source path="docs/paper.md" label="the paper" />
        </div>
      </section>

      <section className="mt-24">
        <Kicker>Reference</Kicker>
        <div className="mt-5">
          <Disclose summary="SDK: typed reads, errors by name">
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-[1.2fr_0.8fr]">
              <CodeBlock title="read a contract · typescript">{`import { createPublicClient, http } from "viem";
import { createVault, diana } from "bedrock-continuity";

const client = createPublicClient({ chain: diana, transport: http() });
const vault = createVault({ client, address: "${deployment.vault}" });

const m = await vault.manifest();
m.mode;              // "Recovery"
m.primaryAvailable;  // what the primary may still commit alone
m.recoveryNextLeaf;  // the LMS leaf the contract accepts next

const r = await vault.submit(ins, sigs, relayerWallet);
// { ok: false, stage: "simulation", error: { name: "PrimaryUnavailable", … } }`}</CodeBlock>
              <div className="space-y-2 text-[0.92rem] text-muted">
                <p>Reads, digests, instructions, submission and event watching, all typed against the compiled ABI.</p>
                <p className="flex flex-col gap-1.5 pt-2">
                  <Source path="sdk/README.md" label="SDK reference" />
                  <Source path="sdk/test/local.test.ts" label="full cycle on anvil" />
                  <Ext href="https://www.npmjs.com/package/bedrock-continuity" className="font-mono text-[0.78rem]">
                    bedrock-continuity on npm
                  </Ext>
                </p>
              </div>
            </div>
          </Disclose>
          <Disclose summary="CLI: seven commands" meta={<span className="font-mono text-[0.72rem] text-muted">bedrock-continuity</span>}>
            <ul className="divide-y divide-rule-soft">
              {CLI.map(([cmd, note]) => (
                <li key={cmd} className="grid grid-cols-1 gap-x-6 gap-y-1 py-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                  <code className="font-mono text-[0.8rem] [overflow-wrap:anywhere] text-ink">{cmd}</code>
                  <span className="text-[0.88rem] text-muted">{note}</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-[0.85rem] text-muted">
              <code className="inline-code">--json</code> gives machine-readable output; <code className="inline-code">--rpc</code> selects another network.
            </p>
          </Disclose>
          <Disclose summary="Network: diana testnet">
            <dl className="max-w-2xl divide-y divide-rule-soft text-[0.9rem]">
              {(
                [
                  ["EVM chain id", <span key="c" className="num font-mono">{CHAIN_ID}</span>],
                  ["RPC", <code key="r" className="font-mono text-[0.82rem] break-all">{RPC}</code>],
                  ["Explorer", <Ext key="e" href={EXPLORER}>{EXPLORER.replace("https://", "")}</Ext>],
                  ["Drill vault", <Address key="v" address={deployment.vault} />],
                  ["ML-DSA-87 verifier", <Address key="m" address={deployment.mldsaVerifier} />],
                  ["LMS verifier", <Address key="l" address={deployment.lmsVerifier} />],
                  ["Drill vault policy", <span key="p" className="num">{qor(p.periodLimit)} QOR per {Number(p.periodLength) / 3600} h, cap {qor(p.cap)} QOR</span>],
                ] as [string, ReactNode][]
              ).map(([k, v]) => (
                <div key={k} className="grid grid-cols-[9.5rem_1fr] gap-4 py-2.5">
                  <dt className="text-muted">{k}</dt>
                  <dd className="min-w-0 text-ink-2">{v}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-4 flex flex-wrap gap-2">
              <Family family="mldsa">ML-DSA-87 via pqcVerify</Family>
              <Family family="lms">LMS · RFC 8554 · SHA-256</Family>
            </div>
          </Disclose>
          <Disclose summary="Rehearse before you depend on it">
            <p className="max-w-3xl text-[0.95rem] leading-relaxed text-ink-2">
              Rehearse with a throwaway keystore and test funds, never with the key that protects a deployment.
            </p>
            <div className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-2">
              <CodeBlock title="local · anvil, about 6 s">{`make sdk     # deploy, pay within budget, refuse beyond it,
             # LMS incident via the CLI, user withdraws after it`}</CodeBlock>
              <CodeBlock title="live · diana, operator accounts with open windows">{`cd tools
pnpm drill   # compromise, incident, recovery, preserved state
pnpm manifest check`}</CodeBlock>
            </div>
            <p className="mt-3 text-[0.85rem] text-muted">
              Each live run writes its hashes, gas and checks to <code className="inline-code">docs/results/</code>, where{" "}
              <code className="inline-code">make verify-live</code> and the{" "}
              <a href="/verify" className="link">
                verify page
              </a>{" "}
              re-read them.
            </p>
          </Disclose>
          <Disclose summary="Every part, and how to get it">
            <ul className="divide-y divide-rule-soft">
              {PARTS.map((x) => (
                <li key={x.name} className="grid grid-cols-1 gap-x-6 gap-y-1.5 py-3.5 md:grid-cols-[9rem_1fr_minmax(0,17rem)_8.5rem] md:items-baseline">
                  <span className="font-medium text-ink">{x.name}</span>
                  <span className="text-[0.9rem] text-muted">{x.what}</span>
                  <code className="font-mono text-[0.78rem] [overflow-wrap:anywhere] text-ink-2">{x.get}</code>
                  <span className="font-mono text-[0.68rem] tracking-[0.06em] text-muted uppercase md:text-right">{x.status}</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-[0.85rem] text-muted">
              <code className="inline-code">make sdk-registry</code> installs the published package from npm into an empty project outside the repository and
              uses the library, the CLI and the Solidity sources against diana, read-only; <code className="inline-code">make sdk-fresh</code> does the same
              with a build from source. Nobody outside this project uses Bedrock yet.
            </p>
          </Disclose>
        </div>
      </section>
    </div>
  );
}
