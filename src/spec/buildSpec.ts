// Brief + Layout → Mosaic spec. Deterministic: the same Brief and Layout always give the same dashboard.
// Each Tile's Chart spec (the pack's, plus what was changed) is compiled, then drawn here.
import type { Brief } from '../core/types';
import type { DomainPack, PackChart } from '../core/pack';
import type { Tile } from '../core/layout';
import type { FieldInfo } from '../core/semantic';
import type { ChartShape } from '../core/chartShape';
import type { TileFacts } from '../core/tileFacts';
import { applyPatch, drawnSpec, refKind, refName, type Channel, type ChartSpec, type Look, type Scales, HUES, LINE, PRIMARY, SERIES, rampRange } from '../core/chartSpec';
import { autoTitle, compile, compileQuery, type DrawLook, compileShares, type ShareTable } from './compile';
import { axis, powerTicks, rangeOf } from './axes';
import { arrange, CHROME, RAMP, rowsForWords, WORDS, cardWidth, frameOf, nest, type Cell, type Frame, type Nest, type Slot } from './arrange';
import { isBlock, type BlockSource } from '../core/layout';
import { quoteIdent } from '../core/pack';
import { PERIOD_FORMAT } from '../core/period';
import { HUGE } from '../core/number';
import { chartNumberSql, readableSql, roundedTextSql, textSql } from '../core/dialect';

type Spec = Record<string, unknown>;

export interface ChartInfo {
  /** The Tile's id. */
  id: string;
  title: string;
  uses: string[];
  type?: ChartShape['type'];
  /** For category charts: how many categories are drawn, out of how many. Shown on the card when fewer. */
  shown?: number;
  total?: number;
  /** What a range chosen by hand leaves out, in words. Shown on the card: a bar cut short looks like a smaller one. */
  cutOff?: string;
  /** Its categories run down the left, whichever channel holds them. */
  sideways?: boolean;
  /** The width its labels were laid out for (see DrawFacts). */
  across?: number;
  /** This chart on its own, sharing the `$filter` selection. Empty for a query chart. */
  spec: Spec;
  /** For number and table charts: the SQL whose rows are drawn, instead of a Mosaic plot. */
  query?: string;
  /** For a table of one group and one number: what its share bars are drawn from. */
  shares?: ShareTable;
  /** A bar chart drawn as a list (look.as): what the list asks for. `spec` still holds its bars. */
  list?: ListQuery;
}

/** What a list reads: one row per category of the view, with its value and how many rows it has. */
export interface ListQuery {
  /** The quoted view. */
  from: string;
  /** The category, as SQL: a quoted column or an expression such as a month. */
  key: string;
  /** The value, as an aggregate. */
  value: string;
  label: string;
  /** The value is a count of rows: its share is shown instead of the count again. */
  count?: boolean;
  /** The value adds up over rows (a count or a sum), so a part of the rows has a share of every row's. */
  total?: boolean;
  /** The value is a percentage. */
  percent?: boolean;
  /** The categories are dates: they keep their order and are named as dates. */
  period?: ChartShape['period'];
  sort: 'value' | 'label';
  /** Show only this many: the chart's limit. */
  limit?: number;
}

/** A bar chart's list, when it is drawn as one. */
function listOf(c: ChartShape, v: DrawLook, from: string, facts: DrawFacts): ListQuery | undefined {
  if (v.as !== 'list' || (c.type !== 'bar-by-category' && c.type !== 'ranked-bars')) return undefined;
  const [dim, value, label] = c.type === 'bar-by-category' ? [c.x, c.y, c.yLabel] : [c.y, c.x, c.xLabel];
  const limit = limitOf(c, v, facts);
  return {
    from: quoteIdent(from), key: typeof dim === 'string' ? quoteIdent(dim) : dim.sql, value, label,
    ...(/^count\(\*?\)$/i.test(value.trim()) ? { count: true } : {}),
    ...(c.overall?.percent ? { percent: true } : {}),
    ...(c.overall?.per ? { total: true } : {}),
    ...(c.period ? { period: c.period } : {}),
    sort: v.sort ?? (c.period ? 'label' : 'value'),
    ...(limit ? { limit } : {}),
  };
}

/** A chart that can't be drawn, and why: a mistake in its spec, or something the data no longer has. */
export interface ChartFailure {
  id: string;
  title: string;
  error: string;
  /** Set when the chart needs something the data no longer has; the change is kept for when it returns. */
  missing?: string;
}

