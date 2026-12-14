// The Layout: which Tiles the dashboard shows, in what order, and how each is drawn.
// It never changes what a number means. Pure: no DOM, no I/O.
import { combinePatches, samePatch, type ChartPatch, type Look } from './chartSpec';
import type { Filter } from './filter';

export type TileSource =
  /** A chart the Domain pack builds from the Brief. Follows the Brief. */
  | { kind: 'brief'; chartId: string }
  /** A chart made from a Chart spec (by chart.create, or by hand). Reads the Brief's view through roles, fields and measures. */
  | { kind: 'chart' }
  /** SQL you wrote and pinned. Outside the Brief. */
  | { kind: 'sql'; sql: string }
  /** SQL a model wrote for a question. Reads the Brief's view. */
  | { kind: 'answer'; sql: string; question: string; uses: string[] };

export interface Tile {
  id: string;
  source: TileSource;
  /** What you or the model changed, over the pack's Chart spec (or, for SQL and answer tiles, over a table). */
  patch: ChartPatch;
  /** Suggestions you turned down for this Tile. */
  dismissed?: string[];
}

export interface Layout {
  /** Tiles you placed or changed. Pack charts you never touched are not stored; they appear in pack order. */
  tiles: Tile[];
  /** Dashboard Filters: every chart and KPI shows only rows that pass them all. */
  filters?: Filter[];
}

export type LayoutOp =
  | { type: 'spec'; tile: string; patch: ChartPatch }
  | { type: 'dismiss'; tile: string; suggestion: string }
  /** Drop every change to a Tile's Chart spec: back to the pack's chart. */
  | { type: 'reset'; tile: string }
  | { type: 'add'; tile: Tile }
  | { type: 'remove'; tile: string }
  | { type: 'move'; tile: string; to: number }
  /** Put the shown Tiles in this order, in these boxes (see Look). Hidden Tiles keep their place in the order and give up their box. */
  | { type: 'arrange'; tiles: { id: string; at: NonNullable<Look['at']> }[] }
  /** Replace the dashboard Filters. */
  | { type: 'filters'; filters: Filter[] };

/** Whether a Tile differs from what its Domain pack draws, apart from where it sits. */
export const isChanged = (t: Tile) => !samePatch(combinePatches(t.patch, { look: { at: null } }), {});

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
    const tile: Tile = { id: chartId, source: { kind: 'brief', chartId }, patch: {} };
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
    case 'spec': {
      if (at < 0) return layout;
      const patch = combinePatches(tiles[at].patch, op.patch);
      if (samePatch(patch, tiles[at].patch)) return layout;
      return { ...layout, tiles: tiles.map((t, i) => (i === at ? { ...t, patch } : t)) };
    }
    case 'reset': {
      if (at < 0 || !isChanged(tiles[at])) return layout;
      // Its place is the dashboard's, not the chart's: it stays where it was put.
      const box = tiles[at].patch.look?.at;
      return { ...layout, tiles: tiles.map((t, i) => (i === at ? { ...t, patch: box ? { look: { at: box } } : {} } : t)) };
    }
    case 'dismiss': {
      if (at < 0 || tiles[at].dismissed?.includes(op.suggestion)) return layout;
      return { ...layout, tiles: tiles.map((t, i) => (i === at ? { ...t, dismissed: [...(t.dismissed ?? []), op.suggestion] } : t)) };
    }
    case 'add':
      return tiles.some((t) => t.id === op.tile.id) ? layout : { ...layout, tiles: [...tiles, op.tile] };
    case 'remove':
      // A pack chart can only be hidden: the Brief builds it, so removing it would bring it straight back.
      return at < 0 || tiles[at].source.kind === 'brief' ? layout : { ...layout, tiles: tiles.filter((t) => t !== tiles[at]) };
    case 'move': {
      if (at < 0) return layout;
      const to = Math.max(0, Math.min(current.length - 1, op.to));
      if (to === at) return layout;
      const next = tiles.filter((t) => t !== tiles[at]);
      next.splice(to, 0, tiles[at]);
      return { ...layout, tiles: next };
    }
    case 'arrange': {
      const byId = new Map(tiles.map((t) => [t.id, t]));
      const boxed = (t: Tile, at: Look['at']): Tile => ({ ...t, patch: combinePatches(t.patch, { look: { at, width: 50, height: 0 } }) });
      const order = op.tiles.filter((x) => byId.has(x.id));
      const named = new Set(order.map((x) => x.id));
      const placed = order.map((x) => boxed(byId.get(x.id)!, x.at));
      const next = tiles.map((t) => (named.has(t.id) ? placed.shift()! : t.patch.look?.at ? boxed(t, null) : t));
      return next.every((t, i) => t.id === tiles[i].id && samePatch(t.patch, tiles[i].patch)) ? layout : { ...layout, tiles: next };
    }
    case 'filters': {
      if (JSON.stringify(layout.filters ?? []) === JSON.stringify(op.filters)) return layout;
      const { filters: _, ...rest } = layout;
      return op.filters.length ? { ...rest, filters: op.filters } : rest;
    }
  }
}
