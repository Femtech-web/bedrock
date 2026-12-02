"use client";

import { useEffect, useRef, useState } from "react";

const PHASES = [
  {
    label: "Normal",
    caption: "Two roots from independent families. The daily ML-DSA key signs routine payouts within a bounded budget; the LMS key stays offline.",
  },
  {
    label: "Compromise",
    caption: "A copy of the ML-DSA key is out. Its holder can spend, but only up to the exposure cap. Past the cap, every payout is refused.",
  },
  {
    label: "Incident",
    caption: "The hash-based root signs one incident, which anyone can submit. The epoch advances and everything the failed root left pending is void.",
  },
  {
    label: "Retirement",
    caption: "The ML-DSA root is retired: its signatures are refused before the verifier is called. The LMS root operates within its own budget.",
  },
  {
    label: "Rights intact",
    caption: "Users’ balances, withdrawal requests and matured obligations are intact, and paying them out needs no authority signature. Users withdraw as before.",
  },
];

const STEP_MS = 4600;
const BARS = [26, 18, 32, 22];

export function ContinuityHero() {
  const [phase, setPhase] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [visible, setVisible] = useState(true);
  const root = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) setPlaying(true);
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { threshold: 0.2 });
    if (root.current) io.observe(root.current);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!playing || !visible) return;
    const id = setTimeout(() => setPhase((p) => (p + 1) % PHASES.length), STEP_MS);
    return () => clearTimeout(id);
  }, [playing, visible, phase]);

  const compromised = phase >= 1 && phase <= 2;
  const retired = phase >= 3;
  const lmsActive = phase >= 2;
  const recovery = phase >= 2;
  const mldsa = retired ? "var(--idle)" : compromised ? "var(--loss)" : "var(--mldsa)";
  const lms = lmsActive ? "var(--lms)" : "var(--band-lms)";
  const spent = phase === 0 ? 0.28 : 1;
  const mldsaStatus = ["signs routine payouts", "copied · spending", "copied · capped", "retired", "retired"][phase];
  const lmsStatus = ["offline · dormant", "offline · dormant", "signs one incident", "operates within its budget", "operates within its budget"][phase];

  return (
    <figure ref={root} className="panel relative overflow-hidden p-4 sm:p-5" aria-labelledby="hero-figure-title">
      <div className="flex items-center justify-between gap-3">
        <p id="hero-figure-title" className="inline-flex items-center gap-2 rounded-full border border-rule px-2.5 py-1 font-mono text-[0.66rem] tracking-[0.12em] text-muted uppercase">
          <svg viewBox="0 0 12 12" className="h-3 w-3" aria-hidden="true">
            <rect x="1.5" y="1.5" width="9" height="9" rx="1.5" fill="none" stroke="currentColor" strokeDasharray="2 1.6" />
          </svg>
          Illustration · not live data
        </p>
        <button
          type="button"
          onClick={() => setPlaying((p) => !p)}
          className="inline-flex items-center gap-1.5 rounded-md border border-rule px-2.5 py-1 font-mono text-[0.68rem] text-ink-2 transition-colors hover:border-brand/60 hover:text-ink"
          aria-label={playing ? "Pause the illustration" : "Play the illustration"}
        >
          <svg viewBox="0 0 12 12" className="h-3 w-3" aria-hidden="true">
            {playing ? <path d="M3.5 2.5v7M8.5 2.5v7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /> : <path d="M3.5 2.2 9.5 6l-6 3.8z" fill="currentColor" />}
          </svg>
          {playing ? "Pause" : "Play"}
        </button>
      </div>

      <svg viewBox="0 0 400 340" className="mt-3 block w-full font-mono" role="img" aria-label={`Step ${phase + 1} of ${PHASES.length}, ${PHASES[phase].label}: ${PHASES[phase].caption}`}>
        <defs>
          <marker id="hx-up" viewBox="0 0 8 8" refX="4" refY="4" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M1.5 1 7 4 1.5 7" fill="none" stroke="var(--ok)" strokeWidth="1.3" />
          </marker>
        </defs>

        {/* strata */}
        <path d="M0 178 C 90 168, 170 190, 260 180 S 360 170, 400 176 L400 222 C 330 216, 250 230, 160 222 S 40 214, 0 220 Z" fill="var(--band-mldsa)" opacity="0.28" />
        <path d="M0 220 C 40 214, 70 222, 160 222 S 330 216, 400 222 L400 252 C 320 246, 230 258, 140 252 S 30 246, 0 250 Z" fill="var(--strata-2)" opacity="0.55" />
        <path d="M0 250 C 30 246, 60 252, 140 252 S 320 246, 400 252 L400 300 C 300 294, 210 306, 120 300 S 30 296, 0 302 Z" fill="var(--band-lms)" className="hx" style={{ opacity: lmsActive ? 0.42 : 0.2 }} />
        <path d="M0 302 C 30 296, 50 300, 120 300 S 300 294, 400 300 L400 340 L0 340 Z" fill="var(--bedrock)" />
        <text x="200" y="324" textAnchor="middle" fontSize="10.5" letterSpacing="1.4" className="hx" style={{ fill: phase === 4 ? "var(--ok)" : "var(--idle)" }}>
          {phase === 4 ? "✓ " : ""}BALANCES · WITHDRAWALS · OBLIGATIONS
        </text>

        {/* withdrawals leaving the contract */}
        <g className="hx" style={{ opacity: phase === 4 ? 1 : 0 }}>
          {BARS.map((_, i) => (
            <line key={i} x1={65 + i * 26} y1="31" x2={65 + i * 26} y2="9" stroke="var(--ok)" strokeWidth="1.4" markerEnd="url(#hx-up)" />
          ))}
          <text x="164" y="22" fontSize="11" fill="var(--ok)">users withdraw</text>
        </g>

        {/* the contract */}
        <rect x="40" y="34" width="320" height="104" rx="7" fill="var(--sunk)" className="hx" style={{ stroke: recovery ? "var(--lms)" : "var(--rule)" }} strokeWidth="1" />
        <text x="56" y="54" fontSize="10.5" letterSpacing="1.4" fill="var(--muted)">BEDROCK CONTRACT</text>
        <text x="344" y="54" textAnchor="end" fontSize="10.5" letterSpacing="1" className="hx" style={{ fill: recovery ? "var(--lms)" : "var(--ink-2)" }}>
          {recovery ? "RECOVERY · EPOCH 1" : "NORMAL · EPOCH 0"}
        </text>
        <text x="56" y="76" fontSize="10.5" fill="var(--muted)">users&rsquo; balances</text>
        {BARS.map((h, i) => (
          <rect key={i} x={56 + i * 26} y={124 - h} width="18" height={h} rx="2" className="hx" style={{ fill: phase === 4 ? "var(--ok)" : "var(--ink-2)", opacity: phase === 4 ? 0.9 : 0.45 }} />
        ))}

        <text x="308" y="72" textAnchor="middle" fontSize="10.5" fill="var(--muted)">exposure</text>
        <rect x="300" y="82" width="16" height="42" rx="2" fill="var(--loss-soft)" stroke="var(--rule)" />
        <rect
          x="300"
          y="82"
          width="16"
          height="42"
          rx="2"
          className="hx hx-meter"
          style={{ transform: `scaleY(${spent})`, fill: phase === 0 ? "var(--mldsa)" : retired ? "var(--idle)" : "var(--loss)", opacity: 0.85 }}
        />
        <line x1="292" y1="82" x2="324" y2="82" stroke="var(--ink-2)" strokeWidth="1" />
        <text x="328" y="85" fontSize="10" fill="var(--ink-2)">cap</text>
        <text x="288" y="112" textAnchor="end" fontSize="10" className="hx" style={{ fill: "var(--loss)", opacity: phase === 1 || phase === 2 ? 1 : 0 }}>
          refused
        </text>
        <text x="288" y="123" textAnchor="end" fontSize="10" className="hx" style={{ fill: "var(--loss)", opacity: phase === 1 || phase === 2 ? 1 : 0 }}>
          past it
        </text>

        {/* ML-DSA root */}
        <line x1="110" y1="179" x2="110" y2="138" strokeWidth="1.6" className={`hx ${retired ? "" : "hx-flow"}`} style={{ stroke: mldsa, opacity: retired ? 0.18 : 0.9 }} />
        <g className="hx" style={{ opacity: retired ? 1 : 0 }}>
          <path d="M103 152l14 14M117 152l-14 14" stroke="var(--loss)" strokeWidth="1.6" strokeLinecap="round" />
        </g>
        <circle cx="110" cy="196" r="17" fill="var(--paper)" className="hx" style={{ stroke: mldsa }} strokeWidth="1.4" />
        {[-6, 0, 6].flatMap((dy) => [-6, 0, 6].map((dx) => <circle key={`${dx}${dy}`} cx={110 + dx} cy={196 + dy} r="1.6" className="hx" style={{ fill: mldsa }} />))}
        <text x="136" y="193" fontSize="12" fill="var(--ink)">ML-DSA-87</text>
        <text x="136" y="207" fontSize="10.5" className="hx" style={{ fill: compromised ? "var(--loss)" : "var(--muted)" }}>
          {mldsaStatus}
        </text>

        {/* LMS root */}
        <line x1="290" y1="255" x2="290" y2="138" strokeWidth="1.6" strokeDasharray={lmsActive ? undefined : "3 5"} className={`hx ${lmsActive ? "hx-flow" : ""}`} style={{ stroke: lms, opacity: lmsActive ? 0.95 : 0.6 }} />
        <circle cx="290" cy="138" r="5" fill="none" stroke="var(--lms)" className={phase === 2 ? "hx-ripple" : ""} style={{ opacity: 0 }} />
        <g className="hx" style={{ opacity: phase === 2 ? 1 : 0 }}>
          <text x="298" y="164" fontSize="10.5" fill="var(--lms)">incident</text>
          <text x="298" y="177" fontSize="10.5" fill="var(--lms)">epoch + 1</text>
        </g>
        <rect x="273" y="255" width="34" height="34" rx="5" fill="var(--paper)" className="hx" style={{ stroke: lms }} strokeWidth="1.4" />
        <path d="M290 262v5M290 267l-8 6M290 267l8 6M282 273l-4 6M282 273l4 6M298 273l-4 6M298 273l4 6" fill="none" className="hx" style={{ stroke: lms }} strokeWidth="1.2" strokeLinecap="round" />
        <text x="262" y="268" textAnchor="end" fontSize="12" fill="var(--ink)">LMS · RFC 8554</text>
        <text x="262" y="282" textAnchor="end" fontSize="10.5" className="hx" style={{ fill: lmsActive ? "var(--lms)" : "var(--muted)" }}>
          {lmsStatus}
        </text>
      </svg>

      <ol className="mt-3 grid grid-cols-5 gap-1.5" aria-label="Steps">
        {PHASES.map((p, i) => (
          <li key={p.label}>
            <button
              type="button"
              onClick={() => {
                setPhase(i);
                setPlaying(false);
              }}
              aria-current={phase === i ? "step" : undefined}
              className={`group block w-full text-left font-mono text-[0.62rem] leading-tight sm:text-[0.68rem] ${phase === i ? "text-ink" : "text-muted hover:text-ink-2"}`}
            >
              <span className="relative block h-[3px] overflow-hidden rounded-full bg-rule">
                <span
                  key={`${phase}-${playing}-${visible}`}
                  className={`absolute inset-y-0 left-0 rounded-full ${i < phase ? "w-full bg-ink-2/50" : phase === i ? (playing && visible ? "hx-progress bg-brand" : "w-full bg-brand") : "w-0"}`}
                  style={phase === i && playing ? { animationDuration: `${STEP_MS}ms` } : undefined}
                />
              </span>
              <span className="mt-1.5 block">
                <span className="text-idle">0{i + 1}</span> <span className="hidden sm:inline">{p.label}</span>
              </span>
            </button>
          </li>
        ))}
      </ol>
      <p className="mt-3 min-h-[4.2em] text-[0.88rem] leading-relaxed text-ink-2" aria-live="polite">
        <span className="font-medium text-ink sm:hidden">{PHASES[phase].label}. </span>
        {PHASES[phase].caption}
      </p>
      <figcaption className="mt-2 border-t border-rule-soft pt-3 text-[0.8rem] text-muted">
        The same sequence ran for real on diana testnet.{" "}
        <a href="/drill" className="link text-ink-2">
          The recorded drill
        </a>{" "}
        ·{" "}
        <a href="/challenge" className="link text-ink-2">
          the open challenge
        </a>
      </figcaption>
    </figure>
  );
}
