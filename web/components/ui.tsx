import type { ReactNode } from "react";
import { short } from "@/lib/format";
import { addressUrl, source, txUrl } from "@/lib/site";

export function Kicker({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <p className={`kicker ${className}`}>{children}</p>;
}

export function SectionHead({ index, kicker, title, children, id }: { index?: string; kicker: string; title: ReactNode; children?: ReactNode; id?: string }) {
  return (
    <header id={id} className="max-w-3xl">
      <Kicker>
        {index && <span className="text-lms">{index}</span>}
        {index && <span className="mx-2 text-rule">/</span>}
        {kicker}
      </Kicker>
      <h2 className="mt-3 text-[2rem] leading-[1.12] sm:text-[2.5rem]">{title}</h2>
      {children && <div className="mt-4 text-[1.06rem] leading-relaxed text-ink-2">{children}</div>}
    </header>
  );
}

export function PageHead({ kicker, title, children }: { kicker: string; title: ReactNode; children?: ReactNode }) {
  return (
    <header className="max-w-3xl pt-14 pb-10 sm:pt-20">
      <Kicker className="rise">{kicker}</Kicker>
      <h1 className="rise mt-4 text-[2.5rem] leading-[1.06] sm:text-[3.4rem]" style={{ ["--d" as string]: "60ms" }}>
        {title}
      </h1>
      {children && (
        <div className="rise mt-6 text-[1.1rem] leading-relaxed text-ink-2" style={{ ["--d" as string]: "120ms" }}>
          {children}
        </div>
      )}
    </header>
  );
}

const ARROW = (
  <svg aria-hidden="true" viewBox="0 0 12 12" className="inline h-[0.7em] w-[0.7em] translate-y-[-0.05em]">
    <path d="M3.5 2.5h6v6M9.5 2.5 2.5 9.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
  </svg>
);

export function Ext({ href, children, className = "" }: { href: string; children: ReactNode; className?: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={`link ${className}`}>
      {children}
      <span className="ml-0.5 text-muted">{ARROW}</span>
    </a>
  );
}

/** A link to a file in the repository, shown as its path. */
export function Source({ path, label, className = "" }: { path: string; label?: string; className?: string }) {
  return (
    <a href={source(path)} target="_blank" rel="noreferrer" className={`group inline-flex items-baseline gap-1 font-mono text-[0.78rem] text-muted hover:text-ink ${className}`}>
      <span className="link">{label ?? path}</span>
      <span className="opacity-60 group-hover:opacity-100">{ARROW}</span>
    </a>
  );
}

export function Tx({ hash, className = "" }: { hash: string; className?: string }) {
  return (
    <a href={txUrl(hash)} target="_blank" rel="noreferrer" title={hash} className={`link font-mono text-[0.84rem] ${className}`}>
      {hash.slice(0, 10)}…
    </a>
  );
}

export function Address({ address, full = false, className = "" }: { address: string; full?: boolean; className?: string }) {
  return (
    <a href={addressUrl(address)} target="_blank" rel="noreferrer" title={address} className={`link font-mono text-[0.84rem] ${full ? "break-all" : ""} ${className}`}>
      {full ? address : short(address)}
    </a>
  );
}

export function Family({ family, children }: { family: "mldsa" | "lms"; children?: ReactNode }) {
  const cls = family === "mldsa" ? "bg-mldsa-soft text-mldsa" : "bg-lms-soft text-lms";
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[0.72rem] tracking-wide whitespace-nowrap ${cls}`}>
      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${family === "mldsa" ? "bg-mldsa" : "bg-lms"}`} />
      {children ?? (family === "mldsa" ? "ML-DSA-87" : "LMS")}
    </span>
  );
}

export function Pass({ ok, label }: { ok: boolean; label?: string }) {
  return (
    <span className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${ok ? "bg-ok-soft text-ok" : "bg-loss-soft text-loss"}`} role="img" aria-label={label ?? (ok ? "pass" : "fail")}>
      <svg viewBox="0 0 12 12" className="h-3 w-3" aria-hidden="true">
        {ok ? <path d="M2.5 6.3 5 8.6l4.6-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /> : <path d="M3 3l6 6M9 3 3 9" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />}
      </svg>
    </span>
  );
}

export function Button({ href, children, variant = "solid" }: { href: string; children: ReactNode; variant?: "solid" | "ghost" }) {
  const cls =
    variant === "solid"
      ? "bg-ink text-paper hover:bg-ink-2"
      : "border border-rule bg-card/60 text-ink hover:border-ink-2";
  return (
    <a href={href} className={`inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-[0.95rem] font-medium transition-colors ${cls}`}>
      {children}
      <span aria-hidden="true">→</span>
    </a>
  );
}

export function Command({ children, note }: { children: string; note?: string }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-t border-rule-soft py-3 first:border-t-0">
      <code className="font-mono text-[0.88rem] text-ink">
        <span className="select-none text-idle">$ </span>
        {children}
      </code>
      {note && <span className="text-[0.9rem] text-muted">{note}</span>}
    </div>
  );
}
