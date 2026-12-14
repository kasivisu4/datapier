// Chart mentions in a prompt: @"Average price by region", or @word when one word names one chart.
// The prompt stays plain text; mentions resolve to Tile ids. Pure: no DOM.

/** @guide prompts 10 Name a chart
 * Click a chart first, or type `@` and pick it from the list.
 */

export interface Mentionable {
  id: string;
  title: string;
}

export interface Mentions {
  /** Tile ids, in the order mentioned, without repeats. */
  ids: string[];
  /** The prompt without its mentions, for the fixed prompt rules ("top 10 @x" → "top 10"). */
  bare: string;
  /** Mentions that named no chart, or more than one. */
  unknown: string[];
}

/** `@"…"` (any title) or `@word` (letters, digits, _ and -). */
const MENTION = /@"([^"]+)"|@([\p{L}\p{N}_-]+)/gu;

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** The one chart a mention names: an exact title or id, else the only title containing it. */
export function resolveMention(name: string, charts: Mentionable[]): Mentionable | null {
  const n = norm(name);
  const exact = charts.filter((c) => norm(c.title) === n || c.id.toLowerCase() === n);
  if (exact.length === 1) return exact[0];
  const partial = charts.filter((c) => norm(c.title).includes(n));
  return partial.length === 1 ? partial[0] : null;
}

export function parseMentions(text: string, charts: Mentionable[]): Mentions {
  const ids: string[] = [];
  const unknown: string[] = [];
  const bare = text.replace(MENTION, (_, quoted: string | undefined, word: string | undefined) => {
    const name = quoted ?? word ?? '';
    const hit = resolveMention(name, charts);
    if (hit) {
      if (!ids.includes(hit.id)) ids.push(hit.id);
    } else {
      unknown.push(name);
    }
    return ' ';
  }).replace(/\s+/g, ' ').trim();
  return { ids, bare, unknown };
}

/** The mention being typed at the caret, if any: where it starts and what has been typed after "@". */
export function mentionAt(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const m = before.match(/(^|\s)@("?)([^"@]*)$/u);
  if (!m) return null;
  // An unquoted mention ends at the first space; a quoted one runs to its closing quote.
  if (!m[2] && /\s/.test(m[3])) return null;
  return { start: before.length - m[3].length - m[2].length - 1, query: m[3] };
}

/** The text with the mention at `start` (up to the caret) replaced by a quoted, complete one. */
export function completeMention(text: string, caret: number, start: number, title: string): { text: string; caret: number } {
  const insert = `@"${title}" `;
  const next = text.slice(0, start) + insert + text.slice(caret).replace(/^\S*/, '').replace(/^\s/, '');
  return { text: next, caret: start + insert.length };
}
