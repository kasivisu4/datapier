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
  /** For a count or a sum: show it as a percent of the total over the rows the chart reads. */
  share?: 'total';
};

/** @guide charts 15 Lists
 * A bar chart can be drawn as a list: a row for each category, with its value, how many rows it has, and a bar. Tick rows to select them, and every other chart and the headline numbers follow, as with a click on a bar. A list's own numbers don't narrow when you tick it, so you can still see the categories you left out.
 *
 * Choose [[List]] on the [[Mark]] tab of a chart's options, or ask for one ("show region as a list"). Only a bar chart without color groups can be a list.
 */

/** @guide charts 20 Highlights, notes and target lines
 * On the [[Mark]] tab, mark the highest or lowest, put a few words beside one category, or draw a line at a target.
 *
 * [[Add text]] puts a few words on the chart itself. Drag them where they fit, or move them with the arrow keys. They stay on the plot at any size, and step aside while you are zoomed in.
 *
 * You can't type a number into a note: numbers on a chart are printed from the data, so a note can't contradict it. A target line takes the value you give it.
 */

/** @guide specs 0
 * A chart spec says what a chart shows. A model and Claude write these when they make or change a chart, and DataPier works out the axes, labels and layout.
 *
 * ```json
 * { "mark": "bar", "x": { "measure": "total" }, "y": { "role": "category", "top": 10 } }
 * ```
 *
 * `x`, `y` and `color` each name one thing: a `measure`, which is a number with a fixed definition; a `role`, which is whatever column plays that part in the [Brief](brief); or a `field`, which is one column by name.
 *
 * {{chartSpec}}
 */

/**
 * What a chart is drawn in unless told otherwise. These are the light colors of the Minimal palette, and what a spec
 * says; on screen index.css shows each in the palette and theme in use. So each has to be a color nothing else is drawn
 * in: the first two groups are one step off the bar and line colors, which no eye can tell.
 */
export const PRIMARY = '#3f3f46';
export const LINE = '#4f46e5';
/** The colors of groups, in the order they take them. Checked for color blindness, so never add one by eye. */
export const SERIES = ['#3f3f47', '#4f46e6', '#0d9488', '#d97706', '#005c00', '#9a1c79', '#378eff', '#7f6d07'] as const;

/** The colors one chart can be given by hand, whatever the palette. The dark theme draws each a step lighter: see `--hue-…` in index.css. */
export const HUES = { blue: '#4269d0', orange: '#e8703a', teal: '#1ba98c', yellow: '#e0a11b', pink: '#e57ba8', green: '#2b8a3e', violet: '#7f56d9', red: '#d9484b' } as const;
export type Hue = keyof typeof HUES;
export const HUE_NAMES = Object.keys(HUES) as Hue[];
/** `palette`: the color the palette gives it. */
export const HUE_CHOICES = ['palette', ...HUE_NAMES] as const;

/** @guide charts 5 Scales
 * A scale turns a value into a place on an axis, or into a color. It sits with its axis on the [[Style]] tab. The scales are [Observable Plot's](https://observablehq.com/plot/features/scales).
 *
 * | Scale | Good for |
 * | --- | --- |
 * | Linear | Most numbers |
 * | Square root | Some values much larger than others, with zeros |
 * | Log | Values that differ by tens or thousands of times. Zero still has a place |
 *
 * [[Range]] fixes where an axis starts and ends, so it stays put while you filter. Bars always start at zero, because their length is the value: use dots or a line to start higher.
 *
 * Color can be one color, a color for each group, or a ramp from a low number to a high one.
 */

/** How values are spread along an axis. `log` also has a place for zero, as Plot's symlog has, wherever zero can be drawn. */
export const SCALE_TYPES = ['linear', 'sqrt', 'log'] as const;
export type ScaleType = (typeof SCALE_TYPES)[number];

