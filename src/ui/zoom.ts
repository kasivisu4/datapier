// What part of a drawn chart someone points at or has selected, in the data's own terms: a period or a range
// of numbers. Reads the plot's scales, so anywhere over a bar counts, however short the bar is.
import type { Part, Zoomable } from '../core/drill';
import { isoDay, nextOf, startOf } from '../core/period';
import { dashboardFilter } from './Charts';

interface Scale { domain?: unknown[]; bandwidth?: number; apply(v: unknown): number; invert?(p: number): unknown }
interface PlotMark { data?: { columns?: Record<string, ArrayLike<unknown>> }; channelField(c: string): { as: string } | null }
/** What turns a click or a drag on a chart into a selection. */
export interface Picker { value?: unknown; field?: unknown; fields?: unknown[]; reset?(): void }
export interface DrawnChart { marks: PlotMark[]; element: Element; interactors?: Picker[]; markSet?: Set<unknown> }

const clean = (v: number) => Number(v.toPrecision(12));

/** The part under the pointer. */
export function partAt(plot: DrawnChart, { at, unit }: Zoomable, e: { clientX: number; clientY: number }): Part | null {
  const figure = plot.element.firstElementChild as (Element & { scale?(name: string): Scale | undefined }) | null;
  const svg = figure?.matches('svg') ? (figure as SVGSVGElement) : figure?.querySelector('svg');
  const scale = figure?.scale?.(at);
  if (!svg || !scale || unit === 'each') return null;
  const box = svg.getBoundingClientRect();
  const p = at === 'x' ? ((e.clientX - box.left) * svg.width.baseVal.value) / box.width : ((e.clientY - box.top) * svg.height.baseVal.value) / box.height;
  if (unit === null) {
    const mark = plot.marks.find((m) => m.channelField('x1') && m.data?.columns);
    const v = Number(scale.invert?.(p));
    if (!mark || !Number.isFinite(v)) return null;
    const lo = mark.data!.columns![mark.channelField('x1')!.as], hi = mark.data!.columns![mark.channelField('x2')!.as];
    for (let i = 0; i < (lo?.length ?? 0); i++) if (lo[i] != null && Number(lo[i]) <= v && v < Number(hi[i])) return { min: clean(Number(lo[i])), max: clean(Number(hi[i])) };
    return null;
  }
  let start: Date | null = null;
  if (scale.bandwidth !== undefined) {
    const hit = scale.domain?.find((d) => { const a = scale.apply(d); return a <= p && p <= a + scale.bandwidth!; });
    start = hit instanceof Date ? startOf(hit, unit) : null;
  } else {
    // A line's point sits where its period starts, so the nearest start is the one meant.
    const d = new Date(Number(scale.invert?.(p)));
    if (Number.isNaN(d.getTime())) return null;
    const a = startOf(d, unit), b = nextOf(a, unit);
    start = Number(d) - Number(a) <= Number(b) - Number(d) ? a : b;
  }
  return start && { min: isoDay(start), max: isoDay(nextOf(start, unit)) };
}

const mine = (plot: DrawnChart) => dashboardFilter.clauses.filter((c) => (c.source as { mark?: { plot?: unknown } } | undefined)?.mark?.plot === plot);

/** The part selected on this chart by a click or a drag. */
export function partPicked(plot: DrawnChart, { unit }: Zoomable): Part | null {
  const value = mine(plot)[0]?.value as unknown;
  if (!Array.isArray(value) || unit === 'each') return null;
  const [a, b] = value;
  if (Array.isArray(a)) {
    if (value.length !== 1 || unit === null || !(a[0] instanceof Date)) return null;
    const start = startOf(a[0], unit);
    return { min: isoDay(start), max: isoDay(nextOf(start, unit)) };
  }
  if (a == null || b == null || !(Number(a) < Number(b))) return null;
  if (unit === null) {
    // A drag lands between round numbers: widen it to ones that read well.
    const step = 10 ** (Math.floor(Math.log10(Number(b) - Number(a))) - 1);
    return { min: clean(Math.floor(Number(a) / step) * step), max: clean(Math.ceil(Number(b) / step) * step) };
  }
  // The points a drag covers: every period that starts inside it.
  const first = startOf(new Date(Number(a)), unit);
  const from = Number(first) >= Number(a) ? first : nextOf(first, unit);
  const to = nextOf(startOf(new Date(Number(b)), unit), unit);
  return from < to ? { min: isoDay(from), max: isoDay(to) } : null;
}