/** Whether a channel shows different data: another role, field, measure, aggregate, grain or bins. Order and limit don't count. */
function drawsDifferently(a: Channel | undefined, b: Channel | undefined): boolean {
  const what = (c?: Channel) => (c ? JSON.stringify([refKind(c), refName(c), c.aggregate, c.time, c.bin]) : '');
  return what(a) !== what(b);
}

/** A Tile's full Chart spec: the pack's (with its title), plus what was changed. */
export function specOf(tile: Tile, packChart?: PackChart): ChartSpec {
  const base: ChartSpec = packChart ? { ...packChart.spec, title: packChart.title } : { mark: 'table' };
  return applyPatch(base, tile.patch);
}

const params = { filter: { select: 'crossfilter' } };

/** What a Tile's data looks like, from Tile facts. Drawing defaults depend on it. */
export interface DrawFacts {
  categories?: number;
  longestLabel?: number;
  /** The largest value on the chart's value axis (or the binned axis, for a histogram). */
  max?: number | null;
  /** The lowest value on it: below zero on a chart of differences. */
  min?: number | null;
  /** The smallest value that isn't zero: one number, or for categories one per how many are shown. */
  low?: number | { top: number | null; value: number }[] | null;
  /** For dates: how many quarters they span. */
  quarters?: number;
  /** Rows with a value: the most any histogram bar can hold. */
  rows?: number;
  /** How wide its card is, in pixels: whether names fit side by side depends on it. Worked out from its place unless given. */
  across?: number;
  /** Categories a highlight by rank picks right now (worked out from the data by the store). */
  ranked?: string[];
}

const quartersIn = (from: string, to: string) => Math.round((Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / (91.3 * 86_400_000)) + 1;

/** The part of Tile facts that drawing needs. */
export const drawFactsOf = (f: TileFacts): DrawFacts =>
  f.kind === 'category' ? { categories: f.categories, longestLabel: f.longestLabel, max: f.max, min: f.min, low: f.low }
    : f.kind === 'distribution' ? { max: f.max, min: f.min, rows: f.rows } : { max: f.max, min: f.min, low: f.low, ...(f.from && f.to ? { quarters: quartersIn(f.from, f.to) } : {}) };

const cutOff = ({ value, rows }: Scales = {}, histogram: boolean, { min, max }: DrawFacts): string | undefined => {
  const n = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 6 });
  // How tall the tallest bar of a histogram is depends on its bars, so it isn't known here.
  if (histogram) return rows?.max != null ? `Bars with more than ${n(rows.max)} rows are cut off there.` : undefined;
  const ends = [value?.min != null && min != null && min < value.min ? `below ${n(value.min)}` : '', value?.max != null && max != null && max > value.max ? `above ${n(value.max)}` : ''].filter(Boolean);
  return ends.length ? `Values ${ends.join(' and ')} are cut off.` : undefined;
};

/** The smallest value among the categories drawn. */
const lowOf = ({ low }: DrawFacts, shown?: number): number | null | undefined =>
  Array.isArray(low) ? ((shown && low.find((l) => l.top != null && l.top >= shown)) || low.at(-1))?.value : low;

/** Past this many categories, a chart shows the largest ones by default, and says so on its card. */
export const DEFAULT_TOP = 25;

/** How many categories to draw: your choice (0 = all), or the default cap when there are many. */
export function shownCategories(v: DrawLook, categories?: number): number | undefined {
  if (v.topN === 0) return undefined;
  if (v.topN) return v.topN;
  return categories && categories > DEFAULT_TOP ? DEFAULT_TOP : undefined;
}

/** The same for one chart: dates are a run, so leaving some out is only ever a choice. */
const limitOf = (c: ChartShape, v: DrawLook, facts: DrawFacts): number | undefined => (c.period ? v.topN || undefined : shownCategories(v, facts.categories));

/**
 * Whether the names along the bottom would run into each other: true when the default layout should change so they
 * read. `across` is the card's width; without it, many long names are too many.
 */
export function rotates(v: DrawLook, shown: number | undefined, longest: number | undefined, across?: number): boolean {
  if (v.labels === 'rotate') return true;
  if (v.labels === 'hide' || !shown || !longest) return false;
  return across ? shown * (longest * 5.8 + 6) > across - 106 : shown > 8 && longest > 8;
}

/** Whether a chart's categories run down the left, with its values along the bottom. */
const sideways = (c: ChartShape, v: DrawLook, facts: DrawFacts): boolean =>
  c.type === 'ranked-bars' || c.type === 'dot-plot'
  // Many long names read best sideways: bars run left to right and every name sits level.
  // You can still ask for turned labels ("rotate"); this is only the default.
  || (c.type === 'bar-by-category' && !c.period && (v.labels ?? 'auto') === 'auto' && rotates(v, drawnCategories(v, facts.categories), facts.longestLabel, facts.across));

