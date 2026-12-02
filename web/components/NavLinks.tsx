"use client";

import { usePathname } from "next/navigation";
import { NAV } from "@/lib/nav";

export function NavLinks() {
  const path = usePathname().replace(/\/$/, "");
  return (
    <ul className="-mx-2 flex items-center md:mx-0 md:gap-1">
      {NAV.map((n) => {
        const active = path === n.href;
        return (
          <li key={n.href}>
            <a
              href={n.href}
              aria-current={active ? "page" : undefined}
              className={`block rounded-full px-2 py-1.5 text-[0.85rem] whitespace-nowrap transition-colors md:px-3 md:text-[0.9rem] ${active ? "bg-ink text-paper" : "text-ink-2 hover:bg-sunk hover:text-ink"}`}
            >
              {n.label}
            </a>
          </li>
        );
      })}
    </ul>
  );
}
