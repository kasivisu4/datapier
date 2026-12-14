// Zooming in on part of a chart: a year into its months, a month into its days, one bar of a histogram into
// narrower bars. Decides what can be zoomed, what the next step shows, and which rows it keeps. Pure.
import { drawnSpec, refKind, refName, TIME_UNITS, type Channel, type ChartPatch, type ChartSpec, type DrillStep, type TimeUnit } from './chartSpec';
import { columnOf, grains, isDateColumn, slotsOf, withGrain, type EditContext } from './chartEdit';
import { quoteIdent } from './pack';
import { isoDay, nextOf, periodName, startOf, type Period } from './period';
import { readable } from './number';

/** @guide filters 30 Zoom
 * Double-click a year to see its months, a month to see its days, or a bar of a histogram to split it into narrower ones. The other charts and the numbers on top then show the same part.
 *
 * The path under the chart goes back out one step at a time. The ✕ beside "Zoomed to" above the dashboard goes all the way out.
 */

/** From `min` up to but not including `max`. Dates are ISO days. */
export type Part = Pick<DrillStep, 'min' | 'max'>;

/** Where a chart can be zoomed: along this channel, over dates grouped so, or over numbers (`unit: null`). `into`: what one period opens into, if anything. */
export interface Zoomable { at: 'x' | 'y'; unit: Period | null; into?: TimeUnit }

const FINER: Record<TimeUnit, TimeUnit | null> = { year: 'month', quarter: 'month', month: 'day', week: 'day', day: null };
const DAYS: Record<TimeUnit, number> = { year: 365.25, quarter: 91.3, month: 30.4, week: 7, day: 1 };
/** The most points or bars a zoomed chart should draw. */
const ROOM = { line: 400, bar: 100 };

export function zoomable(base: ChartSpec, ctx: EditContext): Zoomable | null {
  const spec = drawnSpec(base);
  if (spec.mark === 'histogram') return spec.x ? { at: 'x', unit: null } : null;
  if (spec.mark !== 'bar' && spec.mark !== 'line') return null;
  const { dim } = slotsOf(spec);
  if ((dim !== 'x' && dim !== 'y') || !isDateColumn(spec[dim], ctx)) return null;
  const { now, can } = grains(spec[dim]!, ctx)!;
  if (!now) return { at: dim, unit: 'each' };
  const finer = can.slice(can.indexOf(now) + 1);
  const into = can.includes(now) ? finer.find((u) => u === FINER[now]) ?? finer.at(-1) : undefined;
  return { at: dim, unit: now, ...(into ? { into } : {}) };
}

const day = (v: string | number) => new Date(typeof v === 'string' ? `${v.slice(0, 10)}T00:00:00Z` : v);

/** What zooming in on this part shows, or null when there is nothing finer to see. */
export function zoomStep(base: ChartSpec, part: Part, ctx: EditContext): DrillStep | null {
  const spec = drawnSpec(base);
  const where = zoomable(base, ctx);
  if (!where) return null;
  const { at, unit } = where;
  const channel = spec[at]!;
  if (unit === null) {
    const min = Number(part.min), max = Number(part.max);
    return Number.isFinite(min) && Number.isFinite(max) && min < max ? { at, channel, min, max } : null;
  }
  const from = day(part.min), to = day(part.max);
  if (!(from < to)) return null;
  const step = (c: Channel): DrillStep => ({ at, channel: c, min: isoDay(from), max: isoDay(to) });
  const days = (to.getTime() - from.getTime()) / 86_400_000;
  const room = spec.mark === 'line' ? ROOM.line : ROOM.bar;
  if (unit !== 'each') {
    const can = grains(channel, ctx)!.can;
    const finer = TIME_UNITS.slice(TIME_UNITS.indexOf(unit) + 1).filter((u) => can.includes(u) && days / DAYS[u] >= 1.5 && days / DAYS[u] <= room);
    const next = finer.find((u) => u === FINER[unit]) ?? finer.at(-1);
    if (next) return step((withGrain(spec, at, next, ctx) as Record<string, Channel>)[at]);
  }
  // Nothing finer fits, but a few periods out of many are still worth a closer look.
  return days / DAYS[unit === 'each' ? 'day' : unit] >= 1.5 ? step(channel) : null;
}

/** The rows a zoom keeps, as a SQL condition. '' when it isn't zoomed, or its column is gone. */
export function drillWhere(spec: ChartSpec, ctx: Pick<EditContext, 'brief' | 'fields'>): string {
  const last = spec.drill?.at(-1);
  const column = last && columnOf(last.channel, ctx.brief);
  const info = column ? ctx.fields[column] : undefined;
  if (!last || !column || !info) return '';
  const lit = info.type === 'time' ? (v: string | number) => `DATE '${isoDay(day(v))}'` : (v: string | number) => String(Number(v));
  return `${quoteIdent(column)} >= ${lit(last.min)} AND ${quoteIdent(column)} < ${lit(last.max)}`;
}

/** A part in words: "2014", "Jun 2014", "Mar 2014 to Jul 2014", "70 to 80". */
export function partName({ min, max }: Part): string {
  if (typeof min === 'number') return `${readable(min)} to ${readable(Number(max))}`;
  const from = day(min), to = day(max);
  const starts = (d: Date, u: TimeUnit) => startOf(d, u).getTime() === d.getTime();
  const whole = TIME_UNITS.find((u) => starts(from, u) && nextOf(from, u).getTime() === to.getTime());
  if (whole) return `${whole === 'week' ? 'Week of ' : ''}${periodName(from, whole)}`;
  const unit = (['year', 'quarter', 'month'] as const).find((u) => starts(from, u) && starts(to, u)) ?? 'day';
  return `${periodName(from, unit)} to ${periodName(new Date(to.getTime() - 1), unit)}`;
}

/** A zoom that narrows the dashboard: whose it is, its part in words ("Jun 2014", "Price 70 to 80"), and the rows it keeps. */
export interface Zoom { tile: string; name: string; where: string }

/** Every zoom in force. A hidden chart's isn't: nobody could see why the others changed. */
export function zoomsOf(charts: readonly { id: string; spec: ChartSpec }[], ctx: Pick<EditContext, 'brief' | 'fields'>): Zoom[] {
  return charts.flatMap(({ id, spec }) => {
    const where = spec.look?.hidden ? '' : drillWhere(spec, ctx);
    if (!where) return [];
    const last = spec.drill!.at(-1)!;
    return [{ tile: id, name: typeof last.min === 'number' ? `${columnOf(last.channel, ctx.brief)} ${partName(last)}` : partName(last), where }];
  });
}

/** Whether a change takes away what the chart was zoomed in on, so the zoom has to go too. */
export function endsZoom(spec: ChartSpec, patch: ChartPatch): boolean {
  if (!spec.drill?.length || 'drill' in patch) return false;
  const dated = (m: string) => m === 'bar' || m === 'line';
  if (patch.mark && patch.mark !== spec.mark && !(dated(patch.mark) && dated(spec.mark))) return true;
  // Order, limit, bars and axis name carry over.
  const what = (c?: Channel | null) => (c ? JSON.stringify([refKind(c), refName(c), c.aggregate, c.time]) : '');
  return spec.drill.some(({ at }) => at in patch && what(patch[at]) !== what(spec[at]));
}
