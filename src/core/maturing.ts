// Says when a result over time can mislead because its newest periods haven't had time to fill in. Pure.
import { drawnSpec, type ChartSpec } from './chartSpec';
import type { DomainPack, Measure } from './pack';

const plain = (sql: string) => sql.toLowerCase().replace(/["\s]+/g, '');
const PERIOD = /^\d{4}(-(\d{2}|q[1-4]))?(-\d{2})?([ t].*)?$/i;
const isPeriod = (v: unknown, name: string) => v instanceof Date || (typeof v === 'string' && PERIOD.test(v))
  || ((typeof v === 'number' || typeof v === 'bigint') && /year/i.test(name) && Number(v) >= 1900 && Number(v) <= 2100);

/** How much lower the newest periods have to be, as a share of the ones before: less than this is noise, not a fall. */
const LOWER_BY = 0.05;
const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;

/**
 * Whether a series is lower at its newest end, which is what the note explains: flat or rising, there is nothing to explain.
 * `newest`: how many periods say too little (Measure.matures.after), and never more than half of them. Days count by their month.
 */
export function newestLower(points: readonly { at: string; v: number }[], newest = 1): boolean {
  const periods = new Map<string, number[]>();
  for (const { at, v } of points) {
    if (!Number.isFinite(v)) continue;
    const key = at.slice(0, 7);
    periods.set(key, [...(periods.get(key) ?? []), v]);
  }
  const values = [...periods].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, list]) => mean(list));
  if (values.length < 2) return false;
  const from = values.length - Math.max(1, Math.min(newest, Math.floor(values.length / 2)));
  const before = mean(values.slice(0, from));
  return before - mean(values.slice(from)) > LOWER_BY * Math.abs(before);
}

/** What the pack says about a chart over time of something that takes time to happen. Nothing for any other chart. */
export function maturesOverTime(spec: ChartSpec, measures: readonly Measure[], derived: DomainPack['derivedColumns']): Measure['matures'] {
  const x = drawnSpec(spec).x, y = spec.y;
  return x && 'field' in x && derived.some((c) => c.grain && c.name === x.field) && y && 'measure' in y
    ? measures.find((m) => m.id === y.measure)?.matures : undefined;
}

/**
 * The note a chart of this measure carries on the dashboard, for a query a model or a person wrote. None when it isn't
 * over time, or when its newest periods aren't lower.
 */
export function maturingNote(sql: string, rows: Record<string, unknown>[], columns: string[], measures: Measure[]): string | undefined {
  if (rows.length < 2) return undefined;
  const time = columns.find((c) => rows.every((r) => isPeriod(r[c], c)) && String(rows[0][c]) !== String(rows.at(-1)![c]));
  if (!time) return undefined;
  const written = plain(sql), matures = measures.find((m) => m.matures && written.includes(plain(m.matures.hits)))?.matures;
  if (!matures) return undefined;
  const at = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v));
  // The query can call the measure anything, so any of its numbers that falls will do.
  const falls = (c: string) => newestLower(rows.flatMap((r) => (r[c] == null || r[c] instanceof Date ? [] : [{ at: at(r[time]), v: Number(r[c]) }])), matures.after);
  return columns.some((c) => c !== time && falls(c)) ? matures.note : undefined;
}
