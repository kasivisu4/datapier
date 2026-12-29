// Checks that need to know nothing about a field, and how a check names the rows that didn't pass. Pure: no DOM, no I/O.
import { readable } from './number';
import { kindOf, quoteIdent as q, sourceOf, type CheckSpec, type DomainPack } from './pack';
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
function negatives(columns: ColumnProfile[], known: ReadonlySet<string | undefined>, from: string): CheckSpec[] {
  return columns.filter((c) => kindOf(c.type) === 'number' && normallyPositive(c.name) && !known.has(c.name) && !(c.min != null && Number(c.min) >= 0)).map(({ name }) => ({
    id: `negative:${name}`, label: `No unexpected negative values in ${name}`,
    sql: `SELECT count(*) FILTER (WHERE ${q(name)} < 0) AS below, count(${q(name)}) AS filled FROM ${from}`,
    evaluate: (r) => {
      const below = Number(r.below ?? 0), filled = Number(r.filled ?? 0);
      if (!below) return { status: 'passed', detail: 'None is below zero.' };
      if (below / filled >= SIGNED_SHARE) return { status: 'passed', detail: `${readable(below)} of ${readable(filled)} values are below zero, so it seems to go both ways.` };
      return { status: 'warning', detail: `${readable(below)} of ${readable(filled)} values ${below === 1 ? 'is' : 'are'} below zero. They may be corrections or mistakes, and they lower its totals and averages.` };
    },
    rows: { sql: `SELECT *\nFROM ${from}\nWHERE ${q(name)} < 0\nORDER BY ${q(name)}`, say: (rows) => valuesOf(rows, name) },
  }));
}

const isId = (name: string) => wordsIn(name).at(-1) === 'id';
/** From this share of different values on, an ID seems meant to be one per row. Below it, it is another table's: "customer_id". */
const ONE_EACH = 0.9;
/** The count in a profile may be an estimate, so columns a little below are counted exactly too. */
const ESTIMATE_OFF = 0.2;

/**
 * One for each ID that is nearly one per row: a few that repeat are often rows counted twice, or a wrong idea of what a
 * row is. Rows that are the same in every column are left to the check for copies.
 */
function repeatedIds({ columns, rows }: Pick<DatasetProfile, 'columns' | 'rows'>, known: ReadonlySet<string | undefined>, from: string): CheckSpec[] {
  const differing = `(SELECT DISTINCT * FROM ${from}) AS differing`;
  return columns.filter((c) => isId(c.name) && !known.has(c.name) && c.distinct > (ONE_EACH - ESTIMATE_OFF) * rows * (1 - c.nullPct / 100)).map(({ name }) => {
    const repeated = `FROM ${differing}\nWHERE ${q(name)} IS NOT NULL\nGROUP BY ${q(name)}\nHAVING count(*) > 1`;
    return {
      id: `repeats:${name}`, label: `Each ${name} is on one row`,
      sql: `SELECT count(DISTINCT ${q(name)}) AS ids, count(${q(name)}) AS filled FROM ${differing}`,
      evaluate: (r) => {
        const ids = Number(r.ids ?? 0), filled = Number(r.filled ?? 0);
        if (ids === filled) return { status: 'passed', detail: 'No two different rows share one.' };
        if (ids / filled <= ONE_EACH) return { status: 'passed', detail: `${readable(ids)} different ones in ${readable(filled)} rows, so it isn't meant to be one per row.` };
        return { status: 'warning', detail: `${readable(filled)} rows have only ${readable(ids)} different ones. If a row should be one ${wordsIn(name).slice(0, -1).join(' ') || 'thing'}, some are counted more than once.` };
      },
      rows: { sql: `SELECT *\nFROM ${from}\nWHERE ${q(name)} IN (\nSELECT ${q(name)}\n${repeated}\n)\nORDER BY ${q(name)}`, few: `SELECT ${q(name)}, count(*) AS copies\n${repeated}\nORDER BY ${q(name)}`, say: (rows) => namesOf(rows, name) },
    };
  });
}

/** Every check of the data that is open: the pack's, and the ones for any table. */
export function checksOf(pack: DomainPack, brief: Brief, profile: DatasetProfile | null): CheckSpec[] {
  const own = pack.checks(brief), from = sourceOf(brief);
  if (!profile) return own;
  return [...own, ...repeatedIds(profile, new Set(own.map((c) => c.looksForRepeats)), from), ...negatives(profile.columns, new Set(own.map((c) => c.looksBelowZero)), from)];
}