/** The same, on a card of the usual width when it isn't known. */
export const runsSideways = (c: ChartShape, v: DrawLook, facts: DrawFacts) => sideways(c, v, { across: 420, ...facts });

/** How many are drawn: 25 asked for, of 5 there are, is 5. */
export const drawnCategories = (v: DrawLook, categories?: number): number | undefined => {
  const shown = shownCategories(v, categories);
  return shown && categories ? Math.min(shown, categories) : shown ?? categories;
};

/** What a chart needs from its place on the dashboard. How tall that makes it is up to `arrange`. */
function needs(c: ChartShape, v: DrawLook, facts: DrawFacts): Pick<Slot, 'bars' | 'below' | 'min'> {
  if (v.as === 'list' && (c.type === 'bar-by-category' || c.type === 'ranked-bars')) return { bars: limitOf(c, v, facts) ?? facts.categories ?? 12, min: 220 };
  if (sideways(c, v, facts)) return { bars: limitOf(c, v, facts) ?? facts.categories ?? 12, min: (v.labels === 'hide' ? 20 : labelMargin(facts.longestLabel)) + 180 };
  // Turned labels get their own room below, so the bars keep their height.
  if (c.type === 'bar-by-category' && v.labels === 'rotate') return { below: Math.min(140, 20 + Math.round((facts.longestLabel ?? 10) * 4.2)) };
  return {};
}

/** Room for category labels down the left: about 6px a character, within reason. */
export const labelMargin = (chars: number | undefined) => (chars ? Math.min(200, Math.max(60, Math.round(chars * 6 + 12))) : 90);

/** The same, but never most of a narrow chart: longer names are cut short there, and whole in the tooltip. */
const leftFor = (facts: DrawFacts, width: number) => Math.min(labelMargin(facts.longestLabel), Math.round(width * 0.42));

const lit = textSql;
/** A value as text, rounded for reading: numbers on a chart are printed from the data, never typed. */
const shown = (sql: string) => readableSql(sql, roundedTextSql(sql));

/**
 * Notes as Mosaic marks. Highlights fade every other category and print the highlighted values; callouts
 * print "note · value" beside their category; lines are a dashed rule across the value axis (labelled under the chart).
 * Category notes read the same filtered data as the chart; lines are overall, so they ignore filters.
 */
function noteMarks(c: ChartShape, from: string, data: Spec, ranked: string[], cut: Spec) {
  const n = c.notes;
  const empty = { emphasis: {}, marks: (_: 'sideways' | 'upright' | 'time') => [] as Spec[] };
  if (!n) return empty;
  const category = c.type === 'bar-by-category' ? c.x : c.type === 'ranked-bars' || c.type === 'dot-plot' ? c.y : null;
  const value = c.type === 'bar-by-category' || c.type === 'line-over-time' ? c.y : c.type === 'histogram' ? null : c.x;
  const cat = category == null ? null : `CAST(${typeof category === 'string' ? quoteIdent(category) : category.sql} AS VARCHAR)`;
  const picked = [...new Set([...(n.highlight?.categories ?? []), ...ranked])];
  const named = [...picked, ...n.callouts.map((x) => x.category)];
  // The fade is drawing, not data: keep it out of the tooltip.
  const emphasis = cat && picked.length ? { fillOpacity: { sql: `CASE WHEN ${cat} IN (${named.map(lit).join(', ')}) THEN 1 ELSE 0.25 END` }, tip: { format: { fillOpacity: false } } } : {};
  const marks = (orient: 'sideways' | 'upright' | 'time'): Spec[] => {
    const out: Spec[] = [];
    if (cat && value && (picked.length || n.callouts.length)) {
      const cases = [
        ...n.callouts.map((x) => `WHEN ${cat} = ${lit(x.category)} THEN ${lit(`${x.text} · `)} || ${shown(value)}`),
        ...(picked.length ? [`WHEN ${cat} IN (${picked.map(lit).join(', ')}) THEN ${shown(value)}`] : []),
      ];
      const text = { sql: `CASE ${cases.join(' ')} END` };
      out.push(orient === 'sideways'
        ? { mark: 'text', data, x: { sql: value }, y: category, text, dx: 8, textAnchor: 'start', ...WRITTEN }
        : { mark: 'text', data, x: category, y: { sql: value }, text, dy: -8, ...WRITTEN });
    }
    // Lines at a given value are drawn here; their labels sit in a legend under the chart (the card draws it).
    for (const l of n.lines) {
      const across = orient === 'sideways' ? 'x' : 'y';
      out.push({ mark: across === 'x' ? 'ruleX' : 'ruleY', data: { from }, [across]: { sql: l.sql }, stroke: '#16202b', strokeWidth: 1, strokeDasharray: '6,3', ...cut });
    }
    return out;
  };
  return { emphasis, marks };
}

