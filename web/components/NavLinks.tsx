"use client";

import { usePathname } from "next/navigation";
import { NAV } from "@/lib/nav";

export function NavLinks() {
  const path = usePathname().replace(/(\/index)?(\.html)?\/?$/, "");
  return (
    <ul className="-mx-2.5 flex items-center gap-0.5 md:mx-0">
      {NAV.map((n) => {
        const active = n.section.includes(path);
        return (
          <li key={n.href}>
            <a
              href={n.href}
              aria-current={active ? "page" : undefined}
              className={`relative block px-2.5 py-1.5 text-[0.9rem] whitespace-nowrap transition-colors md:px-3 ${active ? "text-ink" : "text-muted hover:text-ink"}`}
            >
              {n.label}
              <span aria-hidden="true" className={`absolute inset-x-2.5 -bottom-px h-px bg-brand md:inset-x-3 ${active ? "" : "opacity-0"}`} />
            </a>
          </li>
        );
      })}
    </ul>
  );
}
