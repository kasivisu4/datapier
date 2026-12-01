// The data engine: DuckDB-Wasm in a Web Worker, loaded from this app (no CDN).
import * as duckdb from '@duckdb/duckdb-wasm';
// Engine files are copied to public/duckdb by scripts/setup-duckdb.mjs and served untouched.
// Paths resolve against the app's base path, so it also works under a subpath (e.g. GitHub Pages).
/** An absolute URL for a file in public/. */
export const appUrl = (path: string) => new URL(import.meta.env.BASE_URL + path.replace(/^\//, ''), location.origin).href;
const baseWasm = appUrl('duckdb/duckdb-base.wasm');
const baseWorker = appUrl('duckdb/duckdb-browser-base.worker.js');
const threadsWasm = appUrl('duckdb/duckdb-threads.wasm');
const threadsWorker = appUrl('duckdb/duckdb-browser-threads.worker.js');
const pthreadWorker = appUrl('duckdb/duckdb-browser-threads.pthread.worker.js');
import { coordinator, wasmConnector } from '@uwdata/vgplot';
import type { ColumnProfile, DatasetProfile } from '../core/types';
import { guardAst, preCheck } from '../core/sqlGuard';
import { RAW_TABLE, quoteIdent } from '../core/pack';
import { logStart } from '../app/log';

let dbPromise: Promise<{ db: duckdb.AsyncDuckDB; con: duckdb.AsyncDuckDBConnection; threads: boolean }> | null = null;

export function getDB() {
  dbPromise ??= (async () => {
    const bundles: duckdb.DuckDBBundles = {
      base: { mainModule: baseWasm, mainWorker: baseWorker },
      threads: { mainModule: threadsWasm, mainWorker: threadsWorker, pthreadWorker },
    };
    if (new URLSearchParams(location.search).has('single-thread')) delete bundles.threads;
    const bundle = await duckdb.selectBundle(bundles);
    const threads = bundle.mainModule === threadsWasm;
    let started: Awaited<ReturnType<typeof startEngine>>;
    if (threads) {
      try {
        started = await startEngine(bundle, 'multi-threaded', 10_000);
      } catch {
        // Some browsers never finish starting the threaded build. Don't hang: fall back.
        started = await startEngine({ mainModule: baseWasm, mainWorker: baseWorker, pthreadWorker: null }, 'single-threaded (fallback)', 30_000);
      }
    } else {
      started = await startEngine(bundle, 'single-threaded', 30_000);
    }
    // Mosaic shares this database so charts and our queries see the same tables.
    coordinator().databaseConnector(loggedConnector(wasmConnector({ duckdb: started.db, connection: started.con })));
    return started;
  })();
  return dbPromise;
}

async function startEngine(bundle: duckdb.DuckDBBundle, label: string, timeoutMs: number) {
  const done = logStart({ kind: 'app', source: 'Start DuckDB', title: `Start DuckDB ${label}`, request: bundle });
  const worker = new Worker(bundle.mainWorker!, { type: 'classic' });
  const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      db.instantiate(bundle.mainModule, bundle.pthreadWorker),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`did not start within ${timeoutMs / 1000} s`)), timeoutMs); }),
    ]);
    clearTimeout(timer);
    await db.open({ query: { castBigIntToDouble: true, castTimestampToDate: true } });
    const con = await db.connect();
    done({ response: { engine: label, version: await db.getVersion() } });
    return { db, con, threads: bundle.mainModule === threadsWasm };
  } catch (e) {
    clearTimeout(timer);
    worker.terminate();
    done({ status: 'error', error: errorText(e) });
    throw e;
  }
}

/** Wrap Mosaic's connector so every chart query shows in the Logs panel. */
function loggedConnector(inner: ReturnType<typeof wasmConnector>) {
  return {
    async query(req: { type: string; sql: string }) {
      const done = logStart({ kind: 'chart', source: 'Mosaic chart', title: firstLine(req.sql), request: { type: req.type, sql: req.sql } });
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const result: any = await inner.query(req as any);
        done({ response: req.type === 'arrow' && result ? { arrowBytes: result.byteLength ?? result.length } : { done: true } });
        return result;
      } catch (e) {
        done({ status: 'error', error: errorText(e) });
        throw e;
      }
    },
  };
}

const firstLine = (sql: string) => sql.replace(/\s+/g, ' ').trim().slice(0, 140);

