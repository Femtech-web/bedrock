/** The cross-section band: the application's ground, the ML-DSA layer, and the LMS bedrock beneath it. */
export function Strata({ labels = true, className = "" }: { labels?: boolean; className?: string }) {
  const layers = [
    { d: "M0 40 C 260 22, 520 58, 800 40 S 1340 20, 1600 38 L1600 230 L0 230 Z", fill: "var(--strata-1)" },
    { d: "M0 78 C 300 62, 560 96, 860 78 S 1360 60, 1600 76 L1600 230 L0 230 Z", fill: "var(--band-mldsa)" },
    { d: "M0 128 C 280 114, 600 144, 900 126 S 1380 110, 1600 124 L1600 230 L0 230 Z", fill: "var(--strata-2)" },
    { d: "M0 160 C 320 148, 620 176, 940 160 S 1400 146, 1600 158 L1600 230 L0 230 Z", fill: "var(--band-lms)" },
    { d: "M0 206 C 300 196, 640 218, 980 204 S 1420 194, 1600 204 L1600 230 L0 230 Z", fill: "var(--bedrock)" },
  ];
  return (
    <div className={`relative w-full overflow-hidden ${className}`} aria-hidden="true">
      <svg viewBox="0 0 1600 230" preserveAspectRatio="none" className="block h-[150px] w-full sm:h-[200px]">
        {layers.map((l, i) => (
          <path key={i} d={l.d} fill={l.fill} className="strata-layer" style={{ ["--d" as string]: `${200 + i * 110}ms` }} />
        ))}
      </svg>
      {labels && (
        <div className="shell pointer-events-none absolute inset-0">
          <span className="absolute top-[46%] font-mono text-[0.68rem] tracking-[0.14em] text-on-dark/90 uppercase sm:top-[44%]">ML-DSA-87 · lattice · daily</span>
          <span className="absolute top-[78%] font-mono text-[0.68rem] tracking-[0.14em] text-on-dark/90 uppercase sm:top-[76%]">LMS · hash-based · recovery</span>
        </div>
      )}
    </div>
  );
}
