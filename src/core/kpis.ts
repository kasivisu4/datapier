// How much each headline number says. A model picks it for each one (Auto), or a person does: for all of them at once,
// or a step more or less on one. It never changes a number. Pure: no DOM, no I/O.

/** @guide arrange 47 How much the headline numbers say
 * Each number on top can say more or less:
 *
 * {{kpiDetails}}
 *
 * **Auto** leaves it to the [model](models): the number that needs the most explaining says the most. Without a model they are all Compact. Choose one for all of them in the dashboard's ⋯ menu, or use − and + on a single one. [[Reset to AI]] hands it back.
 *
 * **?** beside a number opens what it means, how it is worked out, which rows are in it and what to watch out for. A dashed end of a line marks months that are too new to judge, or not over yet.
 */
export const KPI_DETAILS = [
  { id: 'compact', label: 'Compact', about: 'The number, how it compares with all rows, and its line by month' },
  { id: 'detailed', label: 'Detailed', about: 'Also its highest, lowest and latest month' },
] as const;
export type KpiDetail = (typeof KPI_DETAILS)[number]['id'];
export const KPI_DETAIL_IDS = KPI_DETAILS.map((d) => d.id);

/** What a person chose. Nothing chosen is Auto. */
export interface KpiChoices {
  /** For every number. */
  all?: KpiDetail;
  /** For single ones, over `all`. */
  each?: { kpi: string; as: KpiDetail }[];
}

/** Dashboards saved before there were two choices can still say 'standard', which is what Compact shows now. */
export const knownDetail = (as: string): KpiDetail => KPI_DETAIL_IDS.find((id) => id === as) ?? 'compact';

/** What one number shows, and who decided. */
export function detailOf(kpi: string, chosen: KpiChoices | undefined, model: Record<string, KpiDetail> | null): { as: KpiDetail; by: 'person' | 'all' | 'model' | 'default' } {
  const own = chosen?.each?.find((c) => c.kpi === kpi);
  if (own) return { as: knownDetail(own.as), by: 'person' };
  if (chosen?.all) return { as: knownDetail(chosen.all), by: 'all' };
  return model?.[kpi] ? { as: model[kpi], by: 'model' } : { as: 'compact', by: 'default' };
}

/** One step more or less, or null at the end. */
export const stepDetail = (as: KpiDetail, by: 1 | -1): KpiDetail | null => KPI_DETAIL_IDS[KPI_DETAIL_IDS.indexOf(as) + by] ?? null;

/** Choose for one number; `null` gives it back to Auto (or to what was chosen for all). */
export function chooseOne(chosen: KpiChoices | undefined, kpi: string, as: KpiDetail | null): KpiChoices {
  const each = [...(chosen?.each ?? []).filter((c) => c.kpi !== kpi), ...(as ? [{ kpi, as }] : [])];
  return { ...(chosen?.all ? { all: chosen.all } : {}), ...(each.length ? { each } : {}) };
}

/**
 * Whether a month is too new for something that takes `months` to happen: its last rows haven't had that long by the
 * day the data ends. `month` is "2025-06", `asOf` a date.
 */
export function tooNew(month: string, asOf: string, months: number): boolean {
  const [y, m] = month.split('-').map(Number), end = Date.parse(`${asOf.slice(0, 10)}T00:00:00Z`);
  if (!y || !m || Number.isNaN(end)) return false;
  return Date.UTC(y, m + months, 1) > end;
}

export interface TrendPoint { month: string; value: number; /** Too new to judge. */ open: boolean }

/** Whether the data ends before the month does: a total of half a month looks like a fall. */
export function unfinished(month: string, asOf: string): boolean {
  const [y, m] = month.split('-').map(Number), last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return asOf.slice(0, 10) < last;
}

/** The months with a value, in order, each marked if it is too new or not over. */
export const trendOf = (rows: readonly { month: string; value: unknown }[], asOf: string | null, months?: number): TrendPoint[] =>
  rows.filter((r) => r.value != null && Number.isFinite(Number(r.value))).map((r) => ({ month: r.month, value: Number(r.value), open: !!asOf && (unfinished(r.month, asOf) || (!!months && tooNew(r.month, asOf, months))) }));

/** The highest, lowest and last months that can be judged. Null with fewer than three. */
export function trendFacts(points: readonly TrendPoint[]): { high: TrendPoint; low: TrendPoint; last: TrendPoint } | null {
  const ok = points.filter((p) => !p.open);
  if (ok.length < 3) return null;
  return { high: ok.reduce((a, b) => (b.value > a.value ? b : a)), low: ok.reduce((a, b) => (b.value < a.value ? b : a)), last: ok.at(-1)! };
}

/** Headline numbers as they came back, with the view they were read from and the words for what narrowed it then. */
export interface KpiReading<R> { view: string; key: string; row: R; says: string[] }

/**
 * What the headline numbers show: the last reading that came back, with the words it was read under. While a new
 * filter is still being read, the old numbers keep their old words (marked pending), so new words never sit over old numbers.
 * `key`: which numbers are asked for; a reading of other numbers shows nothing. `all`: the view of every row.
 */
export function settledKpis<R>(reading: KpiReading<R> | null, now: { view: string; key: string }, all: string): { row: R | null; says: string[]; filtered: boolean; pending: boolean } {
  const ok = reading && reading.key === now.key ? reading : null;
  if (!ok) return { row: null, says: [], filtered: now.view !== all, pending: true };
  return { row: ok.row, says: ok.says, filtered: ok.view !== all, pending: ok.view !== now.view };
}

const nextMonth = (month: string) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7); };

/** The last month that can be judged and the month right before it: what an unfiltered number's change is over. */
export function latestChange(points: readonly TrendPoint[]): { last: TrendPoint; before: TrendPoint; change: number } | null {
  const ok = points.filter((p) => !p.open), last = ok.at(-1), before = ok.at(-2);
  return last && before && nextMonth(before.month) === last.month ? { last, before, change: last.value - before.value } : null;
}

const DAY = 86_400_000;
const at = (date: string) => Date.parse(`${date.slice(0, 10)}T00:00:00Z`);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * The period of the same length just before a date filter's. Whole months stay whole months, so a year is compared
 * with a year. `end`: the last day of the rows the numbers are worked out from, which is where the period really ends
 * however far the filter reaches; `first`: the data's first. Null when the data doesn't
 * reach back over the whole of that period, as half a period would look like a fall.
 */
export function priorRange(range: { min?: unknown; max?: unknown }, first: string, end: string, monthly = false): { min: string; max: string } | null {
  const from = at(String(range.min ?? ''));
  let to = Math.min(at(String(range.max ?? end)), at(end));
  if (monthly) { const d = new Date(to); to = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0); }
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return null;
  const a = new Date(from), after = new Date(to + DAY);
  const months = (after.getUTCFullYear() - a.getUTCFullYear()) * 12 + after.getUTCMonth() - a.getUTCMonth();
  const whole = a.getUTCDate() === 1 && after.getUTCDate() === 1;
  const min = whole ? Date.UTC(a.getUTCFullYear(), a.getUTCMonth() - months, 1) : from - (to - from + DAY);
  return min < at(first) ? null : { min: iso(min), max: iso(from - DAY) };
}
