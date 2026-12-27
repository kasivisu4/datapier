// Changing what a chart shows by hand: what each control may offer, and the Chart spec patch a pick makes.
// Every patch made here draws, so a person never has to fix a chart they can't see. Pure: no DOM, no I/O.
import type { Brief } from './types';
import { coarser } from './period';
import type { DerivedColumn, Measure } from './pack';
import type { FieldInfo } from './semantic';
import { AGGREGATES, isDimension, isValue, refName, TIME_UNITS, type Aggregate, type Channel, type ChannelName, type ChannelRef, type ChartPatch, type ChartSpec, type Mark, type Note, type TimeUnit } from './chartSpec';

/** @guide charts 0
 * Click the pencil on a chart in Explore. Its options open on the right, beside the dashboard, and the chart itself changes as you go. Select another chart to change that one.
 *
 * ![A chart's options, docked beside the dashboard](/editor.webp)
 *
 * {{editorTabs}}
 *
 * While it is open, [[Undo]] takes back one change at a time and [[Undo all]] takes back everything since you opened it. Once it is closed, one [[Undo]] does.
 *
 * To say it in words instead, type in the bar at the bottom: it is aimed at the selected chart. The chart's spec, as text, is under [[Edit as spec]] in its ⋯ menu.
 */

/** @guide charts 10 Kinds of chart
 * {{kinds}}
 *
 * [[Add]] a **Chart** on the dashboard makes a new one.
 */

export interface EditContext {
  brief: Brief;
  measures: Measure[];
  fields: Record<string, FieldInfo>;
  derived?: DerivedColumn[];
}

/** The ways to draw a chart, with a small picture of each. Area is a line with the space under it shaded. */
export const CHART_KINDS: { id: Mark | 'area' | 'list'; label: string; goodFor: string; icon: string }[] = [
  { id: 'bar', label: 'Bars', goodFor: 'Comparing categories', icon: 'M3 13V8M8 13V3M13 13V6' },
  { id: 'list', label: 'List', goodFor: 'Picking some of many categories: tick them, and every other chart follows', icon: 'M2 4h2M2 8h2M2 12h2M6 4h8M6 8h6M6 12h4' },
  { id: 'line', label: 'Line', goodFor: 'Change over time', icon: 'M2 11l4-5 3 3 5-6' },
  { id: 'area', label: 'Area', goodFor: 'Change over time, from zero', icon: 'M2 11l4-5 3 3 5-6v10H2z' },
  { id: 'point', label: 'Dots', goodFor: 'Categories with values close together: the axis zooms to the data', icon: 'M4 11h.01M7 6h.01M12 9h.01M13 4h.01' },
  { id: 'histogram', label: 'Histogram', goodFor: 'How a number is spread', icon: 'M2 13v-3h4v3M6 13V4h4v9M10 13V8h4v5M1 13h14' },
  { id: 'table', label: 'Table', goodFor: 'Exact values', icon: 'M2 3h12v10H2zM2 7h12M7 3v10' },
  { id: 'number', label: 'Number', goodFor: 'One headline figure', icon: 'M6 3L4 13M12 3l-2 10M3 6h11M2 10h11' },
];

/** The tabs of the chart inspector, in order. */
export const EDITOR_TABS = [
  { id: 'data', label: 'Data', about: 'The column on each axis and in the color, how values are combined, sorting, and how many are shown' },
  { id: 'mark', label: 'Mark', about: 'The kind of chart, the shape of a line, highlights, target lines and notes' },
  { id: 'style', label: 'Style', about: 'The title, the name, scale and range of each axis, labels, grid lines and colors' },
  { id: 'filter', label: 'Filter', about: 'Which rows this chart, or the whole dashboard, shows' },
] as const;

/** Most groups a color channel may hold: the categorical palette has 8 validated hues, used in order. */
export const MAX_COLORS = 8;
/** A category picked for you has at most this many values. */
const EASY_CATEGORIES = 60;

/** The column a channel reads, or null for a measure or a role with no column. */
export function columnOf(ch: Channel | undefined, brief: Brief): string | null {
  if (!ch || 'measure' in ch) return null;
  return 'field' in ch ? ch.field : brief.fields[ch.role]?.value ?? null;
}

