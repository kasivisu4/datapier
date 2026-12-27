// The Layout: which Tiles the dashboard shows, in what order, and how each is drawn.
// It never changes what a number means. Pure: no DOM, no I/O.
import { combinePatches, samePatch, type ChartPatch, type Look } from './chartSpec';
import type { Filter } from './filter';
import type { ControlKind } from './filterControls';
import type { SavedPresets } from './filterPresets';
import type { KpiChoices } from './kpis';

export type TileSource =
  /** A chart the Domain pack builds from the Brief. Follows the Brief. */
  | { kind: 'brief'; chartId: string }
  /** A chart made from a Chart spec (by chart.create, or by hand). Reads the Brief's view through roles, fields and measures. */
  | { kind: 'chart'; /** Set when it is a pinned answer: the question, and how its number is worked out (core/questionSpec.ts). */ asked?: { question: string; explanation: string } }
  /** SQL you wrote and pinned. Outside the Brief. */
  | { kind: 'sql'; sql: string }
  /** SQL a model wrote for a question that a spec can't say. Reads the Brief's view. */
  | { kind: 'answer'; sql: string; question: string; uses: string[] }
  | BlockSource;

/** How a text block looks. A `note` is a scratch note: for the person working here, and never shared or published. */
export const TEXT_STYLES = ['plain', 'callout', 'note'] as const;
export type TextStyle = (typeof TEXT_STYLES)[number];

/** The most characters a text block or note holds. */
export const MAX_TEXT = 4000;

/** Words and controls on the grid, between the charts. */
export type BlockSource =
  /** Date range buttons, segment pills and Reset, in one row. A column left out follows the filters offered beside the charts. */
  | { kind: 'controls'; date?: string; segment?: string }
  | { kind: 'heading'; text: string }
  | { kind: 'text'; text: string; style: TextStyle; /** Written by AI, and nobody has accepted it yet. */ suggested?: true };

/**
 * One line someone wrote about what the data shows. `suggested`: an AI wrote it, and nobody has accepted it yet; under a
 * filter it gives way to a line about the rows on screen (core/takeaway.ts). `rows`: the filters it was written under, by
 * their hash. Left out, it was written for all rows.
 */
export interface Takeaway { text: string; suggested?: true; rows?: string }

/** What stands above the charts. Without a title, the dashboard is named after its file. */
export interface Header { title?: string; takeaway?: Takeaway }

export interface Tile {
  id: string;
  source: TileSource;
  /** What you or the model changed, over the pack's Chart spec (or, for SQL and answer tiles, over a table). */
  patch: ChartPatch;
  /** Suggestions you turned down for this Tile. */
  dismissed?: string[];
  /** One line under the title: what to take from this chart. */
  takeaway?: Takeaway;
}

export interface Layout {
  /** Tiles you placed or changed. Pack charts you never touched are not stored; they appear in pack order. */
  tiles: Tile[];
  /** Dashboard Filters: every chart and KPI shows only rows that pass them all. */
  filters?: Filter[];
  header?: Header;
  /** The columns the dashboard offers to filter by, in order. A person or a model chose them; left out, nobody has. */
  rail?: string[];
  /** What some of them are filtered with, where someone chose. The rest follow their column's type (core/filterControls.ts). */
  controls?: { column: string; as: ControlKind }[];
  /** The suggested filters someone confirmed, changed or removed (core/filterPresets.ts). Left out: nobody reviewed them. */
  presets?: SavedPresets;
  /** How much the headline numbers say, where a person chose (core/kpis.ts). Left out: Auto. */
  kpis?: KpiChoices;
}

export type LayoutOp =
  | { type: 'spec'; tile: string; patch: ChartPatch }
  | { type: 'dismiss'; tile: string; suggestion: string }
  /** Drop every change to a Tile's Chart spec: back to the pack's chart. */
  | { type: 'reset'; tile: string }
  /** `before`: the Tile it goes in front of. Left out, it goes last. */
  | { type: 'add'; tile: Tile; before?: string }
  | { type: 'remove'; tile: string }
  | { type: 'move'; tile: string; to: number }
  /** Put the shown Tiles in this order, in these boxes (see Look). Hidden Tiles keep their place in the order and give up their box. */
  | { type: 'arrange'; tiles: { id: string; at: NonNullable<Look['at']> }[] }
  /** Replace the dashboard Filters. */
  | { type: 'filters'; filters: Filter[] }
  /** Change what a block says or how it looks. */
  | { type: 'block'; tile: string; source: BlockSource }
  | { type: 'takeaway'; tile: string; takeaway: Takeaway | null }
  /** Replace the dashboard's title and takeaway. */
  | { type: 'header'; header: Header }
  /** `controls` left out keeps what was chosen for the columns that stay. */
  | { type: 'rail'; columns: string[]; controls?: { column: string; as: ControlKind }[] }
  /** Replace what was settled about the suggested filters. */
  | { type: 'presets'; presets: SavedPresets }
  | { type: 'kpis'; kpis: KpiChoices };

