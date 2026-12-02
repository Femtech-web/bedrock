import { Mark } from "./Mark";
import { NAV } from "@/lib/nav";
import { COMMIT, REPO, source } from "@/lib/site";

const DOCS = [
  ["Guarantees", "docs/guarantees.md"],
  ["Threat model", "docs/threat-model.md"],
  ["Paper", "docs/paper.md"],
  ["Integration", "docs/integration.md"],
  ["Audit record", "docs/AUDIT.md"],
  ["Results", "docs/results/"],
];

export function SiteFooter() {
  return (
    <footer className="mt-28 border-t border-rule bg-sunk/60">
      <div className="shell grid gap-10 py-14 md:grid-cols-[1.4fr_1fr_1fr]">
        <div className="max-w-md">
          <div className="flex items-center gap-2.5">
            <Mark className="h-5 w-5" />
            <span className="font-display text-lg">Bedrock</span>
          </div>
          <p className="mt-4 text-[0.92rem] leading-relaxed text-muted">
            Application-level cryptographic continuity for QoreChain. Built for the Build Before Q-Day fest.
          </p>
          <p className="mt-4 text-[0.86rem] leading-relaxed text-muted">
            Testnet only. Key compromise is simulated by publishing keys; no cryptanalysis is claimed. Not audited: QCAI&rsquo;s AI review is
            recorded in the audit file, and neither it nor passing tests is an audit.
          </p>
        </div>
        <nav aria-label="Pages">
          <p className="kicker">Pages</p>
          <ul className="mt-4 space-y-2 text-[0.92rem]">
            <li>
              <a href="/" className="link">
                Overview
              </a>
            </li>
            {NAV.map((n) => (
              <li key={n.href}>
                <a href={n.href} className="link">
                  {n.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <nav aria-label="Documents">
          <p className="kicker">In the repository</p>
          <ul className="mt-4 space-y-2 text-[0.92rem]">
            {DOCS.map(([label, path]) => (
              <li key={path}>
                <a href={source(path)} target="_blank" rel="noreferrer" className="link">
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </div>
      <div className="border-t border-rule">
        <div className="shell flex flex-wrap items-center justify-between gap-3 py-5 font-mono text-[0.72rem] text-muted">
          <span>
            Every result on this site is read from the repository&rsquo;s records at build time, or from diana in your browser.
          </span>
          <span>
            {COMMIT ? (
              <>
                built from{" "}
                <a href={`${REPO}/tree/${COMMIT}`} target="_blank" rel="noreferrer" className="link">
                  {COMMIT.slice(0, 7)}
                </a>
              </>
            ) : null}
            {COMMIT ? " · " : ""}MIT
          </span>
        </div>
      </div>
    </footer>
  );
}
