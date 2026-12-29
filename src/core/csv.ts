// CSV as a spreadsheet may open it. A text that starts like a formula gets a ' in front, so opening a file never runs
// anything someone wrote into the data. Pure: no DOM, no I/O.

/** What a spreadsheet takes for the start of a formula. */
export const FORMULA_START = '^[=+\\-@\\t\\r]';

function field(v: unknown): string {
  if (v == null) return '';
  const text = v instanceof Date ? v.toISOString() : typeof v === 'string' && new RegExp(FORMULA_START).test(v) ? `'${v}` : String(v);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export const toCsv = (columns: readonly string[], rows: readonly Record<string, unknown>[]): string =>
  `${[columns.map(field), ...rows.map((r) => columns.map((c) => field(r[c])))].map((line) => line.join(',')).join('\r\n')}\r\n`;

/** A title as a file's name. */
export const fileNameOf = (title: string, ext: string) => `${title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'datapier'}.${ext}`;

/** Which of these columns a query names. */
export const namedIn = (sql: string, columns: Iterable<string>): string[] => {
  const text = sql.replace(/'(?:[^']|'')*'/g, "''");
  return [...columns].filter((c) => new RegExp(`(?<![\\p{L}\\p{N}_])${c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'iu').test(text));
};
