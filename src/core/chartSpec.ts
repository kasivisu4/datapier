// Chart spec: what a Tile shows, in DataPier's own small chart language. The model and the person
// write these; spec/compile.ts turns them into Mosaic specs. Pure: no DOM, no I/O.
import type { Filter } from './filter';

/** `point`: a dot plot, one dot per category on an axis zoomed to the data, with the overall value marked. */
export type Mark = 'bar' | 'point' | 'line' | 'histogram' | 'number' | 'table';
export const MARKS: readonly Mark[] = ['bar', 'point', 'line', 'histogram', 'number', 'table'];

export type Aggregate = 'count' | 'sum' | 'mean' | 'median' | 'min' | 'max' | 'distinct';
export const AGGREGATES: readonly Aggregate[] = ['count', 'sum', 'mean', 'median', 'min', 'max', 'distinct'];

export type TimeUnit = 'year' | 'quarter' | 'month' | 'week' | 'day';
export const TIME_UNITS: readonly TimeUnit[] = ['year', 'quarter', 'month', 'week', 'day'];

/**
 * What a channel draws. A Brief role follows the Brief ("the state column, whichever it is"); a field is
 * one column, pinned on purpose; a measure is a governed number published by the pack.
 */
export type ChannelRef = { role: string } | { field: string } | { measure: string };

export type Channel = ChannelRef & {
  /** For a field: how its values combine. A measure already says how. */
  aggregate?: Aggregate;
  /** Numbers into ranges: true for automatic, or a number of bins. */
  bin?: true | number;
  /** Dates grouped by this unit. */
  time?: TimeUnit;
  /** For a category: order by value (largest first), or by label. */
  sort?: 'value' | 'label';
  /** For a category: show the largest N. 0 means every category, chosen on purpose. */
  top?: number;
  /** Axis title; defaults to the measure's or field's name. */
  label?: string;
  /** For a value: show it as the difference from the overall value, so small gaps between categories show. */
  relative?: 'average';
};

/** The data colors, in the order color groups take them. Validated together for color-vision deficiency, so never add one by eye. */
export const HUES = { blue: '#0088fe', orange: '#eb6834', teal: '#1baf7a', yellow: '#eda100', pink: '#e87ba4', green: '#008300', violet: '#6250d6', red: '#e34948' } as const;
export type Hue = keyof typeof HUES;
export const HUE_NAMES = Object.keys(HUES) as Hue[];

/** How a chart is drawn, separate from what it shows. */
export interface Look {
  scale?: 'linear' | 'log';
  labels?: 'auto' | 'rotate' | 'hide';
  /** The data color of a chart without color groups; blue unless chosen. */
  hue?: Hue;
  /** A line with its area shaded down to zero. */
  area?: boolean;
  /** How a line gets from one point to the next. A smooth one still goes through every point, and never past it. */
  curve?: 'straight' | 'smooth';
  /** Grid lines behind the marks: there unless turned off. */
  grid?: boolean;
  /**
   * Where it sits on the dashboard's grid, 12 columns wide: its left column, its top row, and how many of each it
   * covers (`h` 0: as tall as it needs). Set for every shown Tile as soon as one is moved or resized.
   */
  at?: { x: number; y: number; w: number; h: number } | null;
  /** Before anything was moved: its share of a dashboard row, in percent. 50 (two side by side) unless changed, 100 for a row of its own. */
  width?: number;
  /** Before anything was moved: its plot height, in pixels. Left out or 0: as tall as it needs. */
  height?: number;
  hidden?: boolean;
}

/**
 * Annotations on a chart. Text a model or person writes may not contain numbers: every number on a
 * chart comes from the data (printed values) or from an explicit parameter (where a line sits).
 */
export type Note =
  /** Emphasize some categories and fade the rest, printing their values: by rank (worked out from the data each time) or by name. */
  | { kind: 'highlight'; top?: number; bottom?: number; categories?: string[] }
  /** A short note beside one category's mark, with its value printed from the data. */
  | { kind: 'callout'; category: string; text: string }
  /** A labelled line across the value axis: at a value you give (a target or threshold), or at the overall value. */
  | { kind: 'line'; value: number | 'overall'; label: string };

export const NOTE_KINDS = ['highlight', 'callout', 'line'] as const;

/** A number written as text: on a chart, numbers come from the data, never from someone's sentence. */
export const hasNumber = (text: string) => /\d/.test(text);

