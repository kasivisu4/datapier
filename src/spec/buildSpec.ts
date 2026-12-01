// Brief + Layout → Mosaic spec. Deterministic: the same Brief and Layout always give the same dashboard.
// Each Tile's Chart spec (the pack's, plus what was changed) is compiled, then drawn here.
import type { Brief } from '../core/types';
import type { DomainPack, PackChart } from '../core/pack';
import type { Tile } from '../core/layout';
import type { FieldInfo } from '../core/semantic';
import type { ChartShape } from '../core/chartShape';
import { applyPatch, refKind, refName, type Channel, type ChartSpec } from '../core/chartSpec';
import { compile, compileQuery, type DrawLook } from './compile';
import { axis } from './axes';
import { quoteIdent } from '../core/pack';

/** The one data color, as in index.css (--color-data). Validated: lightness band, chroma floor, contrast. */
export const BLUE = '#4381b8';

type Spec = Record<string, unknown>;

export interface ChartInfo {
  /** The Tile's id. */
  id: string;
  title: string;
  uses: string[];
  type?: ChartShape['type'];
  size: 'half' | 'full';
  /** For category charts: how many categories are drawn, out of how many. Shown on the card when fewer. */
  shown?: number;
  total?: number;
  /** This chart on its own, sharing the `$filter` selection. Empty for a query chart. */
  spec: Spec;
  /** For number and table charts: the SQL whose rows are drawn, instead of a Mosaic plot. */
  query?: string;
}

/** A chart that can't be drawn, and why: a mistake in its spec, or something the data no longer has. */
export interface ChartFailure {
  id: string;
  title: string;
  error: string;
  /** Set when the chart needs something the data no longer has; the change is kept for when it returns. */
  missing?: string;
  size: 'half' | 'full';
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
  /** Rows with a value: the most any histogram bar can hold. */
  rows?: number;
  /** Categories a highlight by rank picks right now (worked out from the data by the store). */
  ranked?: string[];
}

/** Past this many categories, a chart shows the largest ones by default, and says so on its card. */
export const DEFAULT_TOP = 25;

/** How many categories to draw: your choice (0 = all), or the default cap when there are many. */
export function shownCategories(v: DrawLook, categories?: number): number | undefined {
  if (v.topN === 0) return undefined;
  if (v.topN) return v.topN;
  return categories && categories > DEFAULT_TOP ? DEFAULT_TOP : undefined;
}

/** Height for sideways bars: about 18px a bar, so every name has a line of its own. */
export const sidewaysHeight = (bars: number | undefined) => Math.min(620, Math.max(220, (bars ?? 12) * 18 + 50));

/** Many long labels along the bottom: true when the default layout should change so they read. */
export function rotates(v: DrawLook, shown: number | undefined, longest: number | undefined): boolean {
  if (v.labels === 'rotate') return true;
  if (v.labels === 'hide' || !shown || !longest) return false;
  return shown > 8 && longest > 8;
}

/** Room for category labels down the left: about 6px a character, within reason. */
export const labelMargin = (chars: number | undefined) => (chars ? Math.min(200, Math.max(60, Math.round(chars * 6 + 12))) : 90);

const lit = (s: string) => `'${s.replaceAll("'", "''")}'`;
/** A value as text, rounded for reading: numbers on a chart are printed from the data, never typed. */
const shown = (sql: string) => `CAST(round(${sql}, 2) AS VARCHAR)`;

/**
 * Notes as Mosaic marks. Highlights fade every other category and print the highlighted values; callouts
 * print "note · value" beside their category; lines are a dashed rule across the value axis (labelled under the chart).
 * Category notes read the same filtered data as the chart; lines are overall, so they ignore filters.
 */
function noteMarks(c: ChartShape, from: string, data: Spec, ranked: string[]) {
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
        ? { mark: 'text', data, x: { sql: value }, y: category, text, dx: 8, textAnchor: 'start', fill: '#1d1d1b', fontSize: 10 }
        : { mark: 'text', data, x: category, y: { sql: value }, text, dy: -8, fill: '#1d1d1b', fontSize: 10 });
    }
    // Lines are drawn here; their labels sit in a legend under the chart (the card draws it), since a
    // text mark needs a position on both axes and a line has only one.
    for (const l of n.lines) {
      const across = orient === 'sideways' ? 'x' : 'y';
      out.push({ mark: across === 'x' ? 'ruleX' : 'ruleY', data: { from }, [across]: { sql: l.sql }, stroke: '#1d1d1b', strokeWidth: 1, strokeDasharray: '6,3' });
    }
    return out;
  };
  return { emphasis, marks };
}

