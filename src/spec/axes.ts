// How every chart axis is drawn: the one place that decides ticks, tick labels and range.
// A chart says what an axis measures; this turns it into Observable Plot options. Pure: no DOM.
//
// Plot (like D3) asks a scale for about one tick per 35px (y) or 80px (x). That is smart for linear
// and time scales, so those keep Plot's choice. Two cases need help:
// - log-like scales: a symlog scale hands back evenly spaced linear ticks, which bunch together at the
//   top. Log axes get ticks at powers of ten instead, the way D3's log scale does.
// - very big numbers: past a million, labels are compact ("2.5M"). Plot formats every tick with one
//   shared SI prefix (as D3's tickFormat does), so below that, compact labels would read "0k" for 1.

import { HUGE, tick } from '../core/number';
import { PERIOD_FORMAT, type Period } from '../core/period';
import type { AxisScale } from '../core/chartSpec';

type Spec = Record<string, unknown>;

export type AxisKind =
  /** How many rows: whole numbers from zero. */
  | 'count'
  /** A measured value. */
  | 'quantity'
  /** Dates. Plot's own multi-scale format is used ("1960", "2020", or "Mar" within a year). */
  | 'time'
  /** Names, one per band. */
  | 'category';

export interface Axis {
  kind: AxisKind;
  /** How its values are spread, and any end chosen by hand. */
  scale?: AxisScale;
  /** The axis fits the data instead of reaching down to zero, so a log scale can be a true one. */
  fits?: boolean;
  /** The largest value the axis must show, if known (from Tile facts). */
  max?: number | null;
  /** The lowest value, if known. Below zero, a log axis reaches down to it as well. */
  min?: number | null;
  /** The smallest value that isn't zero, ignoring its sign: where a log axis should start counting. */
  low?: number | null;
  /** Pixels along the axis, for spacing ticks. */
  length: number;
  label?: string | null;
  hide?: boolean;
  /** For dates: how they are grouped. */
  period?: Period;
  /** For dates grouped by quarter: how many there are from first to last. */
  quarters?: number;
}

/** Labels never closer than this along a log axis. */
const MIN_LOG_GAP = 28;
/** From here on, tick labels are compact: 2.5M. */
const COMPACT_FROM = 1e6;
/** Pixels a label such as "Q1" needs along a line. */
const QUARTER_ROOM = 34;

/**
 * Powers of ten from 1 up to the first one at or above `max`, with 0 first (symlog draws zero).
 * When values go below zero, the same again downwards, each side getting its share of the axis.
 * `unit` is the first power after 0, and `gap` the pixels each label needs.
 */
export function logTicks(max: number, length: number, min = 0, unit = 1, gap = MIN_LOG_GAP): { domain: [number, number]; ticks: number[] } {
  const base = Math.round(Math.log10(unit));
  if (min < 0) {
    const decades = (v: number) => Math.max(1, Math.ceil(Math.log10(Math.max(unit, v))) - base) + 1;
    const share = decades(max) / (decades(max) + decades(-min));
    const up = logTicks(max, length * share, 0, unit, gap), down = logTicks(-min, length * (1 - share), 0, unit, gap);
    return { domain: [-down.domain[1], up.domain[1]], ticks: [...down.ticks.slice(1).reverse().map((t) => -t), ...up.ticks] };
  }
  const last = Math.max(base + 1, Math.ceil(Math.log10(Math.max(unit, max))));
  const power = (e: number) => Number(`1e${e}`);
  const top = power(last);
  const decades = [0, ...Array.from({ length: last - base + 1 }, (_, i) => power(base + i))];
  // Thin decades evenly when the axis is too short for all of them; always keep 0 and the top.
  const room = Math.max(2, Math.floor(length / gap));
  const step = Math.ceil((decades.length - 1) / (room - 1));
  const ticks = decades.filter((v, i) => i === 0 || i === decades.length - 1 || i % step === 0);
  return { domain: [0, top], ticks };
}

/**
 * Where a log axis starts counting. From 1, unless every value is far above it (or below it): starting at 1,
 * bars of 10²⁴ and 10²⁶ would look the same length.
 */
export function logUnit(max: number, low: number | null | undefined): number {
  if (!low || low <= 0 || (low < 1000 && max >= 1)) return 1;
  return Number(`1e${Math.floor(Math.log10(low))}`);
}

/** Ticks for a true log axis, with no zero: from the power at or below `low` to the one at or above `max`. */
export function powerTicks(low: number, max: number, length: number): { domain: [number, number]; ticks: number[] } {
  const from = Math.floor(Math.log10(low)), to = Math.max(from + 1, Math.ceil(Math.log10(max)));
  const step = Math.max(1, Math.ceil((to - from) / Math.max(1, Math.floor(length / 48))));
  const ticks: number[] = [];
  for (let e = from; e <= to; e += step) ticks.push(Number(`1e${e}`));
  return { domain: [Number(`1e${from}`), Number(`1e${to}`)], ticks };
}