/**
 * Zoomed in on part of a chart: what it is grouped by there, and the part itself, from `min` up to but not
 * including `max`. Dates are ISO text. The chart's own channels stay as they were, so zooming out brings them back.
 */
export interface DrillStep { at: 'x' | 'y'; channel: Channel; min: string | number; max: string | number }

export interface ChartSpec {
  mark: Mark;
  x?: Channel;
  y?: Channel;
  /** Groups within a chart, up to 8 categories (more fold into "Other"). */
  color?: Channel;
  title?: string;
  look?: Look;
  notes?: Note[];
  /** This chart's own Filters, on top of the dashboard's. */
  filter?: Filter[];
  /** How far it is zoomed in: each step is a part of the one before. */
  drill?: DrillStep[];
}

/**
 * The chart as it is drawn. Zoomed in, its axis is the last step's, in the order chosen for the whole chart.
 * Notes about one category, and lines at a value, were made for the whole chart: they wait until it is back.
 */
export function drawnSpec(spec: ChartSpec): ChartSpec {
  const last = spec.drill?.at(-1);
  if (!last) return spec;
  const { role: _r, field: _f, measure: _m, time: _t, aggregate: _a, ...kept } = (spec[last.at] ?? {}) as Record<string, unknown>;
  const notes = spec.notes?.filter((n) => (n.kind === 'line' ? n.value === 'overall' : n.kind === 'highlight' && !n.categories?.length));
  const { notes: _n, ...rest } = spec;
  return { ...rest, ...(notes?.length ? { notes } : {}), [last.at]: { ...last.channel, ...kept } };
}

/**
 * A change to a Chart spec. A channel in a patch replaces that whole channel (it is one thought:
 * "what goes on y"); null removes it. `look` merges key by key. Other keys replace.
 */
export interface ChartPatch {
  mark?: Mark;
  x?: Channel | null;
  y?: Channel | null;
  color?: Channel | null;
  title?: string | null;
  look?: Look;
  /** Replaces the whole list; null removes every note. */
  notes?: Note[] | null;
  /** Replaces the chart's Filters; null removes them. */
  filter?: Filter[] | null;
  /** Replaces how far it is zoomed in; null zooms all the way out. */
  drill?: DrillStep[] | null;
}

const CHANNELS = ['x', 'y', 'color'] as const;
export type ChannelName = (typeof CHANNELS)[number];

export function applyPatch(base: ChartSpec, patch: ChartPatch | undefined): ChartSpec {
  if (!patch) return base;
  const out: ChartSpec = { ...base, look: { ...base.look, ...patch.look } };
  if (patch.mark) out.mark = patch.mark;
  if (patch.title !== undefined) {
    if (patch.title === null || patch.title === '') delete out.title;
    else out.title = patch.title;
  }
  for (const ch of CHANNELS) {
    if (!(ch in patch)) continue;
    const v = patch[ch];
    if (v === null) delete out[ch];
    else if (v) out[ch] = v;
  }
  if ('notes' in patch) {
    if (patch.notes && patch.notes.length) out.notes = patch.notes;
    else delete out.notes;
  }
  if ('filter' in patch) {
    if (patch.filter && patch.filter.length) out.filter = patch.filter;
    else delete out.filter;
  }
  if ('drill' in patch) {
    if (patch.drill && patch.drill.length) out.drill = patch.drill;
    else delete out.drill;
  }
  return tidyLook(out);
}

/** Two patches as one: the later one wins channel by channel, and its look keys win one by one. */
export function combinePatches(a: ChartPatch, b: ChartPatch): ChartPatch {
  const out: ChartPatch = { ...a, ...b, look: { ...a.look, ...b.look } };
  return cleanPatch(out);
}

/** Drop settings that are back to their default, so undoing by hand leaves no trace. */
export function cleanPatch(p: ChartPatch): ChartPatch {
  const out: ChartPatch = {};
  if (p.mark) out.mark = p.mark;
  if (p.title !== undefined && p.title !== '') out.title = p.title;
  for (const ch of CHANNELS) if (ch in p) out[ch] = p[ch];
  if ('notes' in p) out.notes = p.notes;
  if ('filter' in p) out.filter = p.filter;
  if (p.drill?.length) out.drill = p.drill;
  const look = cleanLook(p.look ?? {});
  if (Object.keys(look).length) out.look = look;
  return out;
}