// No `highlight` interactor: on a cross-filter it skips the clicked chart, and on every other one it asks for
// a column its bars don't have, which left those charts stuck, neither filtered nor resized.
// Interactors (toggle, interval) bind to the mark just before them in a plot, so reference
// lines and notes always come after them, never between a chart's mark and its interactors.

/** Words on a chart, readable over whatever is behind them. */
const WRITTEN = { fill: '#16202b', stroke: '#ffffff', strokeWidth: 3, fontSize: 10 };

/** Marks share one look: the data color, a 2px gap between neighbours, a tooltip on hover. A bar stops exactly at its value; on screen that end is rounded (ui/smooth.ts). */
const BAR = { fill: PRIMARY, tip: true };
/** The gap between neighbours only: a bar starts on its baseline and ends at its value. Stacked pieces also get one where they meet. */
const gap = (way: 'up' | 'across', px: number, stacked: boolean) =>
  way === 'up' ? { insetLeft: px, insetRight: px, ...(stacked ? { insetTop: 1 } : {}) } : { insetTop: px, insetBottom: px, ...(stacked ? { insetRight: 1 } : {}) };

/**
 * The colors of color groups: 8 in a fixed order, never cycled. Group colors always come with a legend,
 * so identity is never color alone.
 */
export const PALETTE: string[] = [...SERIES];

/** The thickest a bar is drawn. With few of them the rest of the row is air, not more bar. */
const THICKEST = 40;
/** Space between bars, as a part of each one's place, so that few bars don't turn into walls. */
const airOf = (n: number | undefined, length: number) => (n && Number.isFinite(n) ? Math.round(Math.min(0.7, Math.max(0.12, 1 - THICKEST / (length / n))) * 100) / 100 : undefined);

/** How many bars there are: the limit, or every category when there are fewer. */
const drawnOf = (limit: number | undefined, facts: DrawFacts) => Math.min(limit ?? Infinity, facts.categories ?? Infinity) || undefined;

/** The average line and its label: quiet ink, so the data stays the loudest thing on the chart. */
const AVERAGE = '#475569';

/**
 * The line a chart's values are compared with. Differences get a solid line at zero. Other charts get the
 * average, dashed, with its name and value written on it, both worked out from the data. It reads the whole
 * view, not a click or a drag on another chart, so it stays put as a yardstick.
 * Stacked bars have no one bar to compare with it, so they only get it when asked.
 */
