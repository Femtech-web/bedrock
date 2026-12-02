"use client";

import { usePathname } from "next/navigation";
import { NAV } from "@/lib/nav";

export function NavLinks() {
  const path = usePathname().replace(/\/$/, "");
  return (
    <ul className="-mx-2 flex items-center lg:mx-0 lg:gap-1">
      {NAV.map((n) => {
        const active = path === n.href;
        return (
          <li key={n.href}>
            <a
              href={n.href}
              aria-current={active ? "page" : undefined}
              className={`block rounded-full px-2 py-1.5 text-[0.85rem] whitespace-nowrap transition-colors lg:px-3 lg:text-[0.9rem] ${active ? "bg-raised text-ink shadow-[inset_0_-1px_0_var(--brand)]" : "text-ink-2 hover:bg-sunk hover:text-ink"}`}
            >
              {"short" in n ? (
                <>
                  <span className="lg:hidden">{n.short}</span>
                  <span className="hidden lg:inline">{n.label}</span>
                </>
              ) : (
                n.label
              )}
            </a>
          </li>
        );
      })}
    </ul>
  );
}