let parserPromise: Promise<duckdb.AsyncDuckDBConnection> | null = null;

/**
 * A second, empty DuckDB used only to parse SQL before it runs. It holds no data,
 * and loads its json extension from this app (the threaded build can't load extensions).
 */
function getParser() {
  parserPromise ??= (async () => {
    const worker = new Worker(baseWorker, { type: 'classic' });
    const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker);
    await db.instantiate(baseWasm);
    const con = await db.connect();
    const repo = appUrl('duckdb-extensions').replace(/\/$/, '');
    await con.query(`SET custom_extension_repository = '${repo}'`);
    await con.query(`SET autoinstall_extension_repository = '${repo}'`);
    await con.query('LOAD json');
    return con;
  })();
  return parserPromise;
}

async function parse(sql: string): Promise<unknown> {
  const con = await getParser();
  const table = await con.query(`SELECT json_serialize_sql(${literal(sql)}) AS j`);
  return JSON.parse(String(table.toArray()[0].toJSON().j));
}

export type Row = Record<string, unknown>;

/** Internal queries written by DataPier itself (trusted). `source` labels it in the Logs panel. */
export async function query(sql: string, source = 'DataPier'): Promise<Row[]> {
  const { con } = await getDB();
  const done = logStart({ kind: 'sql', source, title: firstLine(sql), request: { sql } });
  let table;
  try {
    table = await con.query(sql);
  } catch (e) {
    done({ status: 'error', error: errorText(e) });
    throw e;
  }
  // Arrow hands dates back as epoch milliseconds; turn them into ISO dates.
  const dates = new Set(table.schema.fields.filter((f) => /^(Date|Timestamp)/.test(String(f.type))).map((f) => f.name));
  // Decimals arrive unscaled (1.5 as 15).
  const decimals = new Map(table.schema.fields.filter((f) => String(f.type).startsWith('Decimal')).map((f) => [f.name, (f.type as { scale: number }).scale]));
  const rows = table.toArray().map((r) => {
    const row = normalise(r.toJSON());
    for (const k of dates) if (typeof row[k] === 'number') row[k] = new Date(row[k] as number).toISOString().slice(0, 10);
    for (const [k, scale] of decimals) if (row[k] != null) row[k] = Number(row[k]) / 10 ** scale;
    return row;
  });
  done({ response: { rowCount: rows.length, columns: table.schema.fields.map((f) => `${f.name} ${String(f.type)}`), firstRows: rows.slice(0, 20) } });
  return rows;
}

export async function exec(sql: string, source = 'DataPier'): Promise<void> {
  const { con } = await getDB();
  const done = logStart({ kind: 'sql', source, title: firstLine(sql), request: { sql } });
  try {
    await con.query(sql);
    done({ response: { done: true } });
  } catch (e) {
    done({ status: 'error', error: errorText(e) });
    throw e;
  }
}

function normalise(row: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) {
    if (typeof v === 'bigint') out[k] = Number(v);
    else if (v instanceof Date) out[k] = v.toISOString().slice(0, 10);
    else if (v && typeof v === 'object' && 'valueOf' in v && typeof (v as { valueOf(): unknown }).valueOf() === 'number') out[k] = Number(v);
    else out[k] = v;
  }
  return out;
}

export type GuardedResult = { ok: true; rows: Row[]; columns: string[]; ms: number } | { ok: false; reason: string; blocked: boolean };

