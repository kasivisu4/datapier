// Tile facts: what the data looks like inside one Tile, and the readability fixes that follow.
// Fixed rules, no model. The same facts feed the suggestions on each Tile, the chart axes, and the model.
import { quoteIdent } from './pack';
import { dimColumn, type ChartShape } from './chartShape';
import type { ChartPatch, Scales } from './chartSpec';
import { argMaxSql, containsSql, quantileContSql, quantileDiscSql, textLengthSql } from './dialect';

/** @guide charts 30 When a chart is hard to read
 * DataPier looks for crowded labels, too many categories and values that hide each other, and offers a fix on the chart. Apply it, or dismiss it and it won't come back.
 */

export type TileFacts =
  | {
      kind: 'category';
      categories: number;
      longestLabel: number;
      /** Share of rows whose category lists several values, e.g. "a,b". */
      multiValueShare: number;
      separator: string | null;
      example: string | null;
      /** Largest plotted value over the median one. */
      skew: number | null;
      /** The largest plotted value, ignoring its sign: where the value axis has to reach. */
      max: number | null;
      /** The lowest plotted value: below zero on a chart of differences. */
      min: number | null;
      /** The smallest plotted value that isn't zero, ignoring its sign, among the 10, 15 and 25 largest and among all. */
      low?: { top: number | null; value: number }[];
    }
  | {
      kind: 'distribution';
      /** Share of rows in the lowest twentieth of the range: near 1 means one bar holds almost everything. */
      firstBinShare: number;
      /** Rows with a value: no bar can be taller, so the count axis never needs to go past it. */
      rows: number;
      /** The largest value on the binned axis. */
      max: number | null;
      /** The lowest one. */
      min?: number | null;
      /** Half of the rows are at or below it. */
      median?: number | null;
    }
  | {
      kind: 'time';
      from: string | null;
      to: string | null;
      /** Where the data gets dense, if well after `from`. */
      denseFrom: string | null;
      /** The largest and lowest plotted values, and the smallest that isn't zero, ignoring its sign. */
      max?: number | null;
      min?: number | null;
      low?: number | null;
    };

export type SuggestionId = 'logScale' | 'splitValues';

export interface Suggestion {
  id: SuggestionId;
  text: string;
  /** What applying it changes. Missing when the fix is not built yet. */
  patch?: ChartPatch;
  effect: 'view' | 'meaning';
}

const SEPARATORS = [',', ';', '|'] as const;
/** How many categories a chart may show (its menu's choices); null for all. A log axis starts at the smallest one shown. */
const LOW_TOPS = [10, 15, 25, null] as const;
const sqlText = (s: string) => `'${s.replaceAll("'", "''")}'`;

/** One query that returns one row of facts, or null for charts with nothing to measure. */
export function factsQuery(chart: ChartShape, view: string): string | null {
  const from = quoteIdent(view);
  switch (chart.type) {
    case 'bar-by-category':
    case 'ranked-bars':
    case 'dot-plot': {
      // Facts are measured on a plain column or on dates grouped into periods.
      const dim = chart.type === 'bar-by-category' ? chart.x : chart.y;
      const column = dimColumn(dim);
      if (!column && !chart.period) return null;
      const cat = column ? quoteIdent(column) : (dim as { sql: string }).sql;
      const value = chart.type === 'bar-by-category' ? chart.y : chart.x;
      const share = (sep: string) => `coalesce(sum(n) FILTER (WHERE ${containsSql('c', sqlText(sep))}), 0) / sum(n) AS "sep${sep}"`;
      return [
        `WITH g AS (SELECT CAST(${cat} AS VARCHAR) AS c, ${value} AS v, count(*) AS n FROM ${from} GROUP BY 1)`,
        `, r AS (SELECT *, row_number() OVER (ORDER BY v DESC NULLS LAST) AS place FROM g)`,
        `SELECT count(*) AS categories, max(${textLengthSql('c')}) AS longest,`,
        `  ${LOW_TOPS.map((t) => `min(abs(v)) FILTER (WHERE v <> 0${t ? ` AND place <= ${t}` : ''}) AS low${t ?? 'all'}`).join(', ')},`,
        `  ${SEPARATORS.map(share).join(', ')},`,
        `  ${argMaxSql('c', 'n')} FILTER (WHERE ${SEPARATORS.map((s) => containsSql('c', sqlText(s))).join(' OR ')}) AS example,`,
        `  min(v) AS vmin, max(abs(v)) AS vmax, ${quantileContSql('abs(v)', 0.5)} AS vmed`,
        `FROM r`,
      ].join('\n');
    }
    case 'histogram': {
      const x = `CAST(${quoteIdent(chart.x)} AS DOUBLE)`;
      return [
        // The range is named apart from the result's columns: ClickHouse reads `hi` in WHERE as the `max(hi)` below.
        `WITH s AS (SELECT min(${x}) AS s_lo, max(${x}) AS s_hi FROM ${from})`,
        `SELECT avg(CASE WHEN ${x} < s_lo + (s_hi - s_lo) / 20 THEN 1.0 ELSE 0.0 END) AS first_bin, count(*) AS n, max(s_hi) AS hi, min(s_lo) AS lo, ${quantileContSql(x, 0.5)} AS mid`,
        `FROM ${from}, s WHERE ${x} IS NOT NULL AND s_hi > s_lo`,
      ].join('\n');
    }
    case 'line-over-time': {
      const x = typeof chart.x === 'string' ? quoteIdent(chart.x) : chart.x.sql;
      const group = chart.color == null ? '' : `, ${typeof chart.color === 'string' ? quoteIdent(chart.color) : chart.color.sql}`;
      return [
        `WITH g AS (SELECT ${chart.y} AS v FROM ${from} WHERE ${x} IS NOT NULL GROUP BY ${x}${group})`,
        `SELECT CAST(min(${x}) AS VARCHAR) AS lo, CAST(max(${x}) AS VARCHAR) AS hi, CAST(${quantileDiscSql(x, 0.05)} AS VARCHAR) AS p5,`,
        `  (SELECT max(v) FROM g) AS vmax, (SELECT min(v) FROM g) AS vmin, (SELECT min(abs(v)) FILTER (WHERE v <> 0) FROM g) AS vlow`,
        `FROM ${from} WHERE ${x} IS NOT NULL`,
      ].join('\n');
    }
  }
}

