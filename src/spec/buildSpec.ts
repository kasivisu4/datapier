// Brief + Layout → Mosaic spec. Deterministic: the same Brief and Layout always give the same dashboard.
// The Domain pack chooses charts from the Chart catalog; each Tile's view says how to draw it.
import type { Brief } from '../core/types';
import type { CatalogChart, DomainPack, PackChart } from '../core/pack';
import type { Tile, TileView } from '../core/layout';
import { axis } from './axes';

/** The one data color, as in index.css (--color-data). Validated: lightness band, chroma floor, contrast. */
export const BLUE = '#4381b8';

type Spec = Record<string, unknown>;

export interface ChartInfo {
  /** The Tile's id. */
  id: string;
  title: string;
  uses: string[];
  type: CatalogChart['type'];
  size: 'half' | 'full';
  /** For category charts: how many categories are drawn, out of how many. Shown on the card when fewer. */
  shown?: number;
  total?: number;
  /** This chart on its own, sharing the `$filter` selection. */
  spec: Spec;
}

/** The view settings each catalog chart can draw, besides title, size and hiding, which all can. */
export const TILE_OPTIONS: Record<CatalogChart['type'], (keyof TileView)[]> = {
  'line-over-time': ['scale', 'labels'],
  'bar-by-category': ['scale', 'topN', 'sort', 'labels'],
  'ranked-bars': ['scale', 'topN', 'labels'],
  histogram: ['scale', 'labels'],
};

const params = { filter: { select: 'crossfilter' } };

/** What a Tile's data looks like, from Tile facts. Drawing defaults depend on it. */
export interface DrawFacts {
  categories?: number;
  longestLabel?: number;
  /** The largest value on the chart's value axis (or the binned axis, for a histogram). */
  max?: number | null;
  /** Rows with a value: the most any histogram bar can hold. */
  rows?: number;
}

/** Past this many categories, a chart shows the largest ones by default, and says so on its card. */
export const DEFAULT_TOP = 25;

/** How many categories to draw: your choice (0 = all), or the default cap when there are many. */
export function shownCategories(v: TileView, categories?: number): number | undefined {
  if (v.topN === 0) return undefined;
  if (v.topN) return v.topN;
  return categories && categories > DEFAULT_TOP ? DEFAULT_TOP : undefined;
}

/** Height for sideways bars: about 18px a bar, so every name has a line of its own. */
export const sidewaysHeight = (bars: number | undefined) => Math.min(620, Math.max(220, (bars ?? 12) * 18 + 50));

/** Many long labels along the bottom: true when the default layout should change so they read. */
export function rotates(v: TileView, shown: number | undefined, longest: number | undefined): boolean {
  if (v.labels === 'rotate') return true;
  if (v.labels === 'hide' || !shown || !longest) return false;
  return shown > 8 && longest > 8;
}

/** Room for category labels down the left: about 6px a character, within reason. */
export const labelMargin = (chars: number | undefined) => (chars ? Math.min(200, Math.max(60, Math.round(chars * 6 + 12))) : 90);

/** Marks share one look: the data color, flat ends, a 2px gap between neighbours, a tooltip on hover. */
const BAR = { fill: BLUE, inset: 1, tip: true };

function toMosaic(c: CatalogChart, v: TileView, from: string, width: number, facts: DrawFacts = {}): Spec {
  const data = { from, filterBy: '$filter' };
  // A full-width tile is drawn taller too: "bigger" should look bigger, not just stretched.
  const tall = v.size === 'full' ? 1.6 : 1;
  const log = v.scale === 'log';
  const base = { width, height: Math.round(220 * tall), marginLeft: 52, style: { fontSize: '11px' }, grid: false };
  const plotWidth = (left: number) => width - left - 20;
  switch (c.type) {
    case 'line-over-time':
      return {
        plot: [
          { mark: 'lineY', data, x: c.x, y: { sql: c.y }, stroke: BLUE, strokeWidth: 2, tip: true },
          { select: 'intervalX', as: '$filter' },
        ],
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
            { mark: 'barX', data, x: { sql: c.y }, y: c.x, ...BAR, sort: { y: v.sort === 'label' ? 'y' : '-x', limit } },
            { select: 'toggleY', as: '$filter' },
            { select: 'highlight', by: '$filter' },
          ],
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
          { mark: 'barY', data, x: c.x, y: { sql: c.y }, ...BAR, sort },
          { select: 'toggleX', as: '$filter' },
          { select: 'highlight', by: '$filter' },
        ],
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
          { mark: 'barX', data, x: { sql: c.x }, y: c.y, ...BAR, sort: { y: '-x', limit: shown } },
          { select: 'toggleY', as: '$filter' },
          { select: 'highlight', by: '$filter' },
        ],
        ...base, height, marginLeft: left, xGrid: true,
        ...axis('x', { kind: c.x === 'count(*)' ? 'count' : 'quantity', log, max: facts.max, length: plotWidth(left), label: c.xLabel }),
        ...axis('y', { kind: 'category', length: height, label: null, hide: v.labels === 'hide' }),
      };
    }
    case 'histogram': {
      const height = Math.round(300 * tall);
      return {
        plot: [
          { mark: 'rectY', data, x: { bin: c.x }, y: { count: '' }, fill: BLUE, inset: 0.5, tip: true },
          { select: 'intervalX', as: '$filter' },
        ],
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
/** `facts`: per Tile, from Tile facts, so crowded charts get readable defaults and labels get room. */
export function buildSpec(pack: DomainPack, brief: Brief, tiles: Tile[], width: number, facts: Record<string, DrawFacts> = {}): { spec: Spec; charts: ChartInfo[] } {
  const byId = new Map<string, PackChart>(pack.charts(brief).map((c) => [c.id, c]));
  const charts: ChartInfo[] = [];
  for (const t of tiles) {
    if (t.source.kind !== 'brief' || t.view.hidden) continue;
    const c = byId.get(t.source.chartId);
    if (!c) continue;
    const size = t.view.size ?? 'half';
    const f = facts[t.id] ?? {};
    const cell = tidy(toMosaic(c.chart, t.view, pack.viewName, chartWidth(width, size), f));
    const categorical = c.chart.type === 'bar-by-category' || c.chart.type === 'ranked-bars';
    const shown = categorical ? shownCategories(t.view, f.categories) : undefined;
    charts.push({ id: t.id, title: t.view.title || c.title, uses: c.uses, type: c.chart.type, size, shown, total: categorical ? f.categories : undefined, spec: { params, ...cell } });
  }
  // Pair half-width charts side by side; a full-width chart takes its own row.
  const rows: Spec[] = [];
  let pending: Spec[] = [];
  for (const c of charts) {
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
  };
}
