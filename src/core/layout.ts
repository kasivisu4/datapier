// The Layout: which Tiles the dashboard shows, in what order, and how each is drawn.
// It never changes what a number means. Pure: no DOM, no I/O.

export type TileSource =
  /** A chart the Domain pack builds from the Brief. Follows the Brief. */
  | { kind: 'brief'; chartId: string }
  /** SQL you wrote and pinned. Outside the Brief. */
  | { kind: 'sql'; sql: string }
  /** SQL a model wrote for a question. Reads the Brief's view. */
  | { kind: 'answer'; sql: string; question: string; uses: string[] };

export type TileChart = 'line' | 'bar' | 'table' | 'number';

export interface TileView {
  title?: string;
  hidden?: boolean;
  size?: 'half' | 'full';
  scale?: 'linear' | 'log';
  /** Show only the N largest categories. */
  topN?: number;
  sort?: 'value' | 'label';
  labels?: 'auto' | 'rotate' | 'hide';
  /** For SQL and answer tiles, which small chart draws the rows. */
  chart?: TileChart;
  /** Suggestions you turned down for this Tile. */
  dismissed?: string[];
}

export interface Tile {
  id: string;
  source: TileSource;
  view: TileView;
}

export interface Layout {
  /** Tiles you placed or changed. Pack charts you never touched are not stored; they appear in pack order. */
  tiles: Tile[];
}

export type LayoutOp =
  | { type: 'view'; tile: string; patch: TileView }
  | { type: 'add'; tile: Tile }
  | { type: 'remove'; tile: string }
  | { type: 'move'; tile: string; to: number };

export const emptyLayout = (): Layout => ({ tiles: [] });

/**
 * The Tiles to draw: stored Tiles in their order, plus every pack chart not stored yet, placed
 * after the pack chart that comes before it. A stored Tile whose chart the Brief no longer builds
 * is left out, but kept, so its settings come back if the chart does.
 */
export function resolveTiles(layout: Layout, chartIds: readonly string[]): Tile[] {
  const live = new Set(chartIds);
  const out = layout.tiles.filter((t) => t.source.kind !== 'brief' || live.has(t.source.chartId));
  const placed = new Set(out.flatMap((t) => (t.source.kind === 'brief' ? [t.source.chartId] : [])));
  chartIds.forEach((chartId, i) => {
    if (placed.has(chartId)) return;
    const tile: Tile = { id: chartId, source: { kind: 'brief', chartId }, view: {} };
    const prev = i === 0 ? -1 : out.findIndex((t) => t.source.kind === 'brief' && t.source.chartId === chartIds[i - 1]);
    out.splice(prev + 1, 0, tile);
    placed.add(chartId);
  });
  return out;
}

/** `current` is what `resolveTiles` returns now, so an op can target a pack chart that was never stored. */
export function reduceLayout(layout: Layout, op: LayoutOp, current: Tile[]): Layout {
  // Store every visible Tile, keeping stored ones that are currently out of view at the end.
  const shown = new Set(current.map((t) => t.id));
  const tiles = [...current, ...layout.tiles.filter((t) => !shown.has(t.id))];
  const at = tiles.findIndex((t) => t.id === ('tile' in op && typeof op.tile === 'string' ? op.tile : ''));
  switch (op.type) {
    case 'view': {
      if (at < 0) return layout;
      const view = clean({ ...tiles[at].view, ...op.patch });
      if (sameView(view, tiles[at].view)) return layout;
      return { tiles: tiles.map((t, i) => (i === at ? { ...t, view } : t)) };
    }
    case 'add':
      return tiles.some((t) => t.id === op.tile.id) ? layout : { tiles: [...tiles, op.tile] };
    case 'remove':
      // A pack chart can only be hidden: the Brief builds it, so removing it would bring it straight back.
      return at < 0 || tiles[at].source.kind === 'brief' ? layout : { tiles: tiles.filter((_, i) => i !== at) };
    case 'move': {
      if (at < 0) return layout;
      const to = Math.max(0, Math.min(current.length - 1, op.to));
      if (to === at) return layout;
      const next = [...tiles];
      const [t] = next.splice(at, 1);
      next.splice(to, 0, t);
      return { tiles: next };
    }
  }
}

/** Drop settings that are back to their default, so "undo by hand" leaves no trace. */
function clean(view: TileView): TileView {
  const out: TileView = {};
  for (const [k, v] of Object.entries(view) as [keyof TileView, unknown][]) {
    if (v === undefined || v === '' || v === false || (Array.isArray(v) && v.length === 0)) continue;
    if ((k === 'scale' && v === 'linear') || (k === 'labels' && v === 'auto') || (k === 'size' && v === 'half')) continue;
    (out as Record<string, unknown>)[k] = v;
  }
  return out;
}

const key = (v: TileView) => JSON.stringify(Object.entries(clean(v)).sort(([x], [y]) => x.localeCompare(y)));
const sameView = (a: TileView, b: TileView) => key(a) === key(b);
