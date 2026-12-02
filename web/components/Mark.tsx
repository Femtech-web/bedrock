/** The Bedrock mark: an application resting on two independent strata, over a fixed ground line. */
export function Mark({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <rect x="4" y="5" width="24" height="5" rx="1.2" fill="var(--ink-2)" />
      <rect x="4" y="12.5" width="24" height="5" rx="1.2" fill="var(--mldsa)" />
      <rect x="4" y="20" width="24" height="5" rx="1.2" fill="var(--lms)" />
      <rect x="2" y="27.5" width="28" height="2" rx="1" fill="var(--brand)" />
    </svg>
  );
}
