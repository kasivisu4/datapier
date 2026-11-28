// How every chart axis is drawn: the one place that decides ticks, tick labels and range.
// A chart says what an axis measures; this turns it into Observable Plot options. Pure: no DOM.
//
// Plot (like D3) asks a scale for about one tick per 35px (y) or 80px (x). That is smart for linear
// and time scales, so those keep Plot's choice. Two cases need help:
// - log-like scales: a symlog scale hands back evenly spaced linear ticks, which bunch together at the
//   top. Log axes get ticks at powers of ten instead, the way D3's log scale does.
// - very big numbers: past a million, labels are compact ("2.5M"). Plot formats every tick with one
//   shared SI prefix (as D3's tickFormat does), so below that, compact labels would read "0k" for 1.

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
  /** Log-like (symlog) scale, which also draws zeros. */
  log?: boolean;
  /** The largest value the axis must show, if known (from Tile facts). */
  max?: number | null;
  /** Pixels along the axis, for spacing ticks. */
  length: number;
  label?: string | null;
  hide?: boolean;
}

/** Labels never closer than this along a log axis. */
const MIN_LOG_GAP = 28;
/** From here on, tick labels are compact: 2.5M. */
const COMPACT_FROM = 1e6;

/** Powers of ten from 1 up to the first one at or above `max`, with 0 first (symlog draws zero). */
export function logTicks(max: number, length: number): { domain: [number, number]; ticks: number[] } {
  const top = 10 ** Math.max(1, Math.ceil(Math.log10(Math.max(1, max))));
  const decades = [0, ...Array.from({ length: Math.log10(top) + 1 }, (_, i) => 10 ** i)];
  // Thin decades evenly when the axis is too short for all of them; always keep 0 and the top.
  const room = Math.max(2, Math.floor(length / MIN_LOG_GAP));
  const step = Math.ceil((decades.length - 1) / (room - 1));
  const ticks = decades.filter((v, i) => i === 0 || i === decades.length - 1 || i % step === 0);
  return { domain: [0, top], ticks };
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
    return o;
  }
  if (a.kind === 'time') return o;

  const big = a.max != null && Math.abs(a.max) >= COMPACT_FROM;
  if (a.log) {
    set('Scale', 'symlog');
    if (a.max != null && a.max > 0) {
      const { domain, ticks } = logTicks(a.max, a.length);
      set('Domain', domain);
      set('Ticks', ticks);
    } else {
      set('Ticks', 3);
    }
    // Plain numbers: log ticks are few, and a shared prefix would print 1 as "0k".
    return o;
  }
  if (big) set('TickFormat', '~s');
  if (a.kind === 'count' && a.max != null && a.max < 10) set('Ticks', Math.max(1, Math.ceil(a.max)));
  return o;
}
