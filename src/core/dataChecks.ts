// Checks that need to know nothing about a field, and how a check names the rows that didn't pass. Pure: no DOM, no I/O.
import { readable } from './number';
import { kindOf, quoteIdent as q, RAW_TABLE, type CheckSpec, type DomainPack } from './pack';
import type { Brief, ColumnProfile, DatasetProfile } from './types';

/** How many rows a check names as examples. */
export const EXAMPLES = 5;

/** The words in a column's name: "firstResponseMins" and "first_response_mins" have the same ones. */
export const wordsIn = (name: string) => name.replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z\d]+/).filter(Boolean);
/** What is normally zero or more: money taken or spent, how many, how long, how big. */
const AMOUNT = new Set(('amount amt revenue sales price cost costs fee fees mrr arr income spend spent salary wage wages total subtotal paid payment '
  + 'duration latency elapsed age ms sec secs second seconds min mins minute minutes hour hours hr hrs day days '
  + 'count cnt qty quantity seats seat units users visits clicks views orders size length width height weight distance bytes').split(' '));
/** What goes both ways, whatever else its name says: "cost_change", "net_revenue". */
const SIGNED = new Set('change delta diff difference net profit loss margin growth balance variance var gain adjustment adj offset refund refunds credit drift deviation error vs yoy mom qoq return returns pnl temperature temp lat lon lng latitude longitude z zscore score'.split(' '));
/** "min" is a time at the end of a name, and the lowest of something at the start: "min_temp". */
export const normallyPositive = (name: string) => {
  const words = wordsIn(name);
  return !words.some((w) => SIGNED.has(w)) && words.some((w, i) => AMOUNT.has(w) && (w !== 'min' || i === words.length - 1));
};

/** From this share of its values on, a column goes both ways, whatever it is called. */
const SIGNED_SHARE = 0.1;

const short = (v: unknown) => { const t = String(v); return t.length > 40 ? `${t.slice(0, 40)}…` : t; };
/** The column that says which row it is: an ID, or else the first text. */
function keyOf(row: Record<string, unknown>): string | undefined {
  const names = Object.keys(row).filter((c) => ['string', 'number', 'bigint'].includes(typeof row[c]));
  return names.find((c) => wordsIn(c).at(-1) === 'id') ?? names.find((c) => typeof row[c] === 'string');
}
/** Which rows: "order_id A-7, A-9". */
export function namesOf(rows: Record<string, unknown>[], key = rows[0] && keyOf(rows[0])): string {
  return key ? `${key} ${rows.map((r) => short(r[key] ?? 'empty')).join(', ')}` : '';
}
/** A column's values in them, and which row each is: "-20.5 (order_id A-7)". */
export function valuesOf(rows: Record<string, unknown>[], column: string): string {
  const key = rows[0] && keyOf(Object.fromEntries(Object.entries(rows[0]).filter(([c]) => c !== column)));
  return rows.map((r) => `${r[column] == null ? 'empty' : readable(Number(r[column]))}${key ? ` (${key} ${short(r[key] ?? 'empty')})` : ''}`).join(', ');
}

/** One for each amount, count or duration that has a negative value: a few of them are worth a look, many are how the column is. */
function negatives(columns: ColumnProfile[], known: ReadonlySet<string | undefined>): CheckSpec[] {
  return columns.filter((c) => kindOf(c.type) === 'number' && normallyPositive(c.name) && !known.has(c.name) && !(c.min != null && Number(c.min) >= 0)).map(({ name }) => ({
    id: `negative:${name}`, label: `No unexpected negative values in ${name}`,
    sql: `SELECT count(*) FILTER (WHERE ${q(name)} < 0) AS below, count(${q(name)}) AS filled FROM ${RAW_TABLE}`,
    evaluate: (r) => {
      const below = Number(r.below ?? 0), filled = Number(r.filled ?? 0);
      if (!below) return { status: 'passed', detail: 'None is below zero.' };
      if (below / filled >= SIGNED_SHARE) return { status: 'passed', detail: `${readable(below)} of ${readable(filled)} values are below zero, so it seems to go both ways.` };
      return { status: 'warning', detail: `${readable(below)} of ${readable(filled)} values ${below === 1 ? 'is' : 'are'} below zero. They may be corrections or mistakes, and they lower its totals and averages.` };
    },
    rows: { sql: `SELECT *\nFROM ${RAW_TABLE}\nWHERE ${q(name)} < 0\nORDER BY ${q(name)}`, say: (rows) => valuesOf(rows, name) },
  }));
}

/** Every check of the data that is open: the pack's, and the ones for any table. */
export function checksOf(pack: DomainPack, brief: Brief, profile: DatasetProfile | null): CheckSpec[] {
  const own = pack.checks(brief);
  return [...own, ...negatives(profile?.columns ?? [], new Set(own.map((c) => c.looksBelowZero)))];
}
