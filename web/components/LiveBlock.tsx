"use client";

import { useEffect, useState } from "react";
import { rpc } from "@/lib/chain";
import { int } from "@/lib/format";

/** The latest diana block, read from the visitor's browser. */
export function LiveBlock() {
  const [block, setBlock] = useState<number | null>(null);
  const [down, setDown] = useState(false);

  useEffect(() => {
    let alive = true;
    const tick = () =>
      rpc("eth_blockNumber")
        .then((h) => alive && (setBlock(Number(h)), setDown(false)))
        .catch(() => alive && setDown(true));
    tick();
    const id = setInterval(tick, 6000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  return (
    <span className="inline-flex items-center gap-2 font-mono text-[0.72rem] text-muted" title="Latest block on QoreChain's diana testnet, read from your browser">
      <span className={`h-1.5 w-1.5 rounded-full ${down ? "bg-idle" : "bg-ok"}`} aria-hidden="true" />
      <span>diana</span>
      <span className="num text-ink-2">
        {down ? "unreachable" : block === null ? "…" : `#${int(block)}`}
      </span>
    </span>
  );
}