/** What Mosaic's drag picker has, for a click to do what a drag would. */
interface Dragger extends Picker { clause(value?: [unknown, unknown]): unknown; scale?: Scale; g?: { call(f: unknown, ...a: unknown[]): unknown }; brush?: { moveSilent: unknown } }

/**
 * Selects a part of a chart that is drawn along a scale, or lets go of it. The end isn't in the part, so the range stops
 * just before it: a value on the border belongs to the next bar.
 */
export function pickPart(plot: DrawnChart, part: Part | null) {
  const picker = plot.interactors?.find((p) => 'clause' in p && !p.fields) as Dragger | undefined;
  if (!picker?.scale) return;
  const dated = part && typeof part.min === 'string';
  const from = part && (dated ? new Date(part.min) : Number(part.min)), end = part && Number(dated ? new Date(part.max) : part.max);
  const to = part && (dated ? new Date(end! - 1) : end! - (end! - Number(from)) * 1e-9);
  picker.value = part ? [from, to] : undefined;
  picker.g?.call(picker.brush?.moveSilent, part ? [picker.scale.apply(from), picker.scale.apply(to)] : null);
  dashboardFilter.update(picker.clause(part ? [from, to] : undefined) as never);
}

const same = (a: unknown, b: unknown) => (a instanceof Date || b instanceof Date ? Number(a) === Number(b) : a === b);
/**
 * Marks the bars or dots someone clicked, and the ones they didn't, for index.css to show. The chart keeps them all: a click
 * filters the other charts, not its own. Not Mosaic's `highlight`, which breaks cross-filtered charts (see spec/buildSpec.ts).
 */
export function markPicked(plot: DrawnChart) {
  const clause = mine(plot).find((c) => !gone.has(c) && Array.isArray(c.value) && Array.isArray((c.value as unknown[])[0]));
  const picker = clause?.source as { as?: string[]; mark?: { index: number; data?: PlotMark['data'] } } | undefined;
  for (const el of plot.element.querySelectorAll('[data-picked]')) el.removeAttribute('data-picked');
  const columns = picker?.mark?.data?.columns, as = picker?.as;
  if (!columns || !as) return;
  const picked = clause!.value as unknown as unknown[][];
  for (const el of plot.element.querySelectorAll(`[data-index="${picker!.mark!.index}"] > :is(rect, circle):not([data-leaving])`)) {
    const bound = (el as unknown as { __data__?: number | number[] }).__data__, row = Array.isArray(bound) ? bound[0] : bound;
    if (row !== undefined) el.setAttribute('data-picked', picked.some((p) => as.every((name, i) => same(columns[name]?.[row], p[i]))) ? 'yes' : 'no');
  }
}

/** Let go of already, though Mosaic may still list it until its charts have answered. */
const gone = new WeakSet<object>();

/** Let go of what is selected on this chart: zoomed, it draws something else. */
export const dropPicked = (plot: DrawnChart) => letGoOf(plot)();

/** The same, for later: it lets go of what is selected now, even if the chart has been drawn again since (see `handOver`). */
export function letGoOf(plot: DrawnChart): () => void {
  const picked = mine(plot);
  return () => {
    for (const c of picked) {
      (c.source as Picker).reset?.();
      dashboardFilter.update({ ...c, value: null, predicate: null } as never);
      gone.add(c);
    }
  };
}

/** Mosaic's click picker keeps its last value when a selection is cleared, so the next click on the same bar would do nothing. */
function forget(picker: Picker) { if (picker.fields) picker.value = null; }
export function clearable(plot: DrawnChart) {
  for (const p of plot.interactors ?? []) if (p.fields) p.reset ??= () => forget(p);
}

const reads = (p: Picker) => JSON.stringify((p.fields ?? [p.field]).map(String));
/**
 * A chart drawn again keeps what was selected on it. The selection belongs to the drawing it was made on: left there,
 * it would filter the new one down to the picked bar, and a click on another bar would add to it, not replace it.
 * False if there was nothing to hand over, or the new drawing has nothing that selects the same thing.
 */
export function handOver(from: DrawnChart, to: DrawnChart): boolean {
  let handed = false;
  for (const c of mine(from).filter((x) => !gone.has(x))) {
    const source = c.source as Picker;
    const next = to.interactors?.find((p) => p.constructor === source.constructor && reads(p) === reads(source));
    if (!next) continue;
    next.value = c.value;
    // The same clause, not a new one: what is selected hasn't changed, so the other charts needn't ask again.
    Object.assign(c, { source: next, clients: to.markSet });
    handed = true;
  }
  return handed;
}