/** Observable Plot's color schemes for groups. Each has room for every group a chart may have. */
export const GROUP_SCHEMES = ['observable10', 'tableau10', 'category10', 'dark2', 'set2'] as const;
/** Its schemes from low to high, for coloring by a number. */
export const RAMP_SCHEMES = ['blues', 'greens', 'oranges', 'purples', 'ylgnbu', 'ylorrd', 'viridis', 'cividis'] as const;
export type Scheme = (typeof GROUP_SCHEMES)[number] | (typeof RAMP_SCHEMES)[number];
export const isRamp = (s: Scheme) => (RAMP_SCHEMES as readonly string[]).includes(s);
/** The part of a ramp that is used: its palest and darkest steps would be lost on light or dark paper. */
export const rampRange = (s: Scheme): [number, number] => (/^(blue|green|orange|purple)s$/.test(s) ? [0.25, 0.9] : [0.1, 0.95]);

/** One axis. What is left out is worked out from the data; in a patch, null goes back to that. */
export interface AxisScale {
  type?: ScaleType;
  min?: number | null;
  max?: number | null;
  /** For lines and dots: whether the axis reaches down to zero. Lines do and dots don't, unless said. */
  zero?: boolean | null;
}

/**
 * How values become places and colors. Named by what they measure, not by x or y, so turning a chart on its
 * side leaves them alone.
 */
export interface Scales {
  /** The axis of the chart's value; on a histogram, of the number it spreads out. */
  value?: AxisScale;
  /** On a histogram: the axis that counts rows. */
  rows?: Pick<AxisScale, 'type' | 'max'>;
  color?: { scheme?: Scheme | null };
}

/** How a chart is drawn, separate from what it shows. */
export interface Look {
  labels?: 'auto' | 'rotate' | 'hide';
  /** The data color of a chart without color groups; the palette's unless chosen. */
  hue?: Hue | 'palette';
  /** A line with its area shaded down to zero. */
  area?: boolean;
  /** How a line gets from one point to the next. A smooth one still goes through every point, and never past it. */
  curve?: 'straight' | 'smooth';
  /** Grid lines behind the marks: there unless turned off. */
  grid?: boolean;
  /**
   * A bar chart drawn as a list: a row per category with its value, its share of the rows, a bar, and a tick box
   * that selects it on every other chart. The same data as the bars; only the drawing differs. In a patch, null
   * draws bars again.
   */
  as?: 'list' | null;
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
  | { kind: 'line'; value: number | 'overall'; label: string }
  /** A few words anywhere on the plot. `x` and `y`: how far across and down the room there is, 0 to 100. */
  | { kind: 'text'; text: string; x: number; y: number };

/** The most characters of words placed on a chart: more belongs in a text block beside it. */
export const MAX_ON_CHART = 120;
/** Where they go when nobody said: the top right, where most charts have the least. */
export const ON_CHART = { x: 100, y: 0 } as const;

export const NOTE_KINDS = ['highlight', 'callout', 'line', 'text'] as const;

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
  scales?: Scales;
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
 * "what goes on y"); null removes it. `look` and each scale merge key by key. Other keys replace.
 */
export interface ChartPatch {
  mark?: Mark;
  x?: Channel | null;
  y?: Channel | null;
  color?: Channel | null;
  title?: string | null;
  scales?: Scales;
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
  const out: ChartSpec = { ...base, look: { ...base.look, ...patch.look }, scales: mergeScales(base.scales, patch.scales) };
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
  const out: ChartPatch = { ...a, ...b, look: { ...a.look, ...b.look }, scales: mergeScales(a.scales, b.scales) };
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
  const look = cleanLook(p.look ?? {}), scales = mergeScales(p.scales);
  if (Object.keys(look).length) out.look = look;
  if (scales) out.scales = scales;
  return out;
}