/** SQL from users or models: parsed by DuckDB, checked by the guard, then run. */
export async function guardedQuery(
  sql: string, allowedTables: string[], source = 'SQL', limit = 1000,
  /** Wraps the checked SQL before it runs, e.g. to filter the rows it reads. The guard checks the SQL as written. */
  scope: (body: string) => string = (body) => body,
): Promise<GuardedResult> {
  const done = logStart({ kind: 'guard', source, title: firstLine(sql), request: { sql, allowedTables } });
  const pre = preCheck(sql);
  if (!pre.ok) {
    done({ status: 'blocked', response: { stage: 'text pre-check', verdict: 'blocked', reason: pre.reason } });
    return { ok: false, reason: pre.reason, blocked: true };
  }
  const body = sql.trim().replace(/;\s*$/, '');
  let ast: unknown;
  try {
    ast = await parse(body);
  } catch (e) {
    done({ status: 'error', error: errorText(e), response: { stage: 'parse' } });
    return { ok: false, reason: errorText(e), blocked: false };
  }
  const verdict = guardAst(ast, allowedTables);
  if (!verdict.ok) {
    const root = ast as { error?: boolean; error_type?: string };
    // A plain syntax error is a mistake, not a blocked action.
    const blocked = !(root.error && root.error_type === 'parser');
    done({ status: blocked ? 'blocked' : 'error', response: { stage: 'parsed tree', verdict: blocked ? 'blocked' : 'syntax error', reason: verdict.reason, parsedTree: ast } });
    return { ok: false, reason: verdict.reason, blocked };
  }
  done({ response: { stage: 'parsed tree', verdict: 'allowed', parsedTree: ast } });
  const t0 = performance.now();
  try {
    const scoped = scope(body);
    const rows = await query(`SELECT * FROM (${scoped}) LIMIT ${limit}`, source);
    const columns = rows[0] ? Object.keys(rows[0]) : await columnsOf(scoped);
    return { ok: true, rows, columns, ms: performance.now() - t0 };
  } catch (e) {
    return { ok: false, reason: errorText(e), blocked: false };
  }
}

async function columnsOf(body: string): Promise<string[]> {
  const rows = await query(`DESCRIBE SELECT * FROM (${body})`, 'Read result columns');
  return rows.map((r) => String(r.column_name));
}

export const literal = (s: string) => `'${s.replaceAll("'", "''")}'`;
export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^.*?Error: /, '').split('\n')[0];

/** Load a CSV or Parquet file into the `raw` table. The file never leaves the browser. */
export async function loadFile(file: File | { name: string; url: string }): Promise<void> {
  const { db } = await getDB();
  const name = file.name.toLowerCase();
  const registered = `upload_${Date.now()}${name.endsWith('.parquet') ? '.parquet' : '.csv'}`;
  if ('url' in file) {
    const buf = new Uint8Array(await (await fetch(appUrl(file.url))).arrayBuffer());
    await db.registerFileBuffer(registered, buf);
  } else {
    await db.registerFileHandle(registered, file, duckdb.DuckDBDataProtocol.BROWSER_FILEREADER, true);
  }
  const reader = name.endsWith('.parquet') ? `read_parquet('${registered}')` : `read_csv('${registered}', sample_size = 20000)`;
  await exec(`CREATE OR REPLACE TABLE ${RAW_TABLE} AS SELECT * FROM ${reader}`, `Load ${file.name}`);
  await db.dropFile(registered).catch(() => {});
}

/** Profiling is a Tool: plain SQL, no model. */
export async function profile(fileName: string): Promise<DatasetProfile> {
  const summary = await query(`SUMMARIZE ${RAW_TABLE}`, 'Profile');
  const [{ n }] = await query(`SELECT count(*) AS n FROM ${RAW_TABLE}`, 'Profile');
  const columns: ColumnProfile[] = [];
  for (const s of summary) {
    const name = String(s.column_name);
    const type = String(s.column_type);
    const col: ColumnProfile = {
      name, type,
      nullPct: Number(String(s.null_percentage).replace('%', '')) || 0,
      distinct: Number(s.approx_unique) || 0,
      min: s.min == null ? undefined : String(s.min),
      max: s.max == null ? undefined : String(s.max),
      avg: s.avg == null || Number.isNaN(Number(s.avg)) ? undefined : Number(s.avg),
    };
    if (/VARCHAR/.test(type) && col.distinct <= 60) {
      const qn = `"${name.replaceAll('"', '""')}"`;
      col.top = (await query(`SELECT CAST(${qn} AS VARCHAR) AS v, count(*) AS n FROM ${RAW_TABLE} GROUP BY 1 ORDER BY 2 DESC LIMIT 8`, 'Profile')).map((r) => ({ value: String(r.v), n: Number(r.n) }));
    }
    columns.push(col);
  }
  const rows = Number(n);
  const fingerprint = `${fileName}|${rows}|${columns.map((c) => `${c.name}:${c.type}:${c.max}`).join(',')}`;
  return { table: RAW_TABLE, fileName, rows, columns, fingerprint };
}

/** Rebuild the view compiled from the Brief, and drop cached chart queries. */
export async function applyView(viewName: string, select: string): Promise<void> {
  await exec(`CREATE OR REPLACE VIEW ${quoteIdent(viewName)} AS ${select}`, 'Rebuild view from the Brief');
  coordinator().clear({ cache: true, clients: false });
}
