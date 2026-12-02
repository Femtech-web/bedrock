import type { ReactNode } from "react";

const TOKEN = /\[([^\]]+)\]\(([^)\s]+)\)|`([^`]+)`|\*\*(.+?)\*\*/g;

/** Renders the inline markdown the repository's docs use: links, `code` and **bold**. */
export function Md({ text }: { text: string }) {
  return <>{render(text)}</>;
}

function render(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(TOKEN)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const key = m.index;
    if (m[1] !== undefined) {
      const external = /^https?:/.test(m[2]);
      out.push(
        <a key={key} href={m[2]} className="link" {...(external && { target: "_blank", rel: "noreferrer" })}>
          {render(m[1])}
        </a>,
      );
    } else if (m[3] !== undefined) {
      out.push(
        <code key={key} className="inline-code">
          {m[3]}
        </code>,
      );
    } else {
      out.push(
        <strong key={key} className="font-semibold text-ink">
          {render(m[4])}
        </strong>,
      );
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
