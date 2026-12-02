import type { Metadata } from "next";
import type { ReactNode } from "react";
import deployment from "@/data/deployment.json";
import drill from "@/data/drill.json";
import { UseVault } from "@/components/UseVault";
import { Address, Ext, PageHead, SectionHead, Source, SubNav } from "@/components/ui";
import { EXPERIENCE } from "@/lib/nav";
import { utc } from "@/lib/format";
import { CHAIN_ID, RPC, source } from "@/lib/site";

export const metadata: Metadata = {
  title: "Use the vault",
  description: "The drill vault's ML-DSA root is retired. Connect QoreX on diana and deposit, withdraw and claim test QOR anyway.",
};

const STEPS: { id?: string; title: string; body: ReactNode }[] = [
  {
    id: "qorex-testnet",
    title: "QoreX on testnet (diana)",
    body: (
      <>
        <p>
          QoreX connects to QoreChain mainnet by default, and this vault is on the diana testnet. A page cannot change QoreX&rsquo;s network; only QoreX
          can.
        </p>
        <ol className="mt-3 list-decimal space-y-1.5 pl-5 marker:font-mono marker:text-[0.75rem] marker:text-idle">
          <li>
            In the QoreX extension, tap the version number at the bottom of the popup seven times. A{" "}
            <span className="text-ink-2">Developer mode</span> section appears.
          </li>
          <li>
            Tap <span className="text-ink-2">Switch to testnet (diana)</span>. A TESTNET banner shows at the top. In the QoreX app, it is Settings, then{" "}
            <span className="text-ink-2">Use testnet (developers)</span>.
          </li>
          <li>
            Come back here and press <span className="text-ink-2">Connect QoreX</span>. Your address and balance appear; if QoreX is still on another
            network, this page says so.
          </li>
        </ol>
        <p className="mt-3 font-mono text-[0.75rem] text-idle">
          diana EVM · chain {CHAIN_ID} (0x{CHAIN_ID.toString(16)}) · {RPC}
        </p>
        <p className="mt-2 text-[0.85rem]">
          <Ext href="https://docs.qorechain.io/qorex/developer-mode">QoreX developer mode</Ext>
        </p>
      </>
    ),
  },
  {
    id: "qorex-account",
    title: "QoreX's Ethereum account in use",
    body: (
      <>
        <p>
          QoreX sends EVM transactions only from an Ethereum (coin 60) account, which comes from the same recovery phrase. While your first QoreX account
          is in use, QoreX refuses them before anything is signed.
        </p>
        <p className="mt-2">
          In QoreX, open <span className="text-ink-2">Wallets</span> and press <span className="text-ink-2">Use Ethereum account</span>; if none is
          listed, add one with <span className="text-ink-2">Add an Ethereum account (coin 60)</span>. Send it some test QOR from your first account, then
          connect here.
        </p>
      </>
    ),
  },
  {
    title: "Some test QOR",
    body: "From the QoreChain faucet. A deposit of 0.01 QOR and three transactions cost well under a single claim.",
  },
];

export default function UsePage() {
  return (
    <div className="shell">
      <SubNav items={EXPERIENCE} current="/use" />
      <PageHead kicker="Use it · diana testnet · QoreX" title="The daily key is retired. Deposits and withdrawals still work.">
        <p>
          This is the drill vault. Since the incident on {utc(drill.ranAt)} it has been in Recovery mode: its ML-DSA root can authorize nothing. Deposits,
          withdrawal requests and claims never needed either root, so they work as before. Try it with your own wallet and test QOR.
        </p>
      </PageHead>

      <UseVault vault={deployment.vault} delay={deployment.delays.withdrawal} />

      <section className="mt-20 grid gap-10 lg:grid-cols-[1fr_1.4fr] lg:items-start">
        <SectionHead kicker="Before you start" title="Three things to have ready.">
          <p>
            Each transaction is shown in QoreX for approval. Approving it opens the short-lived EVM window diana needs for the call; the page never sees a
            key.
          </p>
        </SectionHead>
        <ol className="panel divide-y divide-rule-soft overflow-hidden">
          {STEPS.map((s, i) => (
            <li key={s.title} id={s.id} className="grid scroll-mt-28 grid-cols-[2rem_1fr] gap-3 px-6 py-5 transition-colors duration-700 target:bg-raised">
              <span className="font-mono text-[0.75rem] text-idle">0{i + 1}</span>
              <div>
                <p className="text-[1rem] text-ink">{s.title}</p>
                <div className="mt-1 text-[0.9rem] leading-relaxed text-muted">{s.body}</div>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="mt-20 max-w-3xl">
        <SectionHead kicker="Why this matters" title="An incident is the vault's problem, not its users'.">
          <p>
            In Bedrock, user balances and withdrawal requests have no authority path at all, and anyone may complete a matured claim, which always pays
            its owner. A stolen or forgeable ML-DSA key can spend at most its budget from the treasury, and retiring it freezes nothing. The withdrawal delay is {deployment.delays.withdrawal / 60} minutes here so a
            demonstration fits in one sitting.
          </p>
        </SectionHead>
        <p className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 text-[0.9rem] text-muted">
          <span>
            Vault <Address address={deployment.vault} />
          </span>
          <Source path="contracts/evm/src/examples/BedrockVault.sol" />
          <Ext href={source("docs/integration.md")}>Use Bedrock in your own contract</Ext>
        </p>
      </section>
    </div>
  );
}