export const isBlock = (t: Tile): t is Tile & { source: BlockSource } => t.source.kind === 'heading' || t.source.kind === 'text' || t.source.kind === 'controls';
/** What a block says. A control bar says nothing, so it goes by its name. */
export const blockWords = (s: BlockSource) => (s.kind === 'controls' ? 'Control bar' : s.text);
export const isNote = (t: Tile) => t.source.kind === 'text' && t.source.style === 'note';

/** Whether a Tile differs from what its Domain pack draws, apart from where it sits. */
export const isChanged = (t: Tile) => !samePatch(combinePatches(t.patch, { look: { at: null } }), {});

export const emptyLayout = (): Layout => ({ tiles: [] });

/**
 * The Tiles to draw: stored Tiles in their order, plus every pack chart not stored yet, placed
 * after the nearest pack chart that comes before it. A stored Tile whose chart the Brief no longer builds
 * is left out, but kept, so its settings come back if the chart does. `leftOut`: pack charts someone chose
 * not to have, which only show if they are stored.
 */
export function resolveTiles(layout: Layout, chartIds: readonly string[], leftOut?: ReadonlySet<string>): Tile[] {
  const live = new Set(chartIds);
  const out = layout.tiles.filter((t) => t.source.kind !== 'brief' || live.has(t.source.chartId));
  const placed = new Set(out.flatMap((t) => (t.source.kind === 'brief' ? [t.source.chartId] : [])));
  chartIds.forEach((chartId, i) => {
    if (placed.has(chartId) || leftOut?.has(chartId)) return;
    const tile: Tile = { id: chartId, source: { kind: 'brief', chartId }, patch: {} };
    const before = chartIds.slice(0, i).findLast((id) => placed.has(id));
    const prev = out.findIndex((t) => t.source.kind === 'brief' && t.source.chartId === before);
    out.splice(prev + 1, 0, tile);
    placed.add(chartId);
  });
  return out;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function insert(tiles: Tile[], tile: Tile, before?: string): Tile[] {
  const to = before === undefined ? -1 : tiles.findIndex((t) => t.id === before);
  return to < 0 ? [...tiles, tile] : [...tiles.slice(0, to), tile, ...tiles.slice(to)];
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
      return tiles.some((t) => t.id === op.tile.id) ? layout : { ...layout, tiles: insert(tiles, op.tile, op.before) };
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
    case 'block': {
      if (at < 0 || !isBlock(tiles[at]) || same(tiles[at].source, op.source)) return layout;
      return { ...layout, tiles: tiles.map((t, i) => (i === at ? { ...t, source: op.source } : t)) };
    }
    case 'takeaway': {
      if (at < 0 || same(tiles[at].takeaway ?? null, op.takeaway)) return layout;
      const { takeaway: _, ...rest } = tiles[at];
      return { ...layout, tiles: tiles.map((t, i) => (i === at ? { ...rest, ...(op.takeaway ? { takeaway: op.takeaway } : {}) } : t)) };
    }
    case 'header': {
      const header = JSON.parse(JSON.stringify(op.header)) as Header;
      if (same(layout.header ?? {}, header)) return layout;
      const { header: _, ...rest } = layout;
      return Object.keys(header).length ? { ...rest, header } : rest;
    }
    case 'kpis': {
      const { kpis: was = {}, ...rest } = layout;
      return same(was, op.kpis) ? layout : Object.keys(op.kpis).length ? { ...rest, kpis: op.kpis } : rest;
    }
    case 'presets': {
      const { presets: was = { kept: [], removed: [] }, ...rest } = layout;
      return same(was, op.presets) ? layout : op.presets.kept.length || op.presets.removed.length ? { ...rest, presets: op.presets } : rest;
    }
    case 'rail': {
      const columns = [...new Set(op.columns)];
      const { controls: was = [], ...rest } = layout;
      const controls = (op.controls ?? was).filter((c) => columns.includes(c.column));
      return same(layout.rail ?? null, columns) && same(was, controls) ? layout : { ...rest, rail: columns, ...(controls.length ? { controls } : {}) };
    }
  }
}
