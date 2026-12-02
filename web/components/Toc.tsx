"use client";

import { useEffect, useState } from "react";

/** An on-this-page list that marks the section being read. */
export function Toc({ items }: { items: [string, string][] }) {
  const [active, setActive] = useState(items[0][0]);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      let current = items[0][0];
      const line = window.innerHeight * 0.35;
      for (const [id] of items) {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top <= line) current = id;
      }
      setActive(current);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
    };
  }, [items]);

  return (
    <ol className="sticky top-28 space-y-2 border-l border-rule text-[0.88rem]">
      {items.map(([id, label]) => (
        <li key={id}>
          <a
            href={`#${id}`}
            aria-current={id === active ? "location" : undefined}
            className={`-ml-px block border-l pl-4 transition-colors ${id === active ? "border-brand text-ink" : "border-transparent text-muted hover:border-ink hover:text-ink"}`}
          >
            {label}
          </a>
        </li>
      ))}
    </ol>
  );
}
