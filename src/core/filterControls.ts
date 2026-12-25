// What a column is filtered with: two buttons for a yes/no, pills for a few values, a list to search for many, a range
// for numbers, spans of time for dates, a search for text. The columns are suggested (suggestedFilters.ts) or a person
// picks them, and the column's type decides the control unless someone chose one. Whichever it is, what comes out is the same Filter. Pure: no DOM, no I/O.
import type { FieldInfo } from './semantic';
import type { Filter, FilterValue } from './filter';

/** @guide filters 25 A control for each kind of data
 * The filters fit what they filter:
 *
 * {{filterControls}}
 *
 * In **Explore** they are under **Filter by column**, below the suggested filters, with how many rows each value has. The filters in use are at the top. In **Brief** they are in one line over the charts. It is the same filter in both.
 *
 * The columns listed follow what you are looking at: columns that make useful groups, dates and amounts, then the ones your charts and headline numbers use, and the ones you asked about lately. They change as those do, but never while you are using them, and a column with a filter on it stays. A connected [model](models) can add to the ranking; it works without one. [[Choose]] picks the columns yourself, and then they stay as you chose. Or say it: "let me filter by region and price".
 */
export const FILTER_CONTROLS = [
  { id: 'toggle', label: 'Switch', about: 'Two values, such as yes and no: one, the other or both' },
  { id: 'chips', label: 'Pills', about: 'A few values: click the ones to keep' },
  { id: 'picker', label: 'Searchable list', about: 'Many values: search, then tick the ones to keep' },
  { id: 'range', label: 'Range', about: 'Numbers: drag either end over the shape of the data' },
  { id: 'dates', label: 'Dates', about: 'The last months or years in the data, or two dates of your own' },
  { id: 'search', label: 'Search', about: 'Free text: rows that contain what you type' },
] as const;
export type ControlKind = (typeof FILTER_CONTROLS)[number]['id'];
export const CONTROL_IDS = FILTER_CONTROLS.map((c) => c.id);

/** One filter a dashboard offers: its column, and what it is filtered with. */
export interface FilterControl { column: string; as: ControlKind }

/** Most filters a dashboard offers at once. */
export const MAX_CONTROLS = 6;
/** Most values shown as pills. */
export const MAX_CHIPS = 8;
/** Most values a list to search may hold. */
export const MAX_PICKER = 2000;

/** The controls that work on a column, the one its type suggests first. None: nobody would filter by it. */
export function controlsFor(f: FieldInfo | undefined): ControlKind[] {
  if (!f || f.distinct === 0 || f.distinct === 1) return [];
  const n = f.distinct ?? Infinity;
  if (f.type === 'time') return ['dates'];
  if (f.type === 'flag') return ['toggle', 'chips'];
  // A number with a handful of values, such as a term of 3, 5 or 7 years, can also be picked from.
  if (f.type === 'number') return n <= MAX_CHIPS ? ['range', 'chips'] : ['range'];
  if (f.type === 'id') return ['search'];
  if (n <= MAX_CHIPS) return ['chips', 'picker'];
  return n <= MAX_PICKER ? ['picker', 'search'] : ['search'];
}

/** The filters as kept or as a model gave them, less what this data can't show, each with a control that works on it. */
export function usable(list: readonly { column: string; as?: ControlKind }[], fields: Record<string, FieldInfo>): FilterControl[] {
  const seen = new Set<string>();
  return list.flatMap(({ column, as }) => {
    const can = controlsFor(fields[column]);
    if (!can.length || seen.has(column)) return [];
    seen.add(column);
    return [{ column, as: as && can.includes(as) ? as : can[0] }];
  });
}

// ---------- Dates ----------

const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
/** Where the last so many months start: up to Mar 31, the last three start on Jan 1. */
function back(end: Date, months: number): Date {
  const next = new Date(end.getTime() + DAY);
  const at = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() - months, 1));
  const days = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 0)).getUTCDate();
  at.setUTCDate(Math.min(next.getUTCDate(), days));
  return at;
}

export interface DateSpan { id: string; label: string; min: string; max?: string }

/**
 * Spans that end where the data ends, not today: a file from last year still has a "last 3 months". Only those that
 * leave something out. `monthly`: the dates are the first of a month, so the last one stands for all of it.
 */
