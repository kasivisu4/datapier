// What a takeaway says while the dashboard is narrowed. A person's words stay as they wrote them. Words an AI wrote were
// about other rows, so in their place comes one line worked out from the rows on screen: fixed rules over the data, no
// model. The saved words are never changed, so they are back as soon as the rows they were written for are.
// A chart nobody wrote about has such a line all the time.
// Pure: no DOM, no I/O.
import type { ChartShape } from './chartShape';
import { quantileContSql } from './dialect';
import type { Takeaway } from './layout';
import { readable } from './number';
import { quoteIdent } from './pack';
import { periodName, type Period } from './period';

/** A takeaway as it is shown now. `computed`: worked out from the rows on screen, not the saved words. `suggested`: an AI's words, or the line in their place. */
export interface ShownTakeaway { text: string; suggested?: true; computed?: true }

/** Whether a line has to be worked out: an AI wrote the saved one, for other rows than these. `rows` is '' for all of them. */
export const needsLine = (saved: Takeaway | undefined, rows: string): boolean => !!saved?.suggested && rows !== (saved.rows ?? '');

/** What to show for a saved takeaway, given the rows on screen and the line worked out from them. The saved words until it is there. */
export function shownTakeaway(saved: Takeaway | undefined, rows: string, line?: string): ShownTakeaway | undefined {
  if (!saved) return undefined;
  if (needsLine(saved, rows) && line) return { text: line, suggested: true, computed: true };
  return { text: saved.text, ...(saved.suggested ? { suggested: true as const } : {}) };
}

/** When a line can't be worked out: true, and no number of its own. */
export const NO_LINE = 'This shows only the rows that match the filters or the selection.';
export const NO_ROWS = 'No rows match the filters or the selection.';

/**
 * What a chart without a saved takeaway shows: the line worked out from its rows, or nothing while there is none to give.
 * `rows` is '' for all of them, and then no filter can be why there are none.
 */
export const ownTakeaway = (rows: string, line?: string): ShownTakeaway | undefined => (!line || line === NO_LINE || (line === NO_ROWS && !rows) ? undefined : { text: line, computed: true });

/** What a chart's value is called and how it is written. */
export interface ValueWords {
  name: string;
  percent?: boolean;
  written?: { before?: string; after?: string };
  /** The chart shows differences from its overall value, not the value. */
  relative?: boolean;
  /** Its newest months say too little (Measure.matures), so nothing is said about where it ended. */
  matures?: boolean;
}

const amount = (v: number, w: ValueWords) => {
  const size = w.percent ? `${readable(Math.abs(v))}${w.relative ? ' points' : '%'}` : `${w.written?.before ?? ''}${readable(Math.abs(v))}${w.written?.after ?? ''}`;
  return `${v < 0 ? '−' : w.relative && v > 0 ? '+' : ''}${size}`;
};
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** As it reads inside a sentence; a name like "FICO score" keeps its capitals. */
const inside = (s: string) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
const count = (n: number) => n.toLocaleString('en-US');
/** A category can be a whole sentence: only its start is needed to find it on the chart. */
const short = (s: string) => (s.length > 32 ? `${s.slice(0, 31).trimEnd()}…` : s);

const dimOf = (c: ChartShape) => (c.type === 'ranked-bars' || c.type === 'dot-plot' ? c.y : c.x);
/** The aggregate a chart draws, or null for a histogram. */
export const valueSql = (c: ChartShape): string | null => (c.type === 'histogram' ? null : c.type === 'ranked-bars' || c.type === 'dot-plot' ? c.x : c.y);

/**
 * The query a chart's line is worked out from: a row per category or date, or one row about a histogram's numbers.
 * `where` is what the other charts select ("WHERE …"), on top of the view, which has the filters in it.
 */
export function lineQuery(c: ChartShape, view: string, where = ''): string {
  const from = quoteIdent(view), and = where ? `${where} AND` : 'WHERE';
  if (c.type === 'histogram') {
    const x = `CAST(${quoteIdent(c.x)} AS DOUBLE)`;
    return `SELECT count(*) AS n, min(${x}) AS lo, max(${x}) AS hi, ${quantileContSql(x, 0.5)} AS mid FROM ${from} ${and} ${quoteIdent(c.x)} IS NOT NULL`;
  }
  const dim = dimOf(c), key = typeof dim === 'string' ? quoteIdent(dim) : dim.sql;
  return `SELECT CAST(${key} AS VARCHAR) AS c, ${valueSql(c)} AS v FROM ${from} ${and} ${key} IS NOT NULL GROUP BY 1 ORDER BY 1`;
}