const infoOf = (ch: Channel | undefined, ctx: EditContext): FieldInfo | undefined => ctx.fields[columnOf(ch, ctx.brief) ?? ''];
export const isNumeric = (f?: FieldInfo) => !!f && (f.type === 'number' || !!f.numeric);
const isTime = (f?: FieldInfo) => f?.type === 'time';
export const isDateColumn = (ch: Channel | undefined, ctx: EditContext) => isTime(infoOf(ch, ctx));

/** The channels a chart uses, by what they do: the one it is grouped by, and the one it measures. */
export function slotsOf(spec: ChartSpec): { dim: ChannelName | null; value: ChannelName | null } {
  const pick = (test: (c?: Channel) => boolean) => (['x', 'y'] as const).find((k) => test(spec[k])) ?? null;
  return { dim: pick(isDimension), value: pick(isValue) };
}

/** Whether a kind of chart can be colored by a number: it has one mark for each value. */
export const canShade = (mark: Mark) => mark === 'bar' || mark === 'point';

/** The columns one control may offer. */
export function columnsFor(slot: 'dim' | 'value' | 'color', mark: Mark, ctx: EditContext): FieldInfo[] {
  const all = Object.values(ctx.fields);
  if (slot === 'value') return all;
  if (slot === 'color') return all.filter((f) => ((f.type === 'category' || f.type === 'flag') && (f.distinct ?? 0) <= MAX_COLORS) || (f.type === 'number' && canShade(mark)));
  if (mark === 'line') return all.filter(isTime);
  if (mark === 'histogram') return all.filter((f) => f.type === 'number');
  if (mark === 'point') return all.filter((f) => !isTime(f));
  return all;
}

/** The ways a column's values can combine into one number. */
export const aggregatesFor = (f?: FieldInfo): readonly Aggregate[] => (isNumeric(f) ? AGGREGATES : f?.bool ? ['count', 'sum', 'mean', 'distinct'] : ['count', 'distinct']);

/** A Brief role with a column the test accepts, so a chart made by hand still follows the Brief. */
function roleWith(test: (f: FieldInfo) => boolean, ctx: EditContext): { role: string } | null {
  const id = ctx.brief.order.find((r) => { const b = ctx.brief.fields[r]; const f = ctx.fields[b.value ?? '']; return b.kind === 'role' && !!f && test(f); });
  return id ? { role: id } : null;
}
const fieldWith = (test: (f: FieldInfo) => boolean, ctx: EditContext): { field: string } | null => {
  const f = Object.values(ctx.fields).find(test);
  return f ? { field: f.name } : null;
};

const isCategory = (f: FieldInfo) => f.type === 'category' || f.type === 'flag';
const someCategory = (ctx: EditContext): Channel | null =>
  roleWith(isCategory, ctx) ?? fieldWith((f) => isCategory(f) && (f.distinct ?? Infinity) <= EASY_CATEGORIES, ctx) ?? fieldWith((f) => isCategory(f) || f.type === 'id', ctx);
function someDate(ctx: EditContext): Channel | null {
  const ref = roleWith(isTime, ctx) ?? fieldWith(isTime, ctx);
  return ref && { ...ref, time: coarser('month', infoOf(ref, ctx)?.grain) };
}
const refOf = (ch: Channel): ChannelRef => ('role' in ch ? { role: ch.role } : 'field' in ch ? { field: ch.field } : { measure: ch.measure });

/** The number column a chart is about now, for a histogram of it. */
function someNumber(spec: ChartSpec, ctx: EditContext): Channel | null {
  const number = (f?: FieldInfo) => f?.type === 'number';
  const { dim, value } = slotsOf(spec);
  for (const k of [value, dim]) if (k && number(infoOf(spec[k], ctx))) return refOf(spec[k]!);
  const measured = value && 'measure' in spec[value]! ? ctx.measures.find((m) => m.id === refName(spec[value]!))?.uses.find((r) => number(ctx.fields[ctx.brief.fields[r]?.value ?? ''])) : undefined;
  return measured ? { role: measured } : roleWith(number, ctx) ?? fieldWith(number, ctx);
}