export function dateSpans(first: string, last: string, monthly = false): DateSpan[] {
  const a = new Date(`${first.slice(0, 10)}T00:00:00Z`), b = new Date(`${last.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime()) || a >= b) return [];
  const end = monthly ? new Date(Date.UTC(b.getUTCFullYear(), b.getUTCMonth() + 1, 0)) : b;
  const year = b.getUTCFullYear();
  const all: DateSpan[] = [
    { id: '1m', label: 'Last month', min: iso(back(end, 1)) },
    { id: '3m', label: 'Last 3 months', min: iso(back(end, 3)) },
    { id: '12m', label: 'Last 12 months', min: iso(back(end, 12)) },
    { id: 'year', label: String(year), min: `${year}-01-01` },
    { id: 'before', label: String(year - 1), min: `${year - 1}-01-01`, max: `${year - 1}-12-31` },
  ];
  const seen = new Set<string>();
  return all.filter((s) => {
    const key = `${s.min} ${s.max ?? ''}`;
    if ((!s.max && s.min <= iso(a)) || (s.max && s.max < iso(a)) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The spans a date column has, by its first and last day in the profile. Quarters have no months, and years have neither. */
export function spansOf(c: { min?: string; max?: string } | undefined, grain?: FieldInfo['grain']): DateSpan[] {
  const spans = dateSpans(String(c?.min ?? ''), String(c?.max ?? ''), grain === 'month' || grain === 'quarter');
  return grain === 'year' ? spans.filter((s) => s.id === 'year' || s.id === 'before') : grain === 'quarter' ? spans.filter((s) => s.id !== '1m') : spans;
}

/** The span a filter is, if it is one of them. */
export const spanOf = (f: Filter | undefined, spans: DateSpan[]) => (f ? spans.find((s) => s.min === f.min && s.max === f.max) : undefined);

// ---------- Numbers ----------

/** Bars the shape of a number is drawn in, behind its range. */
export const RANGE_BARS = 28;

/** Where a range can go: from `lo` to `hi` in even steps. A thumb at either end means "and beyond". */
export interface RangeScale { lo: number; hi: number; step: number }

const tidy = (v: number) => Number(v.toPrecision(12));

/**
 * The scale of a range, from the values most rows have. One income of nine million would push everyone else into the
 * first pixel, so the ends stand for everything past them.
 */
export function rangeScale(q: { min: number; max: number; low: number; high: number }, whole: boolean): RangeScale | null {
  const [a, b] = q.low < q.high ? [q.low, q.high] : [q.min, q.max];
  if (!Number.isFinite(a) || !Number.isFinite(b) || !(a < b)) return null;
  const rough = (b - a) / 100, ten = 10 ** Math.floor(Math.log10(rough));
  const nice = tidy([1, 2, 5, 10].map((m) => m * ten).find((x) => x >= rough * 0.999) ?? ten * 10);
  const step = whole ? Math.max(1, Math.round(nice)) : nice;
  return { lo: tidy(Math.floor(a / step) * step), hi: tidy(Math.ceil(b / step) * step), step };
}

/** What a filter's ends are on the scale. */
export function rangeAt(f: Filter | undefined, r: RangeScale): [number, number] {
  const clip = (v: FilterValue | undefined, or: number) => (v === undefined || !Number.isFinite(Number(v)) ? or : Math.min(r.hi, Math.max(r.lo, Number(v))));
  return [clip(f?.min, r.lo), clip(f?.max, r.hi)];
}

/** The ends of a filter from where the thumbs are: an end left at the edge is open. Null: nothing is left out. */
export function rangeEnds([a, b]: [number, number], r: RangeScale): { min?: string; max?: string } | null {
  const min = a > r.lo ? String(tidy(a)) : undefined, max = b < r.hi ? String(tidy(b)) : undefined;
  return min === undefined && max === undefined ? null : { ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }) };
}

// ---------- Yes and no ----------

const YES = new Set(['true', '1', 'yes', 'y', 't']), NO = new Set(['false', '0', 'no', 'n', 'f']);

/** A yes/no column's two values, yes first, in the words people use. Other pairs keep their own. */
export function toggleValues(values: readonly string[]): { value: string; label: string }[] {
  const low = values.map((v) => v.trim().toLowerCase());
  const yes = low.findIndex((v) => YES.has(v)), no = low.findIndex((v) => NO.has(v));
  if (values.length === 2 && yes >= 0 && no >= 0) return [{ value: values[yes], label: 'Yes' }, { value: values[no], label: 'No' }];
  return [...values].sort((x, y) => x.localeCompare(y, 'en', { numeric: true })).map((value) => ({ value, label: value.trim() || 'Blank' }));
}