function comparisonLine(c: ChartShape, from: string, cut: Spec, across: 'x' | 'y'): Spec[] {
  const o = c.overall;
  if (!o) return [];
  const rule = across === 'x' ? 'ruleX' : 'ruleY';
  if (o.relative) return [{ mark: rule, data: { from }, [across]: { sql: 'min(0)' }, stroke: '#475260', ...cut }];
  const stacked = !!c.color && (c.type === 'bar-by-category' || c.type === 'ranked-bars');
  if (stacked && !c.notes?.average) return [];
  const value = `(SELECT CAST(${o.sql} AS DOUBLE) FROM ${o.view})`;
  // `min(0) +` makes it an aggregate, so the query returns one row: one line, one label.
  const at = { sql: `min(0) + ${value}` };
  const name = c.notes?.average ?? (/^median\(/i.test(o.sql) ? 'Overall' : 'Average');
  const number = readableSql(value, chartNumberSql(value));
  const after = o.percent ? '%' : o.written?.after;
  const text = { sql: `min(${lit(`┄ ${name} ${o.written?.before ?? ''}`)}) || (${number})${after ? ` || ${lit(after)}` : ''}` };
  // Its label is above the plot, at the right: over the marks there is always one it would cover.
  return [
    { mark: rule, data: { from }, [across]: at, stroke: AVERAGE, strokeWidth: 1.5, strokeDasharray: '4,4', ...cut },
    { mark: 'text', data: { from }, text, frameAnchor: 'top-right', dy: -20, fill: AVERAGE, fontSize: 11, fontWeight: 500 },
  ];
}

function toMosaic(c: ChartShape, v: DrawLook, from: string, width: number, frame: Frame, facts: DrawFacts = {}): Spec {
  const data = { from, filterBy: '$filter' };
  // Color groups: the mark's color comes from the group column, with the palette and a legend.
  const own = v.hue && v.hue !== 'palette' ? HUES[v.hue] : c.type === 'line-over-time' ? LINE : PRIMARY;
  const fill = c.shade ? { sql: c.shade } : c.color ?? own;
  // Every chart's grid follows one switch. Lines run across the page; only sideways bars have upright ones, to read their values by.
  const grid = v.grid !== false;
  const legend = c.color || c.shade ? [{ legend: 'color', label: c.colorLabel }] : [];
  const scheme = v.scales?.color?.scheme;
  const palette = c.shade ? { colorScale: 'linear', colorScheme: scheme ?? 'blues', colorRange: rampRange(scheme ?? 'blues'), colorLabel: c.colorLabel }
    : c.color ? (scheme ? { colorScheme: scheme } : { colorRange: PALETTE }) : {};
  // Every stack in the legend's order. Without it, each bar stacks its groups as the query happened to return them.
  const stack = c.color ? { orderby: c.color } : {};
  const scale = v.scales?.value, rows = v.scales?.rows;
  const log = scale?.type === 'log';
  // Marks past an end chosen by hand stop at the edge of the plot.
  const cut = rangeOf({ scale, min: facts.min, max: facts.max }) ? { clip: true } : {};
  const notes = noteMarks(c, from, data, facts.ranked ?? [], cut);
  const height = frame.height;
  // Numbers past HUGE are written 1.5×10²⁶: an upright axis needs a little more room, a tooltip fewer digits.
  const huge = facts.max != null && Math.abs(facts.max) >= HUGE;
  const side = huge ? 60 : 52;
  // Plot would write a period out as the date it starts on.
  const dated = c.period && !(c.period === 'each' && c.type === 'line-over-time') ? { [c.type === 'bar-by-category' || c.type === 'line-over-time' ? 'x' : 'y']: PERIOD_FORMAT[c.period] } : null;
  const said = (notes.emphasis as { tip?: { format: object } }).tip?.format;
  // The axis with categories or dates has no title, so its name is passed along for the tooltip (see dress.ts).
  const tip = (ch: 'x' | 'y') => (c.type === 'histogram' ? (huge ? { tip: { format: { ...said, [ch]: '.3~e' } } } : {})
    : { tip: { format: { ...said, ...dated, [ch]: huge ? '.3~e' : ',.2~f' }, ...(c.named ? { names: { [ch === 'x' ? 'y' : 'x']: c.named } } : {}) } });
  const base = { width, ...frame, marginLeft: side, style: { fontSize: '11px' }, grid: false };
  const plotWidth = (left: number) => width - left - 20;
  const plotH = frame.height - frame.marginTop - frame.marginBottom;
  switch (c.type) {
    case 'line-over-time': {
      const fits = scale?.zero === false && !v.area;
      const curve = v.curve === 'smooth' ? { curve: 'monotone-x' } : {};
      return {
        plot: [
          // Mosaic thins lines by the number of rows, not points. There is one point per period here, so nothing to thin,
          // and with a selection on another chart the thinning undoes the grouping: a zigzag from 0 to 100%.
          // A period whose rows have no value is left out, so the line runs on instead of breaking into specks.
          { mark: 'lineY', data: { ...data, optimize: false }, x: c.x, y: { sql: c.y }, filter: { sql: `(${c.y}) IS NOT NULL` }, stroke: fill, strokeWidth: 2, ...curve, tip: true, ...tip('y'), ...cut },
          { select: 'intervalX', as: '$filter' },
          // Shaded down to zero, so only where zero is on the axis, and not for groups, whose areas would hide each other.
          ...(v.area && !log && !c.color ? [{ mark: 'areaY', data: { ...data, optimize: false }, x: c.x, y: { sql: c.y }, filter: { sql: `(${c.y}) IS NOT NULL` }, fill, fillOpacity: 0.12, ...curve, ...cut }] : []),
          ...comparisonLine(c, from, cut, 'y'),
          ...notes.marks('time'),
          ...legend,
        ],
        ...palette,
        ...base, yGrid: grid, yZero: !log && !fits,
        ...axis('x', { kind: 'time', length: plotWidth(side), label: null, period: c.period, quarters: facts.quarters }),
        ...axis('y', { kind: 'quantity', scale, fits, max: facts.max, min: facts.min, low: lowOf(facts), length: height, label: c.yLabel }),
      };
    }
    case 'bar-by-category': {
      const limit = limitOf(c, v, facts);
      if (sideways(c, v, facts)) {
        const left = leftFor(facts, width);
        return {
          plot: [
            { mark: 'barX', data, x: { sql: c.y }, y: c.x, ...BAR, ...gap('across', 1, !!c.color), fill, ...stack, ...notes.emphasis, ...tip('x'), ...cut, sort: { y: v.sort === 'label' ? 'y' : '-x', limit } },
            { select: 'toggleY', as: '$filter' },
            ...comparisonLine(c, from, cut, 'x'),
            ...notes.marks('sideways'),
            ...legend,
          ],
          ...palette,
          ...base, marginLeft: left, xGrid: grid, yPadding: airOf(drawnOf(limit, facts), plotH),
          ...axis('x', { kind: 'quantity', scale, max: facts.max, min: facts.min, low: lowOf(facts, limit), length: plotWidth(left), label: c.yLabel }),
          ...axis('y', { kind: 'category', length: height, label: null }),
        };
      }
      const sort = limit ? { x: '-y', limit } : v.sort === 'value' ? { x: '-y' } : undefined;
      const turned = v.labels === 'rotate';
      return {
        plot: [
          { mark: 'barY', data, x: c.x, y: { sql: c.y }, ...BAR, ...gap('up', 1, !!c.color), fill, ...stack, ...notes.emphasis, ...tip('y'), ...cut, sort },
          { select: 'toggleX', as: '$filter' },
          ...comparisonLine(c, from, cut, 'y'),
          ...notes.marks('upright'),
          ...legend,
        ],
        ...palette,
        ...base, yGrid: grid, xPadding: airOf(drawnOf(limit, facts), plotWidth(side)),
        ...(turned ? { xTickRotate: -40, marginLeft: 60 } : {}),
        ...axis('x', { kind: 'category', length: plotWidth(side), label: null, hide: v.labels === 'hide', period: c.period }),
        ...axis('y', { kind: 'quantity', scale, max: facts.max, min: facts.min, low: lowOf(facts, limit), length: height, label: c.yLabel }),
      };
    }
    case 'ranked-bars': {
      const shown = limitOf(c, v, facts);
      const left = v.labels === 'hide' ? 20 : leftFor(facts, width);
      return {
        plot: [
          { mark: 'barX', data, x: { sql: c.x }, y: c.y, ...BAR, ...gap('across', 1, !!c.color), fill, ...stack, ...notes.emphasis, ...tip('x'), ...cut, sort: c.period && !shown && v.sort !== 'value' ? undefined : { y: '-x', limit: shown } },
          { select: 'toggleY', as: '$filter' },
          ...comparisonLine(c, from, cut, 'x'),
          ...notes.marks('sideways'),
          ...legend,
        ],
        ...palette,
        ...base, marginLeft: left, xGrid: grid, yPadding: airOf(drawnOf(shown, facts), plotH),
        ...axis('x', { kind: c.count ? 'count' : 'quantity', scale, max: facts.max, min: facts.min, low: lowOf(facts, shown), length: plotWidth(left), label: c.xLabel }),
        ...axis('y', { kind: 'category', length: height, label: null, hide: v.labels === 'hide', period: c.period }),
      };
    }
    case 'dot-plot': {
      // Dots don't need a zero baseline the way bars do: the axis spans the data, so small gaps show.
      const shown = limitOf(c, v, facts);
      const left = v.labels === 'hide' ? 20 : leftFor(facts, width);
      return {
        plot: [
          { mark: 'dot', data, x: { sql: c.x }, y: c.y, fill, tip: true, ...notes.emphasis, ...tip('x'), r: 4.5, ...cut, sort: { y: '-x', limit: shown } },
          { select: 'toggleY', as: '$filter' },
          ...comparisonLine(c, from, cut, 'x'),
          ...notes.marks('sideways'),
          ...legend,
        ],
        ...palette,
        // A little room at both ends, so the first and last dots aren't cut in half.
        ...base, marginLeft: left, yGrid: grid, xInset: 8, ...(scale?.zero && !log ? { xZero: true } : {}),
        ...axis('x', { kind: 'quantity', scale, fits: !scale?.zero, max: facts.max, min: facts.min, low: lowOf(facts, shown), length: plotWidth(left), label: c.xLabel }),
        ...axis('y', { kind: 'category', length: height, label: null, hide: v.labels === 'hide' }),
      };
    }
    case 'histogram': {
      // The bars are cut on the axis's own scale: a log one gives each power of ten equal room. From zero or below
      // there is no first power, so Mosaic cuts them on the symlog scale.
      const lo = facts.min ?? 0, hi = facts.max ?? 0;
      const spread = log && lo > 0 && hi > lo ? Math.log10(hi / lo) : 0;
      // Whole fractions of a power of ten, so the first and last bars end exactly where the axis does.
      const step = spread <= 1 ? 0.05 : spread <= 2 ? 0.1 : spread <= 5 ? 0.25 : spread <= 12 ? 0.5 : 1;
      const snap = (v: number, to: (x: number) => number) => Number((10 ** (to(Math.log10(v) / step) * step)).toPrecision(12));
      const powers = !spread ? null : spread >= 1 ? powerTicks(lo, hi, plotWidth(52)) : { domain: [snap(lo, Math.floor), snap(hi, Math.ceil)], ticks: 5 };
      return {
        plot: [
          // Rows with no value are in no bar, so they are not counted: they would stretch the Rows axis unseen.
          { mark: 'rectY', data, x: { bin: c.x, ...(powers ? { step } : c.bins ? { steps: c.bins } : {}) }, y: { count: c.x }, fill, ...stack, ...gap('up', 0.5, !!c.color), tip: true, ...tip('x'), ...(rows?.max ? { clip: true } : {}) },
          { select: 'intervalX', as: '$filter' },
          ...notes.marks('time'),
          ...legend,
        ],
        ...palette,
        ...base, marginLeft: 52, yGrid: grid,
        ...(powers
          ? { xLabel: c.xLabel, xScale: 'log', xDomain: powers.domain, xTicks: powers.ticks, ...(hi >= HUGE ? { xTickFormat: '~e' } : {}) }
          : axis('x', { kind: 'quantity', scale, max: facts.max, min: facts.min, low: 1, length: plotWidth(52), label: c.xLabel })),
        // No bar can hold more than every row, so the row count bounds a log axis safely.
        ...axis('y', { kind: 'count', scale: rows, max: facts.rows, length: height, label: 'Rows' }),
      };
    }
  }
}

/** Drop undefined options, so the spec stays clean and comparable. */
const tidy = (spec: Spec): Spec => JSON.parse(JSON.stringify(spec));

/** @guide filters 10 Select
 * Click a bar, or drag across a line or a histogram. The other charts and the headline numbers follow.
 */

/** How tall a block of words is before it has been measured, in pixels: enough for its lines at this share of the page. */
export function blockHeight(source: BlockSource, width = 100): number {
  if (source.kind === 'controls') return 32;
  if (source.kind === 'heading') return Math.ceil(source.text.length / 90) * 24;
  const line = Math.max(20, width * 1.5);
  const lines = source.text.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / line)), 0);
  return lines * 22 + (source.style === 'note' ? 60 : 8);
}

