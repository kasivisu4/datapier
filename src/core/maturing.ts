// Says when a result over time can mislead because its newest periods haven't had time to fill in. Pure.
import type { Measure } from './pack';

const plain = (sql: string) => sql.toLowerCase().replace(/["\s]+/g, '');
const PERIOD = /^\d{4}(-(\d{2}|q[1-4]))?(-\d{2})?([ t].*)?$/i;
const isPeriod = (v: unknown, name: string) => v instanceof Date || (typeof v === 'string' && PERIOD.test(v))
  || ((typeof v === 'number' || typeof v === 'bigint') && /year/i.test(name) && Number(v) >= 1900 && Number(v) <= 2100);

/** The note a chart of this measure carries on the dashboard, for a query a model or a person wrote. None when it isn't over time. */
export function maturingNote(sql: string, rows: Record<string, unknown>[], columns: string[], measures: Measure[]): string | undefined {
  if (rows.length < 2 || !columns.some((c) => rows.every((r) => isPeriod(r[c], c)) && String(rows[0][c]) !== String(rows.at(-1)![c]))) return undefined;
  const written = plain(sql);
  return measures.find((m) => m.matures && written.includes(plain(m.matures.hits)))?.matures!.note;
}