// Interactors (toggle, highlight, interval) bind to the mark just before them in a plot, so reference
// lines and notes always come after them, never between a chart's mark and its interactors.

/** Marks share one look: the data color, flat ends, a 2px gap between neighbours, a tooltip on hover. */
const BAR = { fill: BLUE, inset: 1, tip: true };

/**
 * The categorical palette for color groups: 8 hues in a fixed order, never cycled, validated for
 * color-vision deficiency on adjacent pairs (the data-viz skill's reference palette). Group colors
 * always come with a legend, so identity is never color alone.
 */
export const PALETTE = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'];

function toMosaic(c: ChartShape, v: DrawLook, from: string, width: number, facts: DrawFacts = {}): Spec {
  const data = { from, filterBy: '$filter' };
  // Color groups: the mark's color comes from the group column, with the palette and a legend.
  const fill = c.color ?? BLUE;
  const legend = c.color ? [{ legend: 'color', label: c.colorLabel }] : [];
  const palette = c.color ? { colorRange: PALETTE } : {};
  // A reference line across the value axis: the overall value (dashed), or zero for differences (solid).
  const ref = (axisCh: 'x' | 'y') => {
    const r = c.reference;
    if (!r) return [];
    const zero = 'zero' in r;
    return [{ mark: axisCh === 'x' ? 'ruleX' : 'ruleY', data: { from }, [axisCh]: { sql: zero ? 'min(0)' : r.sql }, stroke: zero ? '#55534d' : '#8a877f', ...(zero ? {} : { strokeDasharray: '4,3' }) }];
  };
  const notes = noteMarks(c, from, data, facts.ranked ?? []);
  // A full-width tile is drawn taller too: "bigger" should look bigger, not just stretched.
  const tall = v.size === 'full' ? 1.6 : 1;
  const log = v.scale === 'log';
  const base = { width, height: Math.round(220 * tall), marginLeft: 52, style: { fontSize: '11px' }, grid: false };
  const plotWidth = (left: number) => width - left - 20;
  switch (c.type) {
    case 'line-over-time':
      return {
        plot: [
          // Mosaic's M4 speed-up casts the date to DOUBLE, which DuckDB refuses once lines are grouped by color.
          { mark: 'lineY', data, x: c.x, y: { sql: c.y }, stroke: fill, strokeWidth: 2, tip: true, ...(c.color ? { optimize: false } : {}) },
          { select: 'intervalX', as: '$filter' },
          ...notes.marks('time'),
          ...legend,
        ],
        ...palette,
        ...base, yGrid: true, yZero: !log,
        ...axis('x', { kind: 'time', length: plotWidth(52), label: null }),
        ...axis('y', { kind: 'quantity', log, max: facts.max, length: base.height, label: c.yLabel }),
      };
    case 'bar-by-category': {
      const limit = shownCategories(v, facts.categories);
      const shown = limit ?? facts.categories;
      // Many long names read best sideways: bars run left to right and every name sits level.
      // You can still ask for turned labels ("rotate"); this is only the default.
      if ((v.labels ?? 'auto') === 'auto' && rotates(v, shown, facts.longestLabel)) {
        const left = labelMargin(facts.longestLabel);
        const height = sidewaysHeight(shown);
        return {
          plot: [
            { mark: 'barX', data, x: { sql: c.y }, y: c.x, ...BAR, fill, ...notes.emphasis, sort: { y: v.sort === 'label' ? 'y' : '-x', limit } },
            { select: 'toggleY', as: '$filter' },
            { select: 'highlight', by: '$filter' },
            ...ref('x'),
            ...notes.marks('sideways'),
            ...legend,
          ],
          ...palette,
          ...base, height, marginLeft: left, xGrid: true,
          ...axis('x', { kind: 'quantity', log, max: facts.max, length: plotWidth(left), label: c.yLabel }),
          ...axis('y', { kind: 'category', length: height, label: null }),
        };
      }
      const sort = limit ? { x: '-y', limit } : v.sort === 'value' ? { x: '-y' } : undefined;
      const turned = v.labels === 'rotate';
      // Turned labels get their own room below, so the bars keep their height.
      const bottom = turned ? Math.min(140, 20 + Math.round((facts.longestLabel ?? 10) * 4.2)) : 30;
      const height = base.height + (turned ? bottom - 30 : 0);
      return {
        plot: [
          { mark: 'barY', data, x: c.x, y: { sql: c.y }, ...BAR, fill, ...notes.emphasis, sort },
          { select: 'toggleX', as: '$filter' },
          { select: 'highlight', by: '$filter' },
          ...ref('y'),
          ...notes.marks('upright'),
          ...legend,
        ],
        ...palette,
        ...base, height, marginBottom: bottom, yGrid: true,
        ...(turned ? { xTickRotate: -40, marginLeft: 60 } : {}),
        ...axis('x', { kind: 'category', length: plotWidth(52), label: null, hide: v.labels === 'hide' }),
        ...axis('y', { kind: 'quantity', log, max: facts.max, length: height, label: c.yLabel }),
      };
    }
    case 'ranked-bars': {
      const shown = shownCategories(v, facts.categories);
      const left = v.labels === 'hide' ? 20 : labelMargin(facts.longestLabel);
      const height = Math.round(sidewaysHeight(shown ?? facts.categories) * (tall > 1 ? 1.25 : 1));
      return {
        plot: [
          { mark: 'barX', data, x: { sql: c.x }, y: c.y, ...BAR, fill, ...notes.emphasis, sort: { y: '-x', limit: shown } },
          { select: 'toggleY', as: '$filter' },
          { select: 'highlight', by: '$filter' },
          ...ref('x'),
          ...notes.marks('sideways'),
          ...legend,
        ],
        ...palette,
        ...base, height, marginLeft: left, xGrid: true,
        ...axis('x', { kind: c.count ? 'count' : 'quantity', log, max: facts.max, length: plotWidth(left), label: c.xLabel }),
        ...axis('y', { kind: 'category', length: height, label: null, hide: v.labels === 'hide' }),
      };
    }
    case 'dot-plot': {
      // Dots don't need a zero baseline the way bars do: the axis spans the data, so small gaps show.
      const shown = shownCategories(v, facts.categories);
      const left = v.labels === 'hide' ? 20 : labelMargin(facts.longestLabel);
      const height = Math.round(sidewaysHeight(shown ?? facts.categories) * (tall > 1 ? 1.25 : 1));
      return {
        plot: [
          { mark: 'dot', data, x: { sql: c.x }, y: c.y, fill, tip: true, ...notes.emphasis, r: 4.5, sort: { y: '-x', limit: shown } },
          { select: 'toggleY', as: '$filter' },
          { select: 'highlight', by: '$filter' },
          ...ref('x'),
          ...notes.marks('sideways'),
          ...legend,
        ],
        ...palette,
        // A little room at both ends, so the first and last dots aren't cut in half.
        ...base, height, marginLeft: left, xGrid: true, yGrid: true, xInset: 8,
        ...axis('x', { kind: 'quantity', max: facts.max, length: plotWidth(left), label: c.xLabel }),
        ...axis('y', { kind: 'category', length: height, label: null, hide: v.labels === 'hide' }),
      };
    }
    case 'histogram': {
      const height = Math.round(300 * tall);
      return {
        plot: [
          { mark: 'rectY', data, x: { bin: c.x }, y: { count: '' }, fill, inset: 0.5, tip: true },
          { select: 'intervalX', as: '$filter' },
          ...notes.marks('time'),
          ...legend,
        ],
        ...palette,
        ...base, height, yGrid: true,
        ...axis('x', { kind: 'quantity', max: facts.max, length: plotWidth(52), label: c.xLabel }),
        // No bar can hold more than every row, so the row count bounds a log axis safely.
        ...axis('y', { kind: 'count', log, max: facts.rows, length: height, label: 'Rows' }),
      };
    }
  }
}