/**
 * The charts for the Brief and Layout, drawn as each Tile's view says. Hidden Tiles are left out. Every other
 * Tile gets a place in `cells`, SQL and answer Tiles too. Each Tile is compiled first, then all are arranged
 * together, then drawn: a chart's size depends on what sits beside it.
 * `facts`: per Tile, from Tile facts, so crowded charts get readable defaults and labels get room.
 * `fields`: the view's semantic types, so specs are checked against them (skipped when empty).
 */
export function buildSpec(
  pack: DomainPack, brief: Brief, tiles: Tile[], width: number,
  facts: Record<string, DrawFacts> = {}, fields: Record<string, FieldInfo> = {},
  /** The view each chart reads: the Brief's, or a filtered one. */
  viewOf: (tileId: string) => string = () => pack.viewName,
  /** What each card needs besides its plot, in pixels, once measured: charts beside a stack line up with it. */
  chrome: Record<string, number> = {},
  /** Only to look at one chart, at this size, wherever it sits on the dashboard. */
  alone?: { width: number; plot: number },
  /** Shorter charts, for a page to work on rather than read. */
  dense = false,
  /** How much of `chrome` is each card's header. Given, plots side by side start level under titles of one line and two. */
  heads: Record<string, number> = {},
): { spec: Spec; charts: ChartInfo[]; cells: Cell[]; slots: Slot[]; failed?: ChartFailure[] } {
  const byId = new Map<string, PackChart>(pack.charts(brief).map((c) => [c.id, c]));
  const base = { brief, measures: pack.measures(brief), fields };
  const charts: ChartInfo[] = [];
  const failed: ChartFailure[] = [];
  const slots: Slot[] = [];
  const draw = new Map<string, (width: number, frame: Frame) => Spec>();
  const placeOf = (id: string, look: Look = {}): Slot => ({ id, at: look.at, width: look.width, height: look.height, chrome: chrome[id], ...(heads[id] != null ? { head: heads[id] } : {}), ...(dense ? { dense } : {}) });
  for (const t of tiles) {
    if (t.patch.look?.hidden) {
      slots.push({ ...placeOf(t.id, t.patch.look), gone: true });
      continue;
    }
    if (isBlock(t)) {
      slots.push({ ...placeOf(t.id, t.patch.look), height: undefined, rows: rowsForWords(chrome[t.id] ?? blockHeight(t.source, t.patch.look?.width)) });
      continue;
    }
    if (t.source.kind !== 'brief' && t.source.kind !== 'chart') {
      slots.push(placeOf(t.id, t.patch.look));
      continue;
    }
    const c = t.source.kind === 'brief' ? byId.get(t.source.chartId) : undefined;
    if (t.source.kind === 'brief' && !c) continue;
    const spec = specOf(t, c);
    const slot = placeOf(t.id, spec.look);
    slots.push(slot);
    const view = viewOf(t.id);
    const ctx = { ...base, view };
    const named = spec.title ?? c?.title ?? 'Chart';
    // Zoomed in, a title that only says what is drawn says what is drawn now; one someone wrote stays.
    const title = spec.drill?.length && named === autoTitle(spec, ctx) ? autoTitle(drawnSpec(spec), ctx) ?? named : named;
    if (spec.mark === 'number' || spec.mark === 'table') {
      const q = compileQuery(spec, ctx, view);
      if (!q.ok) failed.push({ id: t.id, title, error: q.error, ...(q.missing ? { missing: q.missing } : {}) });
      else {
        const shares = compileShares(spec, ctx, view);
        charts.push({ id: t.id, title, uses: [...new Set([...(c?.uses ?? []), ...q.uses])], spec: {}, query: q.sql, ...(shares ? { shares } : {}) });
      }
      continue;
    }
    const out = compile(spec, ctx);
    if (!out.ok) {
      failed.push({ id: t.id, title, error: out.error, ...(out.missing ? { missing: out.missing } : {}) });
      continue;
    }
    const f = { ...facts[t.id], across: facts[t.id]?.across ?? cardWidth(slot, width) };
    Object.assign(slot, needs(out.shape, out.look, f), { chrome: Math.max(slot.chrome ?? 0, CHROME + WORDS + (('shade' in out.shape && out.shape.shade) || ('color' in out.shape && out.shape.color) ? RAMP : 0)) });
    draw.set(t.id, (w, frame) => tidy(toMosaic(out.shape, out.look, view, w, frame, f)));
    const categorical = out.shape.type === 'bar-by-category' || out.shape.type === 'ranked-bars' || out.shape.type === 'dot-plot';
    const shown = categorical ? limitOf(out.shape, out.look, f) : undefined;
    // A pack chart's trust label lists what the pack says it rests on; a changed channel adds what it uses.
    const changed = !c || (['x', 'y', 'color'] as const).some((k) => k in t.patch && drawsDifferently(t.patch[k] ?? undefined, c.spec[k]));
    const uses = !c ? out.uses : changed ? [...new Set([...c.uses, ...out.uses])] : c.uses;
    const list = listOf(out.shape, out.look, view, f);
    charts.push({ id: t.id, title, uses, type: out.shape.type, ...(sideways(out.shape, out.look, f) ? { sideways: true } : {}), across: f.across, cutOff: list ? undefined : cutOff(spec.scales, out.shape.type === 'histogram', f), shown, total: categorical ? f.categories : undefined, spec: {}, ...(list ? { list } : {}) });
  }
  const cells = alone ? slots.map((s): Cell => ({ id: s.id, box: { x: 0, y: 0, w: 12, h: 0 }, width: alone.width, frame: frameOf(alone.plot, s.below) })) : arrange(slots, width);
  const cellOf = new Map(cells.map((c) => [c.id, c]));
  for (const c of charts) {
    const cell = cellOf.get(c.id)!;
    const spec = draw.get(c.id)?.(cell.width, cell.frame);
    if (spec) c.spec = { params, ...spec };
  }
  // The whole dashboard as one spec, in the same places. Query charts are drawn beside Mosaic, not by it.
  const plots = new Map(charts.filter((c) => !c.query).map((c) => [c.id, c.spec]));
  const write = (n: Nest): Spec => {
    if (typeof n === 'string') { const { params: _, ...plot } = plots.get(n)!; return plot; }
    return 'row' in n ? { hconcat: n.row.map(write) } : { vconcat: n.column.map(write) };
  };
  const vconcat = nest(cells.filter((c) => plots.has(c.id))).map(write);
  return {
    charts,
    cells,
    slots,
    spec: {
      meta: {
        title: `${pack.label} dashboard`,
        description: 'Generated from the Brief and the Layout. Editing this spec does not change either.',
        brief: Object.fromEntries(brief.order.map((id) => [id, { value: brief.fields[id].value, status: brief.fields[id].status }])),
      },
      params,
      vconcat,
    },
    ...(failed.length ? { failed } : {}),
  };
}
