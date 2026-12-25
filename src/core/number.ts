// How numbers are written for people. One place, so a card, an axis and a chart's label agree.
// Pure: no DOM, no I/O.

/** From here on, M, B and T run out and a number is written as a power of ten. */
export const HUGE = 1e15;
/** From here on, a number is shortened: 2.5B. */
const BIG = 1e9;

const SUPER = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const raise = (exp: number) => `10${String(exp).replace('-', '⁻').replace(/\d/g, (d) => SUPER[Number(d)])}`;
const grouped = (v: number, digits: number) => v.toLocaleString('en-US', { maximumFractionDigits: digits });

/** For reading: exact up to a billion, then 9.06B, then 1.58 × 10²⁴. */
export function readable(v: number, digits = 2): string {
  if (!Number.isFinite(v)) return '–';
  const a = Math.abs(v);
  if (a >= HUGE || (a > 0 && a < 1e-4)) {
    const [m, e] = v.toExponential(2).split('e');
    return `${m} × ${raise(Number(e))}`;
  }
  if (a >= BIG) return a >= 1e12 ? `${grouped(v / 1e12, 2)}T` : `${grouped(v / BIG, 2)}B`;
  // A small number keeps its first figures instead of rounding to zero.
  return a > 0 && a < 0.01 ? String(Number(v.toPrecision(2))) : grouped(v, digits);
}

/**
 * For an axis: as short as it can be, without the noise of binary fractions. 250,000; 2.5M; 10²⁴; 1.5×10²⁶.
 * `powers` is for an axis that reaches HUGE: it writes 10⁷ too, so one axis doesn't mix "10M" with "10¹⁵".
 */
export function tick(v: number, powers = false): string {
  const a = Math.abs(v);
  if (a >= (powers ? 1e4 : HUGE) || (a > 0 && a < 1e-4)) {
    const [m, e] = v.toExponential(3).split('e');
    const mantissa = Number(m);
    return Math.abs(mantissa) === 1 ? `${mantissa < 0 ? '−' : ''}${raise(Number(e))}` : `${mantissa}×${raise(Number(e))}`;
  }
  for (const [size, unit] of [[1e12, 'T'], [1e9, 'B'], [1e6, 'M']] as const) if (a >= size) return `${grouped(v / size, 3)}${unit}`;
  return String(grouped(v, 6));
}


/**
 * A whole number as the database hands it over, as a plain number; anything else as it is. One too large to be exact
 * (above 2⁵³) becomes the nearest number: Arrow throws on those, and one such total would take the whole result with it.
 */
export function plainNumber(v: unknown): unknown {
  if (typeof v === 'bigint') return Number(v);
  if (!v || typeof v !== 'object' || !('valueOf' in v)) return v;
  try {
    const n = v.valueOf();
    return typeof n === 'number' || typeof n === 'bigint' ? Number(n) : v;
  } catch {
    const text = String(v);
    return /^-?\d+$/.test(text) ? Number(text) : v;
  }
}