/** The range of an axis with an end chosen by hand: the other end comes from the data. Undefined while that isn't known. */
export function rangeOf(a: Pick<Axis, 'scale' | 'min' | 'max' | 'fits'>): [number, number] | undefined {
  const { min, max } = a.scale ?? {};
  if (min == null && max == null) return undefined;
  const low = min ?? (a.fits ? a.min : Math.min(0, a.min ?? 0)), high = max ?? a.max;
  if (low == null || high == null) return undefined;
  if (low >= high) return min != null ? [min, min + (Math.abs(min) || 1)] : [high - (Math.abs(high) || 1), high];
  if (min != null && max != null) return [min, max];
  // The end from the data is rounded outwards, as Plot does.
  const step = 10 ** Math.floor(Math.log10(high - low)), nice = step * ((high - low) / step > 5 ? 1 : 0.5);
  const round = (v: number) => Number(v.toPrecision(12));
  return min == null ? [round(Math.floor(low / nice) * nice), high] : [low, round(Math.ceil(high / nice) * nice)];
}

/**
 * A domain for an axis whose values are all one number, which Plot can't spread: it writes "0.000000" halfway up and
 * a bar of zero fills the plot. Zero goes at the bottom, as a bar of it is flat. Another number is centred, on an
 * axis that fits the data; one that reaches zero has a span already. Null when the values differ or aren't known.
 */
function oneValue(a: Pick<Axis, 'min' | 'max' | 'fits'>): { domain: [number, number]; at: number } | null {
  if (a.min == null || a.max == null || a.min !== a.max) return null;
  const v = a.max;
  if (v === 0) return { domain: [0, 1], at: 0 };
  return a.fits ? { domain: [v - Math.abs(v) / 2, v + Math.abs(v) / 2], at: v } : null;
}

/** Plot options for one axis, prefixed with its channel: `yScale`, `yTicks`, `yTickFormat`… */
export function axis(ch: 'x' | 'y', a: Axis): Spec {
  const o: Spec = {};
  const set = (k: string, v: unknown) => (o[`${ch}${k}`] = v);
  if (a.label !== undefined) set('Label', a.label);
  if (a.hide) {
    set('Axis', null);
    return o;
  }
  if (a.kind === 'category') {
    // Names carry the axis; tick marks and a grid would only add ink.
    set('TickSize', 0);
    set('TickPadding', 6);
    // Named, or Plot marks the chart with a warning sign: it expects dates on a continuous axis.
    if (a.period) { set('Scale', 'band'); set('TickFormat', PERIOD_FORMAT[a.period]); }
    return o;
  }
  if (a.kind === 'time') {
    // Left alone, a quarter is marked by the month it starts in ("Apr"). Years speak for themselves.
    if (a.period === 'quarter' && a.quarters) {
      const every = [1, 2].find((n) => (a.quarters! / n) * QUARTER_ROOM <= a.length);
      if (every) { set('Ticks', every === 1 ? 'quarter' : '6 months'); set('TickFormat', PERIOD_FORMAT.quarter); }
    }
    return o;
  }

  const big = a.max != null && Math.abs(a.max) >= COMPACT_FROM;
  const range = rangeOf(a), within = (ticks: number[]) => (range ? ticks.filter((t) => t >= range[0] && t <= range[1]) : ticks);
  const one = oneValue(a);
  if (!range && one) {
    set('Domain', one.domain);
    set('Ticks', [one.at]);
    // One tick has no step to take its decimals from: "0", not "0.0" or "0.000000".
    set('TickFormat', '~s');
    return o;
  }
  if (range) set('Domain', range);
  const from = range?.[0] ?? a.min, to = range?.[1] ?? a.max;
  if (a.scale?.type === 'log' && (a.fits || range) && from != null && to != null && from > 0) {
    // No zero to show, so a true log scale. Under a factor of ten there are no powers to mark: Plot picks the ticks.
    set('Scale', 'log');
    const powers = powerTicks(from, to, a.length).ticks.filter((t) => t >= from && t <= to);
    set('Ticks', powers.length > 1 ? powers : 4);
    if (to >= HUGE) set('TickFormat', '~e');
    return o;
  }
  if (a.scale?.type === 'log') {
    set('Scale', 'symlog');
    if (a.max != null && a.max > 0) {
      const unit = logUnit(a.max, a.low);
      // Along the bottom, labels sit side by side: each needs its own width.
      const gap = ch === 'x' ? Math.max(MIN_LOG_GAP, 12 + 6 * Math.max(...[unit, a.max].map((v) => tick(10 ** Math.ceil(Math.log10(Math.max(unit, v)))).length))) : MIN_LOG_GAP;
      const { domain, ticks } = logTicks(a.max, a.length, a.min ?? 0, unit, gap);
      if (unit !== 1) set('Constant', unit);
      if (domain[1] >= HUGE) set('TickFormat', '~e');
      set('Domain', range ?? domain);
      set('Ticks', within(ticks));
    } else {
      set('Ticks', 3);
    }
    // Plain numbers: log ticks are few, and a shared prefix would print 1 as "0k".
    return o;
  }
  if (a.scale?.type === 'sqrt') set('Scale', 'sqrt');
  // Past a thousand trillion, SI prefixes are ones nobody knows ("500Y").
  if (big) set('TickFormat', Math.abs(a.max!) >= HUGE ? '~e' : '~s');
  if (a.kind === 'count' && a.max != null && a.max < 10) set('Ticks', Math.max(1, Math.ceil(a.max)));
  // A few round numbers are enough to read a value by; a tall chart doesn't need more of them.
  else if (!('Ticks' in o)) set('Ticks', Math.max(3, Math.min(6, Math.round(a.length / (ch === 'y' ? 45 : 80)))));
  return o;
}