/** Two sets of scales as one, the later winning setting by setting. What is back to its default is left out. */
function mergeScales(a?: Scales, b?: Scales): Scales | undefined {
  const out: Record<string, unknown> = {};
  for (const k of ['value', 'rows', 'color'] as const) {
    const set = Object.entries({ ...a?.[k], ...b?.[k] }).filter(([name, v]) => v != null && !(name === 'type' && v === 'linear'));
    if (set.length) out[k] = Object.fromEntries(set);
  }
  return Object.keys(out).length ? (out as Scales) : undefined;
}

/** What the value axis measures: a range chosen for it means nothing on another. */
const measured = (s: ChartSpec) => key([s.mark === 'histogram' ? s.x : isValue(s.y) ? s.y : isValue(s.x) ? s.x : null].map((c) => c && { ...c, label: 0, bin: 0 }));

/** A patch that also drops the scale settings its change leaves without a meaning, unless it gives new ones. */
export function fitScales(spec: ChartSpec, patch: ChartPatch): ChartPatch {
  const had = spec.scales;
  if (!had) return patch;
  const next = applyPatch(spec, patch), bars = next.mark === 'bar', hist = next.mark === 'histogram';
  const moved = measured(next) !== measured(spec);
  const value: AxisScale = {
    ...(had.value?.min != null && (moved || (bars && had.value.min > 0)) ? { min: null } : {}),
    ...(had.value?.max != null && (moved || (bars && had.value.max <= 0)) ? { max: null } : {}),
    ...(had.value?.zero != null && (bars || hist) ? { zero: null } : {}),
  };
  const scheme = had.color?.scheme;
  const out: Scales = {
    ...(Object.keys(value).length ? { value: { ...value, ...patch.scales?.value } } : {}),
    ...(had.rows && !hist ? { rows: { type: 'linear', max: null, ...patch.scales?.rows } } : {}),
    ...(scheme && (!next.color || isValue(next.color) !== isRamp(scheme)) ? { color: { scheme: null, ...patch.scales?.color } } : {}),
  };
  return Object.keys(out).length ? { ...patch, scales: { ...patch.scales, ...out } } : patch;
}

/**
 * Version 0.2.0 kept one scale, in `look.scale`. Links and agents may still say it that way. `log` is what it
 * meant on this chart (see `logScales` in tileFacts).
 */
export function fromOldLook(patch: ChartPatch & { look?: Look & { scale?: 'linear' | 'log' } }, log: () => Scales): ChartPatch {
  if (!patch.look || !('scale' in patch.look)) return patch;
  const { scale, ...look } = patch.look;
  const meant: Scales = scale === 'log' ? log() : scale === 'linear' ? LINEAR : {};
  return { ...patch, look, scales: { ...meant, ...patch.scales } };
}
export const LINEAR: Scales = { value: { type: 'linear' }, rows: { type: 'linear' } };

function cleanLook(l: Look): Look {
  const out: Look = {};
  if (l.labels && l.labels !== 'auto') out.labels = l.labels;
  if (l.hue && l.hue !== 'palette') out.hue = l.hue;
  // Kept when false too: a chart can come shaded, and then unshaded is a change.
  if (l.area !== undefined) out.area = l.area;
  if (l.curve && l.curve !== 'straight') out.curve = l.curve;
  if (l.grid === false) out.grid = false;
  if (l.as === 'list') out.as = 'list';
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
  if (!out.scales) delete out.scales;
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
    /** Of the value axis, or of the rows on a histogram where only they have one. */
    scale: spec.scales?.value?.type ?? spec.scales?.rows?.type ?? 'linear',
    labels: spec.look?.labels ?? 'auto',
    hue: spec.look?.hue ?? 'palette',
    area: !!spec.look?.area,
    curve: spec.look?.curve ?? 'straight',
    grid: spec.look?.grid !== false,
    as: spec.look?.as ?? 'chart',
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
  delete next.share;
  if (relative) next.relative = 'average';
  else delete next.relative;
  return { [v]: next };
}
