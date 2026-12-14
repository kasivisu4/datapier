// What part of a drawn chart someone points at or has selected, in the data's own terms: a period or a range
// of numbers. Reads the plot's scales, so anywhere over a bar counts, however short the bar is.
import type { Part, Zoomable } from '../core/drill';
import { isoDay, nextOf, startOf } from '../core/period';
import { dashboardFilter } from './Charts';

interface Scale { domain?: unknown[]; bandwidth?: number; apply(v: unknown): number; invert?(p: number): unknown }
interface PlotMark { data?: { columns?: Record<string, ArrayLike<unknown>> }; channelField(c: string): { as: string } | null }
export interface DrawnChart { marks: PlotMark[]; element: Element }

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

/** Let go of what is selected on this chart: zoomed, it draws something else. */
export function dropPicked(plot: DrawnChart) {
  for (const c of mine(plot)) dashboardFilter.update({ ...c, value: null, predicate: null } as never);
}
