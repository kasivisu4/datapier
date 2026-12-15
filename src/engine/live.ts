// The ClickHouse side of the Database seam: how a Live dataset reads rows, profiles itself and draws charts.
// Every query is sent with the dataset's views written in (core/live) and read-only (app/connection).
import type { ColumnProfile, DatasetProfile } from '../core/types';
import { liveProfileSql, liveType } from '../core/live';
import { holdsYears } from '../core/period';
import { RAW_TABLE, quoteIdent } from '../core/pack';
import { liveColumns, liveSend } from '../app/connection';

export type Row = Record<string, unknown>;

const firstLine = (sql: string) => sql.replace(/\s+/g, ' ').trim().slice(0, 140);

/** Rows of a query, and its columns even when there are none. `sql` has the views written in. */
export async function liveRows(sql: string, purpose: string): Promise<{ rows: Row[]; columns: string[] }> {
  const res = await liveSend(sql, `${purpose}: ${firstLine(sql)}`.slice(0, 160), 'JSON');
  const { data, meta } = await res.json() as { data: Row[]; meta: { name: string }[] };
  return { rows: data, columns: meta.map((m) => m.name) };
}

/**
 * What the profile of a Loaded dataset has, from one query on the server, plus the commonest values of columns with
 * few. `body` is the dataset's own query.
 */
export async function liveProfile(fileName: string, body: string): Promise<DatasetProfile> {
  const from = `(${body}) AS ${quoteIdent(RAW_TABLE)}`;
  const described = await liveColumns(body);
  const [r] = (await liveRows(liveProfileSql(described, from), 'Profile')).rows;
  const rows = Number(r.n);
  const columns: ColumnProfile[] = [];
  for (const [i, c] of described.entries()) {
    const type = liveType(c.type);
    const col: ColumnProfile = {
      name: c.name, type,
      nullPct: rows ? Math.round((Number(r[`null_${i}`]) * 10000) / rows) / 100 : 0,
      distinct: Number(r[`distinct_${i}`]) || 0,
      min: r[`min_${i}`] == null ? undefined : String(r[`min_${i}`]),
      max: r[`max_${i}`] == null ? undefined : String(r[`max_${i}`]),
      avg: r[`avg_${i}`] == null || !Number.isFinite(Number(r[`avg_${i}`])) ? undefined : Number(r[`avg_${i}`]),
    };
    if (type === 'VARCHAR' && col.distinct <= 60) {
      const q = quoteIdent(c.name);
      col.top = (await liveRows(`SELECT toString(${q}) AS v, count() AS n FROM ${from} GROUP BY 1 ORDER BY 2 DESC LIMIT 8`, 'Profile')).rows
        .map((t) => ({ value: String(t.v), n: Number(t.n) }));
    }
    if (holdsYears(col)) col.grain = 'year';
    columns.push(col);
  }
  const fingerprint = `${fileName}|live|${rows}|${columns.map((c) => `${c.name}:${c.type}:${c.max}`).join(',')}`;
  return { table: RAW_TABLE, fileName, rows, columns, fingerprint, live: true };
}

/** Mosaic's connector for a Live dataset: its chart queries, with the views written in by `inline`. */
export function liveConnector(inline: (sql: string) => string) {
  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    async query(req: { type: string; sql: string }, opts: { signal?: AbortSignal } = {}): Promise<any> {
      const sql = inline(req.sql);
      if (req.type === 'preagg') throw new Error('Pre-aggregation is off for Live datasets.');
      if (req.type === 'exec') {
        await (await liveSend(sql, firstLine(req.sql), 'JSON', { kind: 'chart', signal: opts.signal })).text();
        return;
      }
      const res = await liveSend(sql, firstLine(req.sql), 'ArrowStream', { kind: 'chart', signal: opts.signal });
      return new Uint8Array(await res.arrayBuffer());
    },
  };
}