/** Drop undefined options, so the spec stays clean and comparable. */
const tidy = (spec: Spec): Spec => JSON.parse(JSON.stringify(spec));

/** Two columns once the dashboard has room for two readable charts side by side. */
export const columnsFor = (width: number) => (width >= 720 ? 2 : 1);
const GAP = 16;
/** A card's padding and border: the chart is this much narrower than its card. */
const CARD_INSET = 34;
/** The width a chart is drawn at, so it fills its card exactly instead of being scaled down. */
export function chartWidth(width: number, size: 'half' | 'full'): number {
  const cols = columnsFor(width);
  const span = size === 'full' ? cols : 1;
  const col = (width - GAP * (cols - 1)) / cols;
  return Math.max(200, Math.floor(col * span + GAP * (span - 1) - CARD_INSET));
}

/** The pack's charts for the Brief, in Tile order, drawn as each Tile's view says. Hidden Tiles are left out. */
/**
 * `facts`: per Tile, from Tile facts, so crowded charts get readable defaults and labels get room.
 * `fields`: the view's semantic types, so specs are checked against them (skipped when empty).
 */
export function buildSpec(
  pack: DomainPack, brief: Brief, tiles: Tile[], width: number,
  facts: Record<string, DrawFacts> = {}, fields: Record<string, FieldInfo> = {},
  /** The view each chart reads: the Brief's, or a filtered one. */
  viewOf: (tileId: string) => string = () => pack.viewName,
): { spec: Spec; charts: ChartInfo[]; failed?: ChartFailure[] } {
  const byId = new Map<string, PackChart>(pack.charts(brief).map((c) => [c.id, c]));
  const base = { brief, measures: pack.measures(brief), fields };
  const charts: ChartInfo[] = [];
  const failed: ChartFailure[] = [];
  for (const t of tiles) {
    if (t.source.kind !== 'brief' && t.source.kind !== 'chart') continue;
    const c = t.source.kind === 'brief' ? byId.get(t.source.chartId) : undefined;
    if (t.source.kind === 'brief' && !c) continue;
    const spec = specOf(t, c);
    if (spec.look?.hidden) continue;
    const size = spec.look?.size ?? 'half';
    const title = spec.title ?? c?.title ?? 'Chart';
    const view = viewOf(t.id);
    const ctx = { ...base, view };
    if (spec.mark === 'number' || spec.mark === 'table') {
      const q = compileQuery(spec, ctx, view);
      if (!q.ok) failed.push({ id: t.id, title, error: q.error, ...(q.missing ? { missing: q.missing } : {}), size });
      else charts.push({ id: t.id, title, uses: [...new Set([...(c?.uses ?? []), ...q.uses])], size, spec: {}, query: q.sql });
      continue;
    }
    const out = compile(spec, ctx);
    if (!out.ok) {
      failed.push({ id: t.id, title, error: out.error, ...(out.missing ? { missing: out.missing } : {}), size });
      continue;
    }
    const f = facts[t.id] ?? {};
    const cell = tidy(toMosaic(out.shape, out.look, view, chartWidth(width, size), f));
    const categorical = out.shape.type === 'bar-by-category' || out.shape.type === 'ranked-bars';
    const shown = categorical ? shownCategories(out.look, f.categories) : undefined;
    // A pack chart's trust label lists what the pack says it rests on; a changed channel adds what it uses.
    const changed = !c || (['x', 'y', 'color'] as const).some((k) => k in t.patch && drawsDifferently(t.patch[k] ?? undefined, c.spec[k]));
    const uses = !c ? out.uses : changed ? [...new Set([...c.uses, ...out.uses])] : c.uses;
    charts.push({ id: t.id, title, uses, type: out.shape.type, size, shown, total: categorical ? f.categories : undefined, spec: { params, ...cell } });
  }
  // Pair half-width charts side by side; a full-width chart takes its own row.
  const rows: Spec[] = [];
  let pending: Spec[] = [];
  for (const c of charts) {
    // Query charts are drawn beside the Mosaic plot, not inside it.
    if (c.query) continue;
    const { params: _, ...cell } = c.spec;
    if (c.size === 'full') {
      if (pending.length) rows.push({ hconcat: pending });
      rows.push({ hconcat: [cell] });
      pending = [];
    } else {
      pending.push(cell);
      if (pending.length === 2) { rows.push({ hconcat: pending }); pending = []; }
    }
  }
  if (pending.length) rows.push({ hconcat: pending });
  return {
    charts,
    spec: {
      meta: {
        title: `${pack.label} dashboard`,
        description: 'Generated from the Brief and the Layout. Editing this spec does not change either.',
        brief: Object.fromEntries(brief.order.map((id) => [id, { value: brief.fields[id].value, status: brief.fields[id].status }])),
      },
      params,
      vconcat: rows,
    },
    ...(failed.length ? { failed } : {}),
  };
}
