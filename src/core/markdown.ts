// The little Markdown a text block or note takes: paragraphs, lists, tick boxes, bold, italic, code and links.
// It becomes data, never HTML, so nothing typed or written by a model can run. Pure.

export type Inline = { kind: 'text' | 'bold' | 'italic' | 'code'; text: string } | { kind: 'link'; text: string; href: string };
export type Block =
  | { kind: 'paragraph'; text: Inline[] }
  | { kind: 'heading'; text: Inline[] }
  | { kind: 'list'; ordered: boolean; items: { text: Inline[]; done?: boolean }[] };

const INLINE = /\*\*([^*\n]+)\*\*|\*([^*\s][^*\n]*)\*|(?<![\w_])_([^_\s][^_\n]*)_(?![\w_])|`([^`\n]+)`|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>)]*[^\s<>).,;:!?])/g;

export function inline(text: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > last) out.push({ kind: 'text', text: text.slice(last, m.index) });
    const [, bold, star, under, code, label, href, bare] = m;
    out.push(bold ? { kind: 'bold', text: bold } : star ?? under ? { kind: 'italic', text: star ?? under } : code ? { kind: 'code', text: code } : { kind: 'link', text: label ?? bare, href: href ?? bare });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ kind: 'text', text: text.slice(last) });
  return out;
}

export function markdown(source: string): Block[] {
  const out: Block[] = [];
  let open = false; // Whether the next plain line goes on with the paragraph before it.
  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trim();
    const item = /^(?:[-*•]|(\d+)[.)])\s+(?:\[([ xX])\]\s+)?(.+)$/.exec(line);
    const last = out.at(-1);
    if (!line) open = false;
    else if (item) {
      const [, number, tick, text] = item;
      const entry = { text: inline(text), ...(tick === undefined ? {} : { done: tick !== ' ' }) };
      if (last?.kind === 'list' && last.ordered === (number !== undefined)) last.items.push(entry);
      else out.push({ kind: 'list', ordered: number !== undefined, items: [entry] });
      open = false;
    } else if (/^#{1,6}\s+\S/.test(line)) {
      out.push({ kind: 'heading', text: inline(line.replace(/^#+\s+/, '')) });
      open = false;
    } else if (open && last?.kind === 'paragraph') last.text.push({ kind: 'text', text: '\n' }, ...inline(line));
    else { out.push({ kind: 'paragraph', text: inline(line) }); open = true; }
  }
  return out;
}

/** The words alone, for a title or a label. */
export const plainWords = (source: string) => markdown(source).flatMap((b) => (b.kind === 'list' ? b.items.flatMap((i) => i.text) : b.text)).map((i) => i.text).join(' ').replace(/\s+/g, ' ').trim();
