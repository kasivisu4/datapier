// Dates grouped into periods: where one starts and ends, and what it is called. Everything is in UTC, as the
// data is: in local time a month would start on the last evening of the month before. Pure.
import { TIME_UNITS, type TimeUnit } from './chartSpec';

/** How a chart's dates are grouped. `each`: every date on its own. */
export type Period = TimeUnit | 'each';

/** The longer of two groupings: dates that are quarters already have no months in them. */
export const coarser = (a: TimeUnit, b?: TimeUnit): TimeUnit => (b && TIME_UNITS.indexOf(b) < TIME_UNITS.indexOf(a) ? b : a);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY = 86_400_000;

/** Where the period holding this moment starts. Weeks start on Monday, as DuckDB's do. */
export function startOf(at: Date, unit: TimeUnit): Date {
  const [y, m, d] = [at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()];
  switch (unit) {
    case 'year': return new Date(Date.UTC(y, 0));
    case 'quarter': return new Date(Date.UTC(y, m - (m % 3)));
    case 'month': return new Date(Date.UTC(y, m));
    case 'week': return new Date(Date.UTC(y, m, d - ((at.getUTCDay() + 6) % 7)));
    case 'day': return new Date(Date.UTC(y, m, d));
  }
}

/** Where the next period starts. */
export function nextOf(start: Date, unit: TimeUnit): Date {
  const [y, m, d] = [start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()];
  switch (unit) {
    case 'year': return new Date(Date.UTC(y + 1, 0));
    case 'quarter': return new Date(Date.UTC(y, m + 3));
    case 'month': return new Date(Date.UTC(y, m + 1));
    case 'week': return new Date(Date.UTC(y, m, d + 7));
    case 'day': return new Date(start.getTime() + DAY);
  }
}

export const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** A period's name: "2014", "Q2 2014", "Jun 2014", "Jun 2, 2014". */
export function periodName(at: Date, unit: Period): string {
  const y = at.getUTCFullYear(), m = at.getUTCMonth();
  if (unit === 'year') return String(y);
  if (unit === 'quarter') return `Q${Math.floor(m / 3) + 1} ${y}`;
  if (unit === 'month') return `${MONTHS[m]} ${y}`;
  return `${MONTHS[m]} ${at.getUTCDate()}, ${y}`;
}

/**
 * The same names as d3 time formats, which a Mosaic spec can hold. The app draws its own labels in their
 * place (see spec/dress.ts), so that the year isn't repeated under every bar.
 */
export const PERIOD_FORMAT: Record<Period, string> = { year: '%Y', quarter: 'Q%q %Y', month: '%b %Y', week: '%b %-d, %Y', day: '%b %-d, %Y', each: '%b %-d, %Y' };
export const periodOfFormat = (format: unknown): Period | undefined => (Object.keys(PERIOD_FORMAT) as Period[]).find((p) => PERIOD_FORMAT[p] === format);

/** Labels side by side along an axis: every `step`th, with the year only under the first one and where it changes. */
export function periodLabels(dates: Date[], unit: Period, step: number): string[] {
  let year: number | undefined;
  return dates.map((d, i) => {
    if (i % step) return '';
    const name = periodName(d, unit);
    if (unit === 'year') return name;
    const y = d.getUTCFullYear();
    const short = name.replace(/,? \d{4}$/, '');
    const label = y === year ? short : `${short}\n${y}`;
    year = y;
    return label;
  });
}

/** Whether a column holds years as plain numbers (1952, 1957…): named like one, and every value could be one. */
export const holdsYears = (c: { name: string; type: string; min?: string; max?: string }) =>
  /INT/i.test(c.type) && /(^|[^a-z])(year|yr)([^a-z]|$)|[a-z]Year$/i.test(c.name) && Number(c.min) >= 1500 && Number(c.max) < 2200;
