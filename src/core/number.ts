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

/** `readable` as SQL text, for numbers a chart prints from its own query. `small` is how a number under a billion is written. */
export function readableSql(v: string, small: string): string {
  const exp = `split_part(format('{:.2e}', CAST(${v} AS DOUBLE)), 'e', 2)`;
  return `CASE WHEN abs(${v}) >= 1e15 THEN split_part(format('{:.2e}', CAST(${v} AS DOUBLE)), 'e', 1) || ' × 10' || translate(CAST(CAST(${exp} AS INTEGER) AS VARCHAR), '0123456789', '${SUPER}')`
    + ` WHEN abs(${v}) >= 1e12 THEN format('{:.2f}T', CAST(${v} AS DOUBLE) / 1e12) WHEN abs(${v}) >= 1e9 THEN format('{:.2f}B', CAST(${v} AS DOUBLE) / 1e9) ELSE ${small} END`;
}
