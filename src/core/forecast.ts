// What a forecast needs before the model runner can work: an even series of whole periods, or groups by age. Pure:
// the runner does the predicting, and this only prepares its numbers and puts what comes back into words.
import { readable } from './number';

/** One period or age on a forecast's chart: what the data shows, what the model predicts, or both. */
export interface ForecastPoint { x: string; actual?: number; predicted?: number; low?: number; high?: number }

/** What an answer card needs to draw a forecast apart from an ordinary result. */
export interface Forecast { points: ForecastPoint[]; xLabel: string; yLabel: string; percent: boolean; test: string }

const MONTH = 365.25 / 12;
const at = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
const named = (i: number) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

export interface Series { labels: string[]; values: (number | null)[]; step: number; season: number; leftOut?: string; next: (n: number) => string }

/**
 * Months with a value, as a series with no holes. Its step is found from the gaps, so quarterly and yearly data work
 * too. `last` is the last day seen in a month: a final month that stops well before the others do is unfinished, and
 * would look like a fall. A month without rows is 0 for a sum or count, and unknown for anything else.
 */
export function evenSeries(rows: { month: string; value: number | null; last: string | null }[], additive: boolean): Series {
  const all = rows.filter((r) => r.month).sort((a, b) => at(a.month) - at(b.month));
  const days = all.slice(0, -1).flatMap((r) => (r.last ? [Number(r.last.slice(8, 10))] : [])).sort((a, b) => a - b);
  const final = all.at(-1), usual = days[Math.floor(days.length / 2)];
  const unfinished = days.length >= 3 && !!final?.last && Number(final.last.slice(8, 10)) < usual - 5;
  const kept = unfinished ? all.slice(0, -1) : all;
  const first = kept.length ? at(kept[0].month) : 0;
  const step = kept.slice(1).reduce((g, r, i) => gcd(g, at(r.month) - at(kept[i].month)), 0) || 1;
  const values = new Map(kept.map((r) => [at(r.month), r.value]));
  const count = kept.length ? (at(kept.at(-1)!.month) - first) / step + 1 : 0;
  const places = Array.from({ length: count }, (_, i) => first + i * step);
  return {
    labels: places.map(named), values: places.map((p) => (values.has(p) ? values.get(p)! : additive ? 0 : null)),
    step, season: 12 % step === 0 && step < 12 ? 12 / step : 1,
    ...(unfinished ? { leftOut: final!.month.slice(0, 7) } : {}),
    next: (n) => named(first + (count - 1 + n) * step),
  };
}

/** How old each month's rows are on the day the data was made, in months, counted from the middle of the month. */
export const agesOn = (asOf: string, months: string[]) => months.map((m) => (Date.parse(`${asOf.slice(0, 10)}T00:00:00Z`) - Date.parse(`${m.slice(0, 7)}-15T00:00:00Z`)) / 864e5 / MONTH);

/** Limits a forecast can't cross: below zero when nothing ever was, or outside 0 to 100 for a percentage. */
export function limitsOf(values: (number | null)[], percent: boolean): { lower?: number; upper?: number } {
  const seen = values.filter((v): v is number => v != null);
  return { ...(seen.every((v) => v >= 0) ? { lower: 0 } : {}), ...(percent && seen.every((v) => v >= 0 && v <= 100) ? { upper: 100 } : {}) };
}

/** Rows of numbers as the model runner reads them: CSV without names, `\N` for a missing one. */
export const csvOf = (rows: (number | null)[][]) => rows.map((r) => `${r.map((v) => v ?? '\\N').join(',')}\n`).join('');

export const valueText = (v: number, percent: boolean) => (percent ? `${v.toFixed(1)}%` : readable(v));

/** Predicted points as lines a model can copy from: each has its range beside it. */
export const pointLines = (points: ForecastPoint[], percent: boolean) => points.flatMap((p) => (p.predicted == null ? [] : [
  `${p.x}: ${valueText(p.predicted, percent)} (${valueText(p.low!, percent)} to ${valueText(p.high!, percent)})`,
]));
