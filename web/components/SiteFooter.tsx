import { Mark } from "./Mark";
import { EXPERIENCE, RESEARCH } from "@/lib/nav";
import { COMMIT, REPO, source } from "@/lib/site";

const COLUMNS: { title: string; links: { href: string; label: string; external?: boolean }[] }[] = [
  { title: "Experience", links: [...EXPERIENCE, { href: "/use", label: "Bedrock Vault" }] },
  {
    title: "Verify",
    links: [
      { href: "/verify", label: "Check it in your browser" },
      { href: "/verify#review", label: "Security review" },
      { href: "/verify#limits", label: "Limits and open checks" },
    ],
  },
  {
    title: "Build",
    links: [
      { href: "/build", label: "Quickstart" },
      { href: "https://www.npmjs.com/package/bedrock-continuity", label: "SDK on npm", external: true },
      { href: REPO, label: "Source on GitHub", external: true },
    ],
  },
  {
    title: "Research",
    links: [
      ...RESEARCH,
      { href: source("docs/paper.md"), label: "Paper", external: true },
      { href: source("docs/threat-model.md"), label: "Threat model", external: true },
      { href: source("docs/AUDIT.md"), label: "Audit record", external: true },
    ],
  },
];

export function SiteFooter() {
  return (
    <footer className="mt-32 border-t border-rule-soft">
      <div className="shell grid grid-cols-2 gap-x-8 gap-y-10 py-14 md:grid-cols-[1.5fr_repeat(4,1fr)]">
        <div className="col-span-2 max-w-sm md:col-span-1">
          <div className="flex items-center gap-2.5">
            <Mark className="h-5 w-5" />
            <span className="font-display text-[1.05rem]">Bedrock</span>
          </div>
          <p className="mt-4 text-[0.88rem] leading-relaxed text-muted">
            Cryptographic continuity for QoreChain applications. Built for the Build Before Q-Day fest.
          </p>
          <p className="mt-3 text-[0.82rem] leading-relaxed text-idle">
            Testnet only. Key compromise is simulated by publishing keys; no cryptanalysis is claimed. Not audited: AI reviews and passing tests are
            recorded in the audit file, and neither is an audit.
          </p>
        </div>
        {COLUMNS.map((c) => (
          <nav key={c.title} aria-label={c.title}>
            <p className="text-[0.82rem] font-medium text-ink">{c.title}</p>
            <ul className="mt-3 space-y-2 text-[0.86rem]">
              {c.links.map((l) => (
                <li key={l.href}>
                  <a href={l.href} {...("external" in l && l.external ? { target: "_blank", rel: "noreferrer" } : {})} className="text-muted transition-colors hover:text-ink">
                    {l.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="border-t border-rule-soft">
        <div className="shell flex flex-wrap items-center justify-between gap-3 py-5 font-mono text-[0.7rem] text-idle">
          <span>Every result here is read from the repository&rsquo;s records at build time, or from diana in your browser.</span>
          <span>
            {COMMIT ? (
              <>
                built from{" "}
                <a href={`${REPO}/tree/${COMMIT}`} target="_blank" rel="noreferrer" className="link">
                  {COMMIT.slice(0, 7)}
                </a>
                {" · "}
              </>
            ) : null}
            MIT
          </span>
        </div>
      </div>
    </footer>
  );
}
