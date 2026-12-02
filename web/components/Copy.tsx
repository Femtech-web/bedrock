"use client";

import { useState } from "react";

export function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1600);
        } catch {}
      }}
      className="shrink-0 font-mono text-[0.66rem] tracking-[0.08em] text-muted uppercase hover:text-ink"
    >
      {done ? "Copied" : "Copy"}
      <span className="sr-only"> to clipboard</span>
    </button>
  );
}
