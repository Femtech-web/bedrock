/** The Bedrock mark: an application resting on two independent strata. */
export function Mark({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <rect x="3" y="5" width="26" height="5" rx="2.5" fill="var(--strata-2)" />
      <rect x="3" y="12.5" width="26" height="5" rx="2.5" fill="var(--band-mldsa)" />
      <rect x="3" y="20" width="26" height="5" rx="2.5" fill="var(--band-lms)" />
      <rect x="3" y="27" width="26" height="2.5" rx="1.25" fill="var(--ink)" />
    </svg>
  );
}