/** A date as the database writes it, read in UTC whatever the time zone here. */
const dateOf = (s: string) => new Date(/^\d{4}-\d\d-\d\d$/.test(s) ? s : `${s.replace(' ', 'T').replace(/(Z|[+-]\d\d(:?\d\d)?)$/, '')}Z`);
const named = (s: string, period?: Period) => { const d = period && dateOf(s); return d && !Number.isNaN(d.getTime()) ? periodName(d, period) : short(s); };

/** One line about a chart, from the rows of `lineQuery`. `limit`: how many categories it draws; with more, the lowest isn't on it. */
export function lineOf(c: ChartShape, rows: readonly Record<string, unknown>[], w: ValueWords, limit = Infinity): string {
  if (c.type === 'histogram') {
    const n = Number(rows[0]?.n ?? 0);
    if (!n) return NO_ROWS;
    const { lo, hi, mid } = rows[0] as Record<string, number>, name = capital(w.name);
    if (Number(lo) === Number(hi)) return `${name} is ${amount(Number(lo), w)} in every row shown.`;
    return `For half of the ${count(n)} rows shown, ${inside(w.name)} is ${amount(Number(mid), w)} or less. It runs from ${amount(Number(lo), w)} to ${amount(Number(hi), w)}.`;
  }
  const points = rows.flatMap((r) => (r.v == null || !Number.isFinite(Number(r.v)) ? [] : [{ at: String(r.c), v: Number(r.v) }]));
  if (!points.length) return NO_ROWS;
  const time = c.type === 'line-over-time' || !!c.period, name = capital(w.name), on = time ? 'in' : 'for';
  const say = (p: { at: string }) => named(p.at, c.period);
  if (points.length === 1) return `${name} is ${amount(points[0].v, w)} ${on} ${say(points[0])}, the only one shown.`;
  const by = [...points].sort((a, b) => b.v - a.v), top = by[0], low = by.at(-1)!;
  if (top.v === low.v) return `${name} is ${amount(top.v, w)} ${on} all ${count(points.length)} shown.`;
  if (c.type === 'line-over-time' && !w.matures) {
    const first = points[0], last = points.at(-1)!;
    const peak = top === first || top === last ? '' : ` It was highest in ${say(top)}, at ${amount(top.v, w)}.`;
    return `${name} went from ${amount(first.v, w)} in ${say(first)} to ${amount(last.v, w)} in ${say(last)}.${peak}`;
  }
  const high = `${name} is highest ${on} ${say(top)}, at ${amount(top.v, w)}`;
  return w.matures && time ? `${high}.` : points.length > limit ? `${high}.` : `${high}, and lowest ${on} ${say(low)}, at ${amount(low.v, w)}.`;
}

const words = (column: string) => column.replace(/_/g, ' ').trim();
/** One line about rows drawn as a table, a number or a pinned answer's chart. Its query may have a limit, so it says nothing about the lowest. */
export function lineOfRows(rows: readonly Record<string, unknown>[], columns: readonly string[]): string {
  if (!rows.length) return NO_ROWS;
  const isNumber = (c: string) => rows.every((r) => r[c] == null || typeof r[c] === 'number' || typeof r[c] === 'bigint') && rows.some((r) => r[c] != null);
  const label = columns.find((c) => !isNumber(c)), value = columns.find(isNumber);
  if (!value) return NO_LINE;
  const name = capital(words(value));
  if (rows.length === 1 && !label) return `${name} is ${readable(Number(rows[0][value]))} for the rows shown.`;
  if (!label) return NO_LINE;
  const top = rows.reduce((a, b) => (b[value] != null && (a[value] == null || Number(b[value]) > Number(a[value])) ? b : a));
  const at = top[label];
  return `${name} is highest for ${at == null ? 'rows with no value' : at instanceof Date ? periodName(at, 'day') : short(String(at))}, at ${readable(Number(top[value]))}.`;
}

/** The dashboard's own line: how many rows these are, and a headline number beside what it is for all of them. */
export function dashboardLine(rows: number, all: number, kpi?: { label: string; now: string; all: string }): string {
  if (!rows) return NO_ROWS;
  const whole = rows === all, share = (100 * rows) / all;
  const part = share < 1 ? 'less than 1%' : share > 99 ? 'more than 99%' : `${Math.round(share)}%`;
  const which = whole ? `These are all ${count(all)} rows.` : `${rows === 1 ? 'This 1 row is' : `These ${count(rows)} rows are`} ${part} of all ${count(all)}.`;
  return kpi ? `${which} ${kpi.label} is ${kpi.now}${whole ? '' : `, against ${kpi.all} for all rows`}.` : which;
}
