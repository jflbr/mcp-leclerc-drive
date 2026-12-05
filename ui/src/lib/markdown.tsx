import { Fragment, type ReactNode } from "react";

/**
 * A deliberately tiny Markdown renderer for the basic `Text` component:
 * `#`…`#####` headings, `**bold**`, `*italic*` and backslash escapes. It builds
 * React elements (never HTML strings), so agent-supplied text cannot inject
 * markup. Anything else is shown as plain text.
 */

const INLINE = /\\([\\`*_~[\]<>#])|\*\*([^*]+)\*\*|\*([^*]+)\*/g;

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let key = 0;
  for (const m of text.matchAll(INLINE)) {
    const at = m.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    if (m[1] !== undefined) out.push(m[1]);
    else if (m[2] !== undefined) out.push(<strong key={key++}>{m[2]}</strong>);
    else if (m[3] !== undefined) out.push(<em key={key++}>{m[3]}</em>);
    last = at + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ markdown }: { markdown: string }) {
  const lines = markdown.split("\n");
  return (
    <>
      {lines.map((line, i) => {
        const h = /^(#{1,5})\s+(.*)$/.exec(line);
        if (h) {
          const Tag = (`h${Math.min(h[1].length + 1, 6)}`) as "h2";
          return (
            <Tag key={i} className="md-heading">
              {inline(h[2])}
            </Tag>
          );
        }
        return (
          <Fragment key={i}>
            {i > 0 && lines[i - 1] !== "" && <br />}
            {inline(line)}
          </Fragment>
        );
      })}
    </>
  );
}