function cleanLook(l: Look): Look {
  const out: Look = {};
  if (l.scale && l.scale !== 'linear') out.scale = l.scale;
  if (l.labels && l.labels !== 'auto') out.labels = l.labels;
  if (l.hue && l.hue !== 'blue') out.hue = l.hue;
  // Kept when false too: a chart can come shaded, and then unshaded is a change.
  if (l.area !== undefined) out.area = l.area;
  if (l.curve && l.curve !== 'straight') out.curve = l.curve;
  if (l.grid === false) out.grid = false;
  if (l.width && l.width !== 50) out.width = l.width;
  if (l.height) out.height = l.height;
  if (l.at) out.at = l.at;
  if (l.hidden) out.hidden = true;
  return out;
}

function tidyLook(s: ChartSpec): ChartSpec {
  const look = cleanLook(s.look ?? {});
  const out = { ...s };
  if (Object.keys(look).length) out.look = look;
  else delete out.look;
  return out;
}

const key = (v: unknown) => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));
export const samePatch = (a: ChartPatch, b: ChartPatch) => key(cleanPatch(a)) === key(cleanPatch(b));

export const refName = (c: ChannelRef): string => ('role' in c ? c.role : 'field' in c ? c.field : c.measure);
export const refKind = (c: ChannelRef): 'role' | 'field' | 'measure' => ('role' in c ? 'role' : 'field' in c ? 'field' : 'measure');

/** A channel that groups (no measure, no aggregate): the categories or dates a chart is drawn over. */
export const isDimension = (c?: Channel): boolean => !!c && !('measure' in c) && !c.aggregate;

/** A channel that measures: a measure, or a column with an aggregate. */
export const isValue = (c?: Channel): boolean => !!c && ('measure' in c || !!c.aggregate);

/** The category channel of a bar chart, which holds its order and limit. */
export function categoryChannel(spec: ChartSpec): ChannelName | null {
  if (spec.mark !== 'bar' && spec.mark !== 'point') return null;
  return isDimension(spec.x) ? 'x' : isDimension(spec.y) ? 'y' : null;
}

/** The settings people change by hand, read off a spec: for menus, prompts and the model's view of the dashboard. */
export function settingsOf(spec: ChartSpec) {
  const cat = categoryChannel(spec);
  const c = cat ? spec[cat] : undefined;
  return {
    mark: spec.mark,
    title: spec.title,
    hidden: !!spec.look?.hidden,
    // Where it was put by hand counts: twelfths of the page, and rows of 24 px with gaps of 16.
    width: spec.look?.at ? Math.round((spec.look.at.w / 12) * 100) : spec.look?.width ?? 50,
    height: spec.look?.at ? Math.max(0, spec.look.at.h * 40 - 16) : spec.look?.height ?? 0,
    at: spec.look?.at ?? undefined,
    scale: spec.look?.scale ?? 'linear',
    labels: spec.look?.labels ?? 'auto',
    hue: spec.look?.hue ?? 'blue',
    area: !!spec.look?.area,
    curve: spec.look?.curve ?? 'straight',
    grid: spec.look?.grid !== false,
    top: c?.top,
    sort: c?.sort,
  };
}

/** A patch that changes the category channel's order or limit, keeping what it draws. */
export function categoryPatch(spec: ChartSpec, change: Pick<Channel, 'top' | 'sort'>): ChartPatch | null {
  const cat = categoryChannel(spec);
  if (!cat) return null;
  const next = { ...spec[cat]!, ...change } as Channel;
  for (const k of ['top', 'sort'] as const) if (next[k] === undefined) delete next[k];
  return { [cat]: next };
}

/** The value channel (a measure, or a field with an aggregate) of a bar or dot chart. */
export function valueChannel(spec: ChartSpec): ChannelName | null {
  if (spec.mark !== 'bar' && spec.mark !== 'point') return null;
  return isValue(spec.y) ? 'y' : isValue(spec.x) ? 'x' : null;
}

/** A patch that shows the value as is, or as the difference from the overall value. */
export function relativePatch(spec: ChartSpec, relative: boolean): ChartPatch | null {
  const v = valueChannel(spec);
  if (!v) return null;
  const next = { ...spec[v]! } as Channel;
  if (relative) next.relative = 'average';
  else delete next.relative;
  return { [v]: next };
}