/** The value a chart shows now, or a first one to start from. */
function someValue(spec: ChartSpec, ctx: EditContext): Channel | null {
  const { dim, value } = slotsOf(spec);
  if (value) return spec[value]!;
  if (dim && isNumeric(infoOf(spec[dim], ctx))) return { ...refOf(spec[dim]!), aggregate: 'mean' };
  if (ctx.measures.length) return { measure: ctx.measures[0].id };
  const f = fieldWith(() => true, ctx);
  return f && { ...f, aggregate: 'count' };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** Only the channels that differ, so a chart put back by hand keeps no trace. */
function channels(spec: ChartSpec, want: Partial<Record<ChannelName, Channel | undefined>>): ChartPatch {
  const out: ChartPatch = {};
  for (const k of ['x', 'y', 'color'] as const) if (k in want && !same(spec[k], want[k])) out[k] = want[k] ?? null;
  return out;
}

/** Draw the chart another way, keeping what it shows as far as the new kind can. Null when this data can't be drawn so. */
export function withMark(spec: ChartSpec, mark: Mark, ctx: EditContext): ChartPatch | null {
  const { dim, value } = slotsOf(spec);
  const now = dim ? spec[dim]! : null;
  const v = someValue(spec, ctx);
  // A difference from the average, an order and a limit belong to charts of categories.
  const plain = (c: Channel | null): Channel | undefined => { if (!c) return undefined; const { relative: _r, ...rest } = c as Channel & { relative?: string }; return rest as Channel; };
  const ungrouped = (c: Channel): Channel => ({ ...refOf(c), ...(c.time ? { time: c.time } : {}), ...(c.label ? { label: c.label } : {}) });
  // Only bars and dots can be colored by a number.
  const unshaded = isValue(spec.color) ? { color: undefined } : {};
  switch (mark) {
    case 'bar':
    case 'point': {
      const keeps = now && spec.mark !== 'histogram' && !(mark === 'point' && isTime(infoOf(now, ctx)));
      const d = keeps ? now : someCategory(ctx) ?? (mark === 'bar' ? someDate(ctx) : null);
      if (!d || !v) return null;
      const down = keeps && dim === 'y';
      return { mark, ...channels(spec, down ? { x: v, y: d } : { x: d, y: v }) };
    }
    case 'line': {
      const d = now && isTime(infoOf(now, ctx)) ? ungrouped(now) : someDate(ctx);
      return d && v ? { mark, ...channels(spec, { x: d, y: plain(v), ...unshaded }) } : null;
    }
    case 'histogram': {
      const n = spec.mark === 'histogram' && spec.x ? spec.x : someNumber(spec, ctx);
      return n && { mark, ...channels(spec, { x: n, y: undefined, ...unshaded }) };
    }
    case 'number':
      return v && { mark, ...channels(spec, { x: undefined, y: plain(v), color: undefined }) };
    case 'table': {
      const d = now && spec.mark !== 'histogram' ? now : someCategory(ctx) ?? someDate(ctx);
      return d && v ? { mark, ...channels(spec, { x: d, y: plain(v) }) } : null;
    }
  }
}

/** The notes a chart can still draw: highlights and callouts need categories, and a histogram has no average value. */
export function notesThatFit(spec: ChartSpec): Note[] {
  const notes = spec.notes ?? [];
  if (spec.mark === 'bar' || spec.mark === 'point') return notes;
  return notes.filter((n) => (n.kind === 'text' && (spec.mark === 'line' || spec.mark === 'histogram')) || n.kind === 'line' && (spec.mark === 'line' || (spec.mark === 'histogram' && n.value !== 'overall')));
}

/** Group by another column, keeping the order and limit. Dates start by month. */
export function withColumn(spec: ChartSpec, at: ChannelName, column: string, ctx: EditContext): ChartPatch {
  const was = spec[at];
  const f = ctx.fields[column];
  if (at === 'color' && f?.type === 'number') return withValue({ ...spec, color: isValue(was) ? was : undefined }, 'color', { column }, ctx);
  const monthly = isTime(f) && !ctx.derived?.some((d) => d.name === column);
  const { sort, top, bin } = was ?? {};
  return { [at]: {
    field: column, ...(monthly && at !== 'color' ? { time: coarser(was?.time ?? 'month', f.grain) } : {}),
    ...(at !== 'color' && sort ? { sort } : {}), ...(at !== 'color' && top !== undefined ? { top } : {}), ...(spec.mark === 'histogram' && bin ? { bin } : {}),
  } };
}

/** Measure something else: a published measure, or a column and how its values combine. */
export function withValue(spec: ChartSpec, at: ChannelName, pick: { measure: string } | { column: string; aggregate?: Aggregate }, ctx: EditContext): ChartPatch {
  const was = spec[at];
  const relative = was?.relative ? { relative: was.relative } : {};
  if ('measure' in pick) return { [at]: { measure: pick.measure, ...relative } };
  const can = aggregatesFor(ctx.fields[pick.column]);
  const wanted = pick.aggregate ?? was?.aggregate;
  const aggregate = wanted && can.includes(wanted) ? wanted : can.includes('mean') ? 'mean' : 'distinct';
  // The same column keeps the Brief role it came through.
  const ref = was && columnOf(was, ctx.brief) === pick.column ? refOf(was) : { field: pick.column };
  return { [at]: { ...ref, aggregate, ...relative } };
}

/** A pack's month column hides the days: the date behind it, when a Brief role names one, or a setting picks one. */
function dateBehind(ch: Channel, ctx: EditContext): { role: string } | null {
  const d = ctx.derived?.find((x) => x.name === columnOf(ch, ctx.brief));
  const chosen = d?.from.map((r) => { const b = ctx.brief.fields[r]; return b?.kind === 'setting' ? b.value ?? r : r; });
  const id = chosen?.find((r) => { const b = ctx.brief.fields[r]; return b?.kind === 'role' && isTime(ctx.fields[b.value ?? '']); });
  return id ? { role: id } : null;
}

/** How a date is grouped now, and the ways it can be. Null grain: every date on its own. */
export function grains(ch: Channel, ctx: EditContext): { now: TimeUnit | null; can: readonly TimeUnit[] } | null {
  const f = infoOf(ch, ctx);
  if (!isTime(f)) return null;
  const behind = dateBehind(ch, ctx);
  const finest = behind ? infoOf(behind, ctx)?.grain : f!.grain;
  const can = finest ? TIME_UNITS.slice(0, TIME_UNITS.indexOf(finest) + 1) : TIME_UNITS;
  return { now: ch.time ? coarser(ch.time, f!.grain) : f!.grain ?? null, can };
}

export function withGrain(spec: ChartSpec, at: ChannelName, time: TimeUnit, ctx: EditContext): ChartPatch {
  const ch = spec[at]!;
  const { time: _t, role: _r, field: _f, ...rest } = ch as Channel & { role?: string; field?: string };
  return { [at]: { ...(dateBehind(ch, ctx) ?? refOf(ch)), ...rest, time } as Channel };
}

/** How many bars a histogram is cut into, about. Left out: chosen from the data. */
export function withBins(spec: ChartSpec, bins?: number): ChartPatch {
  const { bin: _, ...rest } = spec.x!;
  return { x: { ...rest, ...(bins ? { bin: bins } : {}) } as Channel };
}

/** Another name on the value axis; empty for its own. */
export function withLabel(spec: ChartSpec, at: ChannelName, label: string): ChartPatch {
  const { label: _, ...rest } = spec[at]!;
  return { [at]: { ...rest, ...(label.trim() ? { label: label.trim() } : {}) } as Channel };
}

/** What a chart added by hand starts as: the first kind this data can draw. */
export function firstChart(ctx: EditContext): ChartSpec | null {
  for (const mark of ['bar', 'line', 'histogram', 'table'] as const) {
    const p = withMark({ mark }, mark, ctx);
    if (p) return { mark, ...(p.x ? { x: p.x } : {}), ...(p.y ? { y: p.y } : {}) };
  }
  return null;
}
