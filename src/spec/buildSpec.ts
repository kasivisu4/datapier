// Brief + Layout → Mosaic spec. Deterministic: the same Brief and Layout always give the same dashboard.
// The Domain pack chooses charts from the Chart catalog; each Tile's view says how to draw it.
import type { Brief } from '../core/types';
import type { CatalogChart, DomainPack, PackChart } from '../core/pack';
import type { Tile, TileView } from '../core/layout';

export const BLUE = '#2a78d6';

type Spec = Record<string, unknown>;

export interface ChartInfo {
  /** The Tile's id. */
  id: string;
  title: string;
  uses: string[];
  type: CatalogChart['type'];
  size: 'half' | 'full';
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

/** Symlog, not log: it draws zeros, which counts and sums often have. */
const scale = (v: TileView) => (v.scale === 'log' ? 'symlog' : undefined);

function xLabels(v: TileView): Spec {
  if (v.labels === 'hide') return { xAxis: null };
  if (v.labels === 'rotate') return { xTickRotate: -40, marginBottom: 72 };
  return {};
}

function toMosaic(c: CatalogChart, v: TileView, from: string, width: number): Spec {
  const data = { from, filterBy: '$filter' };
  const base = { width, height: 220, marginLeft: 52, style: { fontSize: '11px' }, grid: false, yGrid: true };
  switch (c.type) {
    case 'line-over-time':
      return {
        plot: [
          { mark: 'lineY', data, x: c.x, y: { sql: c.y }, stroke: BLUE, strokeWidth: 2 },
          { mark: 'dot', data, x: c.x, y: { sql: c.y }, fill: BLUE, r: 2.5 },
          { select: 'intervalX', as: '$filter' },
        ],
        ...base, xLabel: null, yLabel: c.yLabel, yZero: true, xTickFormat: '%b %y', yScale: scale(v), ...xLabels(v),
      };
    case 'bar-by-category': {
      const sort = v.topN ? { x: '-y', limit: v.topN } : v.sort === 'value' ? { x: '-y' } : undefined;
      return {
        plot: [
          { mark: 'barY', data, x: c.x, y: { sql: c.y }, fill: BLUE, inset: 2, rx: 2, sort },
          { select: 'toggleX', as: '$filter' },
          { select: 'highlight', by: '$filter' },
        ],
        ...base, xLabel: null, yLabel: c.yLabel, yScale: scale(v), ...xLabels(v),
      };
    }
    case 'ranked-bars':
      return {
        plot: [
          { mark: 'barX', data, x: { sql: c.x }, y: c.y, fill: BLUE, inset: 1, sort: { y: '-x', limit: v.topN ?? 25 } },
          { select: 'toggleY', as: '$filter' },
          { select: 'highlight', by: '$filter' },
        ],
        ...base, height: 300, marginLeft: v.labels === 'hide' ? 20 : 90, xLabel: c.xLabel, yLabel: null, yGrid: false, xGrid: true,
        xScale: scale(v), ...(v.labels === 'hide' ? { yAxis: null } : {}),
      };
    case 'histogram':
      return {
        plot: [
          { mark: 'rectY', data, x: { bin: c.x }, y: { count: '' }, fill: BLUE, inset: 0.5 },
          { select: 'intervalX', as: '$filter' },
        ],
        ...base, height: 300, xLabel: c.xLabel, yLabel: 'Rows', yScale: scale(v), ...xLabels(v),
      };
  }
}

/** Drop undefined options, so the spec stays clean and comparable. */
const tidy = (spec: Spec): Spec => JSON.parse(JSON.stringify(spec));

/** The pack's charts for the Brief, in Tile order, drawn as each Tile's view says. Hidden Tiles are left out. */
export function buildSpec(pack: DomainPack, brief: Brief, tiles: Tile[], width: number): { spec: Spec; charts: ChartInfo[] } {
  const half = Math.max(260, Math.floor((width - 24) / 2));
  const byId = new Map<string, PackChart>(pack.charts(brief).map((c) => [c.id, c]));
  const charts: ChartInfo[] = [];
  for (const t of tiles) {
    if (t.source.kind !== 'brief' || t.view.hidden) continue;
    const c = byId.get(t.source.chartId);
    if (!c) continue;
    const size = t.view.size ?? 'half';
    const cell = tidy(toMosaic(c.chart, t.view, pack.viewName, size === 'full' ? Math.max(half, width) : half));
    charts.push({ id: t.id, title: t.view.title || c.title, uses: c.uses, type: c.chart.type, size, spec: { params, ...cell } });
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
