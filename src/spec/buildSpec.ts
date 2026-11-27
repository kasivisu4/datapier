// Brief → Mosaic spec. Deterministic: the same Brief always gives the same dashboard.
// The Domain pack chooses charts from the Chart catalog; this file turns them into Mosaic marks.
import type { Brief } from '../core/types';
import type { CatalogChart, DomainPack } from '../core/pack';

export const BLUE = '#2a78d6';

type Spec = Record<string, unknown>;

export interface ChartInfo {
  id: string;
  title: string;
  uses: string[];
  /** This chart on its own, sharing the `$filter` selection. */
  spec: Spec;
}

const params = { filter: { select: 'crossfilter' } };

function toMosaic(c: CatalogChart, from: string, width: number): Spec {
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
        ...base, xLabel: null, yLabel: c.yLabel, yZero: true, xTickFormat: '%b %y',
      };
    case 'bar-by-category':
      return {
        plot: [
          { mark: 'barY', data, x: c.x, y: { sql: c.y }, fill: BLUE, inset: 2, rx: 2 },
          { select: 'toggleX', as: '$filter' },
          { select: 'highlight', by: '$filter' },
        ],
        ...base, xLabel: null, yLabel: c.yLabel,
      };
    case 'ranked-bars':
      return {
        plot: [
          { mark: 'barX', data, x: { sql: c.x }, y: c.y, fill: BLUE, inset: 1, sort: { y: '-x', limit: 25 } },
          { select: 'toggleY', as: '$filter' },
          { select: 'highlight', by: '$filter' },
        ],
        ...base, height: 300, marginLeft: 90, xLabel: c.xLabel, yLabel: null, yGrid: false, xGrid: true,
      };
    case 'histogram':
      return {
        plot: [
          { mark: 'rectY', data, x: { bin: c.x }, y: { count: '' }, fill: BLUE, inset: 0.5 },
          { select: 'intervalX', as: '$filter' },
        ],
        ...base, height: 300, xLabel: c.xLabel, yLabel: 'Rows',
      };
  }
}

export function buildSpec(pack: DomainPack, brief: Brief, width: number): { spec: Spec; charts: ChartInfo[] } {
  const half = Math.max(260, Math.floor((width - 24) / 2));
  const cells = pack.charts(brief).map((c) => ({ c, cell: toMosaic(c.chart, pack.viewName, half) }));
  const rows: Spec[] = [];
  for (let i = 0; i < cells.length; i += 2) rows.push({ hconcat: cells.slice(i, i + 2).map((x) => x.cell) });
  return {
    charts: cells.map(({ c, cell }) => ({ id: c.id, title: c.title, uses: c.uses, spec: { params, ...cell } })),
    spec: {
      meta: {
        title: `${pack.label} dashboard`,
        description: 'Generated from the Brief. Editing this spec does not change the Brief.',
        brief: Object.fromEntries(brief.order.map((id) => [id, { value: brief.fields[id].value, status: brief.fields[id].status }])),
      },
      params,
      vconcat: rows,
    },
  };
}
