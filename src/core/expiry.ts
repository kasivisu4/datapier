// The day a published Data Product goes out of date. A calendar day, not a moment: it still holds on that day, wherever
// the reader is, and is marked as out of date from the next one on. Pure.

const DAY = /^\d{4}-\d\d-\d\d$/;
/** Whether it is a real day, written as 2027-01-31. */
export function isDay(v: unknown): v is string {
  if (typeof v !== 'string' || !DAY.test(v) || v < '2000-01-01') return false;
  const d = new Date(`${v}T00:00:00Z`);
  // JavaScript reads February 30 as March 2.
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}
const two = (n: number) => String(n).padStart(2, '0');
/** Today, where this browser is. */
export const today = (now = new Date()) => `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
export const isExpired = (on: string | undefined, now = today()) => !!on && now > on;
/** The day some days after another. */
export function daysAfter(day: string, days: number): string {
  const d = new Date(`${day.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
