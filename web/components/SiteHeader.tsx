import { Mark } from "./Mark";
import { LiveBlock } from "./LiveBlock";
import { NavLinks } from "./NavLinks";
import { REPO } from "@/lib/site";

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-rule/80 bg-paper/85 backdrop-blur-md">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:rounded focus:bg-brand focus:px-3 focus:py-1 focus:text-paper">
        Skip to content
      </a>
      <div className="shell flex h-16 items-center gap-6">
        <a href="/" className="flex items-center gap-2.5" aria-label="Bedrock, home">
          <Mark />
          <span className="font-display text-[1.2rem] leading-none font-semibold tracking-[-0.01em] [font-stretch:112%]">Bedrock</span>
        </a>
        <nav aria-label="Main" className="hidden flex-1 lg:block">
          <NavLinks />
        </nav>
        <div className="ml-auto flex items-center gap-3">
          <LiveBlock />
          <a href={REPO} target="_blank" rel="noreferrer" className="hidden rounded-full p-1.5 text-ink-2 hover:bg-sunk hover:text-ink sm:block" aria-label="Source on GitHub">
            <svg viewBox="0 0 16 16" className="h-5 w-5" aria-hidden="true">
              <path
                fill="currentColor"
                d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"
              />
            </svg>
          </a>
        </div>
      </div>
      <nav aria-label="Main" className="shell overflow-x-auto pb-2.5 [scrollbar-width:none] [mask-image:linear-gradient(90deg,black_82%,transparent)] lg:hidden">
        <NavLinks />
      </nav>
    </header>
  );
}