const num = (v: unknown): number | null => (v == null || !Number.isFinite(Number(v)) ? null : Number(v));
const str = (v: unknown): string | null => (v == null ? null : String(v));

export function parseFacts(chart: ChartShape, row: Record<string, unknown>): TileFacts {
  switch (chart.type) {
    case 'bar-by-category':
    case 'ranked-bars':
    case 'dot-plot': {
      const shares = SEPARATORS.map((s) => [s, num(row[`sep${s}`]) ?? 0] as const).sort((a, b) => b[1] - a[1]);
      const [separator, multiValueShare] = shares[0];
      const vmax = num(row.vmax), vmed = num(row.vmed);
      return {
        kind: 'category',
        categories: num(row.categories) ?? 0,
        // Dates are written out short ("Jun 2, 2014"), not as the data holds them.
        longestLabel: chart.period ? 12 : num(row.longest) ?? 0,
        multiValueShare,
        separator: multiValueShare > 0 ? separator : null,
        example: str(row.example),
        skew: vmax != null && vmed ? vmax / vmed : null,
        max: vmax,
        min: num(row.vmin),
        low: LOW_TOPS.flatMap((top) => { const value = num(row[`low${top ?? 'all'}`]); return value == null ? [] : [{ top, value }]; }),
      };
    }
    case 'histogram':
      return { kind: 'distribution', firstBinShare: num(row.first_bin) ?? 0, rows: num(row.n) ?? 0, max: num(row.hi), min: num(row.lo), median: num(row.mid) };
    case 'line-over-time': {
      const lo = str(row.lo), hi = str(row.hi), p5 = str(row.p5);
      const t = (s: string | null) => (s ? Date.parse(s) : NaN);
      const span = t(hi) - t(lo);
      const late = span > 0 && (t(p5) - t(lo)) / span > 0.3;
      return { kind: 'time', from: lo, to: hi, denseFrom: late ? p5 : null, max: num(row.vmax), min: num(row.vmin), low: num(row.vlow) };
    }
  }
}

/** Thresholds, named so tests and the docs can point at them. */
export const LIMITS = { skew: 50, firstBinShare: 0.8, multiValueShare: 0.3 };

/** On a log scale, a histogram's bars get equal room per power of ten, when its values span at least this much. */
const LOG_BIN_SPAN = 1000;
/** What "use a log scale" means for a chart: its value axis, but the rows of a histogram whose numbers are all about as large. */
export const logScales = (numbers?: { min?: number | null; max?: number | null }): Scales =>
  numbers && !((numbers.min ?? 0) > 0 && (numbers.max ?? 0) / numbers.min! >= LOG_BIN_SPAN) ? { rows: { type: 'log' } } : { value: { type: 'log' } };

/** Readability fixes for one Tile, given its facts and how it is drawn now. Dismissed ones are left out. */
/** `view`: how the Tile is drawn now, and what was turned down. */
export function suggest(type: ChartShape['type'], facts: TileFacts, view: { scale?: string; dismissed?: string[] }): Suggestion[] {
  const out: Suggestion[] = [];
  if (facts.kind === 'category') {
    if (facts.multiValueShare >= LIMITS.multiValueShare && facts.separator) {
      const pct = Math.round(facts.multiValueShare * 100);
      out.push({
        id: 'splitValues', effect: 'meaning',
        text: `${pct}% of rows list several values${facts.example ? `, like "${facts.example.slice(0, 40)}"` : ''}. Counting each value on its own is not built yet.`,
      });
    }
    // Crowded charts and long labels have readable defaults when drawn (top 25, turned labels),
    // so they need no suggestion. Suggestions are for judgment calls.
    if (facts.skew != null && facts.skew >= LIMITS.skew && view.scale !== 'log') {
      out.push({ id: 'logScale', effect: 'view', text: 'A few values are far larger than the rest. Use a log scale so the small ones show.', patch: { scales: logScales() } });
    }
  }
  if (facts.kind === 'distribution' && facts.firstBinShare >= LIMITS.firstBinShare && view.scale !== 'log') {
    out.push({ id: 'logScale', effect: 'view', text: `${Math.round(facts.firstBinShare * 100)}% of rows fall in the lowest bar. Use a log scale so the other bars show.`, patch: { scales: logScales(facts) } });
  }
  const dismissed = new Set(view.dismissed ?? []);
  return out.filter((s) => !dismissed.has(s.id));
}
