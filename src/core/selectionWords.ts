// Words for what is on screen: what a click or drag selected, and how a headline number compares with all rows.
// Pure: they read SQL text and values, and decide nothing about what the dashboard shows.
import { readable } from './number';

/** A column named in a predicate, written for reading: its first quoted name, with underscores as spaces. */
export function columnIn(sql: string): string | null {
  const m = /"((?:[^"]|"")+)"/.exec(sql);
  return m ? m[1].replaceAll('""', '"').replaceAll('_', ' ') : null;
}

const isDate = (v: unknown): v is Date => v instanceof Date && !Number.isNaN(v.getTime());

/** A selected value as text. Dates at midnight on the 1st read as months, other dates as days. */
export function valueWords(v: unknown): string {
  if (isDate(v)) {
    const monthly = v.getUTCDate() === 1 && v.getUTCHours() === 0 && v.getUTCMinutes() === 0;
    return v.toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', year: 'numeric', ...(monthly ? {} : { day: 'numeric' }) });
  }
  if (typeof v === 'number') return readable(v);
  if (v == null) return 'no value';
  return String(v);
}

/**
 * One part of a selection in words: "region North, South" for picked values, "price 10 to 15" for a range.
 * `value` is the clause's value: a range is two ends, picked values are rows of one value each.
 */
export function clauseWords(sql: string, value: unknown): string {
  const col = columnIn(sql);
  const name = col ? `${col} ` : '';
  if (Array.isArray(value) && value.length === 2 && !Array.isArray(value[0]) && (typeof value[0] === 'number' || isDate(value[0]))) {
    const [a, b] = value[0] <= value[1] ? value : [value[1], value[0]];
    return `${name}${valueWords(a)} to ${valueWords(b)}`;
  }
  if (Array.isArray(value)) {
    const picked = value.map((row) => valueWords(Array.isArray(row) ? row[0] : row));
    const shown = picked.length > 4 ? [...picked.slice(0, 3), `${picked.length - 3} more`] : picked;
    return `${name}${shown.join(', ')}`;
  }
  return col ? `${col} selected` : 'a selection';
}

/** Whether a headline number is a total of rows (a count or a sum), so a part of the rows has a share of it. */
export const isTotal = (sql: string) => /^\s*(count|sum)\s*\((?:[^()]|\([^()]*\))*\)\s*$/i.test(sql);

/**
 * How a headline number under a selection compares with all rows: a total as its share of the whole, anything else
 * (a rate, an average) as how far it moved. Null with no selection, or when either side has no value.
 */
export function kpiContext(sql: string, now: number | null, all: number | null): { share: number } | { change: number } | null {
  if (now == null || all == null || !Number.isFinite(now) || !Number.isFinite(all)) return null;
  if (isTotal(sql)) return all === 0 ? null : { share: (100 * now) / all };
  return { change: now - all };
}
