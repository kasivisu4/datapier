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
import { Coordinator } from '@uwdata/mosaic-core';
import { clickHouseCodeGenerator } from '@uwdata/mosaic-sql';
import { setDialect, textSql } from '../core/dialect';
import { outsideCalls, withViews } from '../core/live';
import { liveBody, liveConnector, liveProfile, liveRows, liveTableFunctions } from './live';
import type { ColumnProfile, DatasetProfile } from '../core/types';
import { guardAst, preCheck } from '../core/sqlGuard';
import { RAW_TABLE, quoteIdent } from '../core/pack';
import { cleaning } from './cleaning';
import { pipelines } from './pipeline';
import { allQuartersSql, firstValuesSql, isQuarterlySql, looksLikeQuarter, toDatesSql } from '../core/quarter';
import { holdsYears } from '../core/period';
import { NO_ROWS, storedColumn, MAX_TABLE, csvProblem, csvRowsToCheck, findBrokenRowSql, formatOf, storedType, type DataFormat } from '../core/dataFormat';
import { countsExactly, distinctSql } from '../core/distinct';
import { plainNumber } from '../core/number';
import { readCsvSql, sharedColumns, writeCsvSql, type SharedColumn } from '../core/share';
import { logStart } from '../app/log';
import { ArrowMessages, arrowPiece } from '../core/clickhouse';

let dbPromise: Promise<{ db: duckdb.AsyncDuckDB; con: duckdb.AsyncDuckDBConnection; threads: boolean }> | null = null;

/**
 * The Database seam. A Loaded dataset is in this browser's DuckDB. A Live one stays in ClickHouse: `body` is its
 * query, and `views` the SQL of each view DataPier would have created, written into every query instead.
 */
let live: { body: string; views: Record<string, string> } | null = null;
/** The charts' coordinator for Loaded datasets, kept while a Live one has its own. */
let loadedCoordinator: Coordinator | null = null;
const duckCoordinator = () => loadedCoordinator ?? coordinator();

export const isLive = () => live != null;
export { liveBody };

const switched: (() => void)[] = [];
/** Hear when charts move to another database: what they had selected was about the other one's charts. */
export const onDatabaseChange = (fn: () => void) => { switched.push(fn); };
const liveSql = (sql: string) => withViews(sql, live!.views, live!.body, RAW_TABLE);

/**
 * Open a Live dataset: `body` is a ClickHouse query. Charts get their own Mosaic coordinator, writing ClickHouse's
 * SQL, without pre-aggregation (it would need write access: ADR 0001). Its requests are logged by the connection.
 */
export function useLive(body: string): void {
  live = { body, views: {} };
  setDialect('clickhouse');
  loadedCoordinator ??= coordinator();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  coordinator(new Coordinator(liveConnector(liveSql) as any, { preagg: { enabled: false }, sqlCodegen: clickHouseCodeGenerator }));
  switched.forEach((fn) => fn());
}

/** Back to this browser's DuckDB, before a Loaded dataset opens. */
export function useLoaded(): void {
  if (!live) return;
  live = null;
  setDialect('duckdb');
  if (loadedCoordinator) coordinator(loadedCoordinator);
  loadedCoordinator = null;
  switched.forEach((fn) => fn());
}

/** For a coordinator of its own (the spec editor): ClickHouse's SQL on a Live dataset, else Mosaic's default. */
export const chartCodegen = () => (live ? { sqlCodegen: clickHouseCodeGenerator } : {});

/** A selection's predicate as SQL for the open dataset's database: Mosaic's own text is DuckDB's (`epoch_ms`). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const predicateSql = (p: unknown): string => (live && p != null && typeof p === 'object' ? clickHouseCodeGenerator.toString(p as any) : String(p));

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
    duckCoordinator().databaseConnector(loggedConnector(wasmConnector({ duckdb: started.db, connection: started.con })));
    return started;
  })();
  return dbPromise;
}

/** @guide start 50 Run it on your own computer
 * You need [Node](https://nodejs.org) {{node}} or newer and [pnpm](https://pnpm.io).
 *
 * ```bash
 * git clone {{repo}}.git
 * cd datapier
 * pnpm install
 * pnpm dev
 * ```
 *
 * This is faster on large files: it uses several processor threads, which the hosted site can't.
 */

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
    await neverFetchExtensions(con);
    done({ response: { engine: label, version: await db.getVersion() } });
    return { db, con, threads: bundle.mainModule === threadsWasm };
  } catch (e) {
    clearTimeout(timer);
    worker.terminate();
    done({ status: 'error', error: errorText(e) });
    throw e;
  }
}

/** DuckDB downloads extensions from its website when SQL needs one. With this, that SQL fails and says so instead. */
async function neverFetchExtensions(con: duckdb.AsyncDuckDBConnection) {
  await con.query('SET autoinstall_known_extensions = false');
  await con.query('SET autoload_known_extensions = false');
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

/**
 * A second, empty DuckDB that can load extensions, which the threaded build can't. Single-threaded, and the
 * extension comes from this app. `stop` gives its memory back.
 */
async function startHelper(extension: 'json' | 'parquet') {
  const worker = new Worker(baseWorker, { type: 'classic' });
  try {
    const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker);
    await db.instantiate(baseWasm);
    const con = await db.connect();
    const repo = appUrl('duckdb-extensions').replace(/\/$/, '');
    await con.query(`SET custom_extension_repository = '${repo}'`);
    await con.query(`SET autoinstall_extension_repository = '${repo}'`);
    await con.query(`LOAD ${extension}`);
    await neverFetchExtensions(con);
    return { db, con, stop: () => worker.terminate() };
  } catch (e) {
    worker.terminate();
    throw e;
  }
}

let parserPromise: Promise<duckdb.AsyncDuckDBConnection> | null = null;

/** Parses SQL before it runs. It holds no data. */
function getParser() {
  parserPromise ??= startHelper('json').then((h) => h.con);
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
  if (live) return (await liveRows(liveSql(sql), source)).rows;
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
  if (live) throw new Error('A Live dataset only reads.');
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
    if (v instanceof Date) out[k] = v.toISOString().slice(0, 10);
    else out[k] = plainNumber(v);
  }
  return out;
}

/**
 * A connection for specs a person edits: every query is parsed and checked first, and only reading `tables` is let
 * through. `onProblem` hears why a chart's query was refused or failed.
 */
export function guardedConnector(tables: string[], onProblem: (message: string) => void) {
  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    async query(req: any): Promise<any> {
      const sql = String(req.sql);
      const describe = /^\s*DESC(RIBE)?\s+/i.exec(sql);
      const body = describe ? sql.slice(describe[0].length) : sql;
      try {
        // On a Live dataset ClickHouse's grants decide what SQL may read; DuckDB's parser can't read ClickHouse's SQL.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        if (live) return await (coordinator().databaseConnector() as any).query(req);
        await getDB();
        // Mosaic also describes a table by its name alone.
        const verdict = guardAst(await parse(describe && !/^\s*(SELECT|WITH|FROM|\()/i.test(body) ? `FROM ${body}` : body), tables);
        if (!verdict.ok) {
          logStart({ kind: 'guard', source: 'Spec editor', title: firstLine(sql), request: { sql, allowedTables: tables } })({ status: 'blocked', response: { verdict: 'blocked', reason: verdict.reason } });
          throw new Error(verdict.reason);
        }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return await (coordinator().databaseConnector() as any).query(req);
      } catch (e) {
        // Mosaic carries on when it can't describe a column, and the chart's own query then says what is wrong.
        if (!describe) onProblem(errorText(e));
        throw e;
      }
    },
  };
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
  if (live) return liveGuarded(body, scope, source, limit, done);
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

/**
 * A person's or model's SQL on a Live dataset goes to ClickHouse as written, unless it calls a table function that
 * reaches past the server (`outsideCalls`). ClickHouse's grants and read-only mode stop changes; DuckDB's parser
 * can't read ClickHouse's SQL, so there is no other guard to pass (ADR 0001).
 */
async function liveGuarded(body: string, scope: (body: string) => string, source: string, limit: number, done: ReturnType<typeof logStart>): Promise<GuardedResult> {
  const outside = outsideCalls(body, await liveTableFunctions());
  if (outside.length) {
    const reason = `This SQL calls ${outside.join(', ')}, which reaches past the ClickHouse server's own tables. On a Live dataset an answer may only read the server's tables.`;
    done({ response: { stage: 'Live', verdict: 'blocked', reason } });
    return { ok: false, reason, blocked: true };
  }
  done({ response: { stage: 'Live', verdict: 'sent to ClickHouse, which only lets this user read' } });
  const t0 = performance.now();
  try {
    const { rows, columns } = await liveRows(liveSql(`SELECT * FROM (\n${scope(body)}\n) AS answer LIMIT ${limit}`), source);
    return { ok: true, rows, columns, ms: performance.now() - t0 };
  } catch (e) {
    return { ok: false, reason: errorText(e), blocked: false };
  }
}

async function columnsOf(body: string): Promise<string[]> {
  const rows = await query(`DESCRIBE SELECT * FROM (${body})`, 'Read result columns');
  return rows.map((r) => String(r.column_name));
}

export const literal = textSql;
export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^.*?Error: /, '').split('\n')[0];

/**
 * Load a data file into the `raw` table, or into `table` beside it (one of several sources). Reading it sends nothing
 * anywhere. If it fails, the table stays as it was. Returns the columns that were quarters written as text, now dates.
 */
export async function loadFile(source: File | { name: string; url: string }, table: string = RAW_TABLE): Promise<string[]> {
  const file = 'url' in source ? new File([await (await fetch(appUrl(source.url))).blob()], source.name) : source;
  const format = formatOf(file.name, new Uint8Array(await file.slice(0, 1024).arrayBuffer()));
  await (format === 'csv' ? loadCsv(file, table) : loadThroughHelper({ ...fromFile(file, format), table }));
  return readQuarters(table);
}

async function readQuarters(table: string = RAW_TABLE): Promise<string[]> {
  const texts = (await query(`DESCRIBE ${table}`, 'Look for quarters')).filter((c) => c.column_type === 'VARCHAR').map((c) => String(c.column_name));
  if (!texts.length) return [];
  const [first] = await query(firstValuesSql(table, texts), 'Look for quarters');
  const found: string[] = [];
  for (const [i, c] of texts.entries()) {
    if (!looksLikeQuarter(first?.[`c${i}`]) || !(await query(allQuartersSql(table, c), 'Look for quarters'))[0]?.ok) continue;
    await exec(toDatesSql(table, c), `Read ${c} as quarters`);
    found.push(c);
  }
  return found;
}

/** The columns a reader finds in a file, and the SQL that reads them as the types DataPier stores. */
async function columnsToRead(con: duckdb.AsyncDuckDBConnection, reader: string) {
  const columns = (await con.query(`DESCRIBE SELECT * FROM ${reader}`)).toArray().map((r) => ({ name: quoteIdent(String(r.column_name)), type: String(r.column_type) }));
  return {
    definitions: columns.map((c) => `${c.name} ${storedType(c.type)}`).join(', '),
    select: `SELECT ${columns.map((c) => storedColumn(c.name, c.type)).join(', ')} FROM ${reader}`,
  };
}

async function loadCsv(file: File, table: string): Promise<void> {
  const { db, con } = await getDB();
  const registered = `upload_${Date.now()}.csv`;
  await db.registerFileHandle(registered, file, duckdb.DuckDBDataProtocol.BROWSER_FILEREADER, true);
  try {
    const rows = csvRowsToCheck(file.size, new Uint8Array(await file.slice(0, 1024 ** 2).arrayBuffer()));
    const { select } = await columnsToRead(con, `read_csv('${registered}', sample_size = ${rows})`);
    if (!(await con.query(`SELECT 1 FROM (${select}) LIMIT 1`)).numRows) throw new Error(NO_ROWS);
    await exec(`CREATE OR REPLACE TABLE ${table} AS ${select}`, `Load ${file.name}`);
  } catch (e) {
    if (e instanceof Error && e.message === NO_ROWS) throw e;
    // Checking every row says only that some row doesn't fit. Reading on from a short look at the start says which.
    const named = /when sniffing/.test(String(e)) && await con.query(findBrokenRowSql(registered)).then(() => null, (found) => found);
    throw new Error(csvProblem(String((named || e).message ?? e).replaceAll(registered, file.name)));
  } finally {
    await db.dropFile(registered).catch(() => {});
  }
}

/** Rows move into the engine in pieces of about this many bytes, so only one piece is held twice. */
const PIECE = 16 * 1024 ** 2;

/**
 * Collects Arrow messages after `schema` and inserts them into `raw` on `con`, a piece of about 16 MB at a time,
 * each a whole Arrow stream. Stops when the rows pass what a tab can hold, saying `tooMuch`.
 */
function arrowInto(con: duckdb.AsyncDuckDBConnection, schema: Uint8Array, { name, tooMuch, onProgress, table = RAW_TABLE }: { name: string; table?: string; tooMuch: string; onProgress?: (text: string) => void }) {
  let held: Uint8Array[] = [], size = 0, moved = 0, shown = 0;
  const flush = async () => {
    if (!held.length) return;
    const piece = arrowPiece(schema, held);
    [held, size] = [[], 0];
    await con.useUnsafe((main, conId) => main.insertArrowFromIPCStream(conId, piece, { name: table, create: false }));
  };
  return {
    get moved() { return moved; },
    flush,
    async add(message: Uint8Array) {
      held.push(message);
      size += message.length;
      moved += message.length;
      if (moved > MAX_TABLE) throw new Error(tooMuch);
      if (size > PIECE) await flush();
      if (onProgress && performance.now() - shown > 200) {
        shown = performance.now();
        onProgress(`Reading ${name}… ${(moved / 1024 ** 2).toFixed(0)} MB so far`);
      }
    },
  };
}

/**
 * Load Parquet files from web addresses into the `raw` table, or into `table` beside it: at most `limit` rows, in the order given. Only the parts
 * of each file those rows need are downloaded, so the website must allow partial downloads from other sites.
 * Returns the columns that were quarters written as text, now dates.
 */
export async function loadParquetLinks(name: string, urls: string[], limit: number, onProgress?: (text: string) => void, table: string = RAW_TABLE): Promise<string[]> {
  await loadThroughHelper({
    name, format: 'parquet', limit, onProgress, table,
    reader: async (helper) => {
      const files = await Promise.all(urls.map(async (url, i) => {
        const registered = `link_${i}.parquet`;
        await helper.registerFileURL(registered, url, duckdb.DuckDBDataProtocol.HTTP, false);
        return `'${registered}'`;
      }));
      return `read_parquet([${files.join(', ')}])`;
    },
  });
  return readQuarters(table);
}

/** Where the helper reads rows from. `reader` registers the files and returns the SQL that reads them. */
interface HelperSource {
  name: string;
  format: Exclude<DataFormat, 'csv'>;
  reader: (helper: duckdb.AsyncDuckDB) => Promise<string>;
  limit?: number;
  onProgress?: (text: string) => void;
  table?: string;
}

const fromFile = (file: File, format: Exclude<DataFormat, 'csv'>): HelperSource => ({
  name: file.name, format,
  reader: async (helper) => {
    const registered = `upload.${format}`;
    await helper.registerFileHandle(registered, file, duckdb.DuckDBDataProtocol.BROWSER_FILEREADER, true);
    return `read_${format}('${registered}')`;
  },
});

/**
 * Parquet and JSON need a DuckDB extension, so a helper reads the file and hands the rows to the main engine in
 * Arrow, which keeps every type. Both engines load this way, so a file gives the same table in each.
 */
async function loadThroughHelper({ name, format, reader, limit, onProgress, table = RAW_TABLE }: HelperSource): Promise<void> {
  const { db } = await getDB();
  const kind = format === 'json' ? 'JSON' : 'Parquet';
  const done = logStart({ kind: 'sql', source: `Load ${name}`, title: `Read the ${kind} ${limit ? `rows, at most ${limit.toLocaleString('en-US')},` : 'file'} into ${table}`, request: { file: name, ...(limit ? { limit } : {}) } });
  let helper: Awaited<ReturnType<typeof startHelper>> | undefined;
  // A connection of its own, so charts keep seeing the old table until the new one is complete.
  const con = await db.connect();
  let moved = 0;
  try {
    helper = await startHelper(format);
    const from = await reader(helper.db);
    const { definitions, select } = await columnsToRead(helper.con, from)
      .catch((e) => { throw new Error(`This ${kind} ${limit ? 'data' : 'file'} can't be read. DuckDB says: ${errorText(e).replace(/'?(upload|link_\d+)\.\w+'?/g, name)}`); });
    await con.query('BEGIN');
    await con.query(`CREATE OR REPLACE TABLE ${table} (${definitions})`);
    await helper.con.useUnsafe(async (rows, id) => {
      let schema = await rows.startPendingQuery(id, limit ? `${select} LIMIT ${Math.floor(limit)}` : select, true);
      while (schema == null) schema = await rows.pollPendingQuery(id);
      const into = arrowInto(con, schema, {
        name, onProgress, table,
        tooMuch: `This ${limit ? 'data holds' : 'file holds'} more than ${MAX_TABLE / 1024 ** 3} GB once unpacked, which is more than a browser tab can work with. ${limit ? 'Load fewer rows.' : 'Load a file with fewer rows or columns.'}`,
      });
      for (;;) {
        const got = await rows.fetchQueryResults(id);
        if (got == null) continue; // Not ready yet.
        if (!got.length) break;
        await into.add(got);
      }
      await into.flush();
      moved = into.moved;
    });
    if (!(await con.query(`SELECT 1 FROM ${table} LIMIT 1`)).numRows) throw new Error(NO_ROWS);
    await con.query('COMMIT');
    done({ response: { columns: definitions, unpackedBytes: moved } });
  } catch (e) {
    await con.query('ROLLBACK').catch(() => {});
    done({ status: 'error', error: errorText(e) });
    throw e;
  } finally {
    helper?.stop();
    await con.close().catch(() => {});
  }
}

/**
 * Load an Arrow stream, such as a query's rows from ClickHouse, into the `raw` table as it arrives. The columns come
 * from the stream's schema, stored the way a file's are. If it fails, the table stays as it was.
 * Returns the columns that were quarters written as text, now dates.
 */
export async function loadArrowStream(name: string, stream: ReadableStream<Uint8Array>, onProgress?: (text: string) => void, table = RAW_TABLE): Promise<string[]> {
  const { db } = await getDB();
  const done = logStart({ kind: 'sql', source: `Load ${name}`, title: `Read the rows into ${table} as they arrive`, request: { from: name } });
  const con = await db.connect();
  const reader = stream.getReader();
  const split = new ArrowMessages();
  let into: ReturnType<typeof arrowInto> | undefined;
  let columns = '', begun = false;
  try {
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      for (const m of split.push(part.value)) {
        if (m.kind === 'schema') {
          columns = await columnsOfArrow(con, m.bytes);
          await con.query('BEGIN');
          begun = true;
          await con.query(`CREATE OR REPLACE TABLE ${table} (${columns})`);
          into = arrowInto(con, m.bytes, { name, table, onProgress, tooMuch: `These rows hold more than ${MAX_TABLE / 1024 ** 3} GB once unpacked, which is more than a browser tab can work with. Copy fewer rows.` });
        } else if (m.kind === 'dictionary') {
          throw new Error('The rows came with dictionaries, which DataPier doesn\'t read.');
        } else if (m.kind === 'batch') {
          if (!into) throw new Error('The rows came before the names of their columns.');
          await into.add(m.bytes);
        }
      }
    }
    split.finish();
    if (!into) throw new Error('No rows arrived.');
    await into.flush();
    await con.query('COMMIT');
    done({ response: { columns, unpackedBytes: into.moved } });
  } catch (e) {
    await reader.cancel().catch(() => {});
    if (begun) await con.query('ROLLBACK').catch(() => {});
    done({ status: 'error', error: errorText(e) });
    throw e;
  } finally {
    await con.close().catch(() => {});
  }
  return table === RAW_TABLE ? readQuarters() : [];
}

/** The columns an Arrow schema describes, as the types DataPier stores, read by loading the schema alone. */
async function columnsOfArrow(con: duckdb.AsyncDuckDBConnection, schema: Uint8Array): Promise<string> {
  const probe = `arrow_columns_${Date.now()}`;
  await con.useUnsafe((main, conId) => main.insertArrowFromIPCStream(conId, arrowPiece(schema, []), { name: probe, create: true }));
  try {
    return (await con.query(`DESCRIBE ${probe}`)).toArray().map((r) => `${quoteIdent(String(r.column_name))} ${storedType(String(r.column_type))}`).join(', ');
  } finally {
    await con.query(`DROP TABLE IF EXISTS ${probe}`).catch(() => {});
  }
}

/** The most a shared file may unpack to, so a small link can't fill the memory of whoever opens it. */
const MAX_UNPACKED = 1024 ** 3;

/** What a query of DataPier's own gives, as CSV without names. A missing value is `missing`. */
export async function exportCsv(sql: string, source: string, missing = '\\N'): Promise<Uint8Array<ArrayBuffer>> {
  const { db } = await getDB();
  const name = `rows_${Date.now()}.csv`;
  try {
    await exec(`COPY (${sql}) TO '${name}' (FORMAT csv, HEADER false, NULLSTR '${missing}')`, source);
    return await db.copyFileToBuffer(name) as Uint8Array<ArrayBuffer>;
  } finally {
    await db.dropFile(name).catch(() => {});
  }
}

const gzipped = (csv: Uint8Array) => new Response(new Blob([csv as BlobPart]).stream().pipeThrough(new CompressionStream('gzip'))).blob();

/**
 * Only these columns as gzipped CSV, for a Data Product: no other is written, so none can be uploaded. `copy`: rows on
 * their way from ClickHouse, for a Live dataset. They go through a table of their own, and what is open stays open.
 */
export async function writeSnapshot(only: readonly string[], copy?: { name: string; stream: ReadableStream<Uint8Array>; onProgress?: (text: string) => void }): Promise<{ data: Blob; columns: SharedColumn[]; rows: number }> {
  const { db, con } = await getDB(), table = copy ? 'snapshot_rows' : RAW_TABLE, file = `snapshot_${Date.now()}.csv`;
  if (copy) await loadArrowStream(copy.name, copy.stream, copy.onProgress, table);
  const done = logStart({ kind: 'sql', source: 'Promote', title: `Copy ${only.length} columns in this browser`, request: { columns: only } });
  try {
    const all = (await con.query(`DESCRIBE ${table}`)).toArray().map((c) => ({ name: String(c.column_name), type: String(c.column_type) }));
    const columns = sharedColumns(all.filter((c) => only.includes(c.name)));
    if (columns.length !== only.length) throw new Error('The data has changed since you chose its columns. Start again.');
    await con.query(writeCsvSql(table, columns, file));
    const [{ n }] = (await con.query(`SELECT count(*)::INTEGER AS n FROM ${table}`)).toArray();
    const data = await gzipped(await db.copyFileToBuffer(file));
    done({ response: { rows: Number(n), bytes: data.size } });
    return { data, columns, rows: Number(n) };
  } catch (e) {
    done({ status: 'error', error: errorText(e) });
    throw e;
  } finally {
    await db.dropFile(file).catch(() => {});
    if (copy) await con.query(`DROP TABLE IF EXISTS ${table}`).catch(() => {});
  }
}

/** The loaded data, or one source of it, as gzipped CSV, and its columns. Only sharing and saving in this browser call this. */
export async function exportData(purpose = 'Copy the data for sharing', table: string = RAW_TABLE): Promise<{ data: Blob; columns: SharedColumn[] }> {
  const { db } = await getDB();
  const columns = sharedColumns((await query(`DESCRIBE ${table}`, 'Read the columns to copy')).map((c) => ({ name: String(c.column_name), type: String(c.column_type) })));
  const name = `share_${Date.now()}.csv`;
  try {
    await exec(writeCsvSql(table, columns, name), purpose);
    return { data: await gzipped(await db.copyFileToBuffer(name)), columns };
  } finally {
    await db.dropFile(name).catch(() => {});
  }
}

/** Load what `exportData` made into the `raw` table. */
export async function loadShared(data: Blob, columns: SharedColumn[], table = RAW_TABLE): Promise<void> {
  const { db } = await getDB();
  const chunks: BlobPart[] = [];
  let size = 0;
  const reader = data.stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    size += part.value.byteLength;
    if (size > MAX_UNPACKED) {
      await reader.cancel();
      throw new Error('The data in this link is too large to open in a browser.');
    }
    chunks.push(part.value as BlobPart);
  }
  const name = `shared_${Date.now()}.csv`;
  await db.registerFileBuffer(name, new Uint8Array(await new Blob(chunks).arrayBuffer()));
  try {
    await exec(readCsvSql(table, columns, name), 'Load the shared data');
  } finally {
    await db.dropFile(name).catch(() => {});
  }
}

/** Profiling is a Tool: plain SQL, no model. `quarters`: the columns `loadFile` read as quarters. `table`: one loaded beside the open data. */
export async function profile(fileName: string, quarters: string[] = [], table: string = RAW_TABLE): Promise<DatasetProfile> {
  if (live) return liveProfile(fileName, live.body);
  const summary = await query(`SUMMARIZE ${table}`, 'Profile');
  const [{ n }] = await query(`SELECT count(*) AS n FROM ${table}`, 'Profile');
  // SUMMARIZE only estimates them: 175 for 180 IDs that are all different.
  const [exact] = summary.length && countsExactly(Number(n)) ? await query(distinctSql(summary.map((s) => String(s.column_name)), table), 'Profile') : [];
  const columns: ColumnProfile[] = [];
  for (const [i, s] of summary.entries()) {
    const name = String(s.column_name);
    const type = String(s.column_type);
    const col: ColumnProfile = {
      name, type,
      nullPct: Number(String(s.null_percentage).replace('%', '')) || 0,
      ...(exact ? { distinct: Number(exact[`distinct_${i}`]) } : { distinct: Number(s.approx_unique) || 0, approx: true as const }),
      min: s.min == null ? undefined : String(s.min),
      max: s.max == null ? undefined : String(s.max),
      avg: s.avg == null || Number.isNaN(Number(s.avg)) ? undefined : Number(s.avg),
    };
    if (/VARCHAR/.test(type) && col.distinct <= 60) {
      const qn = `"${name.replaceAll('"', '""')}"`;
      col.top = (await query(`SELECT CAST(${qn} AS VARCHAR) AS v, count(*) AS n FROM ${table} GROUP BY 1 ORDER BY 2 DESC LIMIT 8`, 'Profile')).map((r) => ({ value: String(r.v), n: Number(r.n) }));
    }
    if (/^(DATE|TIMESTAMP)/.test(type) && (quarters.includes(name) || (await query(isQuarterlySql(table, name), 'Profile'))[0]?.ok)) col.grain = 'quarter';
    else if (holdsYears(col)) col.grain = 'year';
    columns.push(col);
  }
  const rows = Number(n);
  const fingerprint = `${fileName}|${rows}|${columns.map((c) => `${c.name}:${c.type}:${c.max}`).join(',')}`;
  return { table: table, fileName, rows, columns, fingerprint };
}

/** The cleaning query, on this engine (engine/cleaning.ts). */
export const { clean, cleanedRows } = cleaning({ query, exec: async (sql, source) => { await exec(sql, source); }, guardedQuery, isLive: () => !!live });
/** Several sources and the table made of them, on this engine (engine/pipeline.ts). */
export const { buildPipeline, landPipeline, dropPipeline, withSilver, holdSource, landSource, dropSources } = pipelines({ query, exec, guardedQuery });
/** How much of each column is missing in a snapshot, in percent. It is read beside the open file, and gone after. */
export async function missingIn(data: Blob, columns: SharedColumn[]): Promise<Record<string, number>> {
  const beside = 'compared_rows';
  await loadShared(data, columns, beside);
  try {
    const [r] = await query(`SELECT ${columns.map((c, i) => `100.0 * count(*) FILTER (WHERE ${quoteIdent(c.name)} IS NULL) / greatest(count(*), 1) AS c${i}`).join(', ')} FROM ${beside}`, 'Missing values in the last version');
    return Object.fromEntries(columns.map((c, i) => [c.name, Number(r?.[`c${i}`] ?? 0)]));
  } finally { await exec(`DROP TABLE IF EXISTS ${beside}`, 'Close the last version').catch(() => {}); }
}

/** Rebuild the view compiled from the Brief, and drop cached chart queries. */
export async function applyView(viewName: string, select: string): Promise<void> {
  if (live) {
    live.views[viewName] = select;
    coordinator().clear({ cache: true, clients: false });
    return;
  }
  await exec(`CREATE OR REPLACE VIEW ${quoteIdent(viewName)} AS ${select}`, 'Rebuild view from the Brief');
  coordinator().clear({ cache: true, clients: false });
}

/**
 * Create the view one set of Filters needs. Its name says what it holds, so nothing cached is out of date, and
 * queries other charts are waiting for go on: clearing would cancel them and leave those charts as they were.
 */
export async function addFilteredView(viewName: string, select: string): Promise<void> {
  if (live) { live.views[viewName] = select; return; }
  await exec(`CREATE OR REPLACE VIEW ${quoteIdent(viewName)} AS ${select}`, 'View for a filter');
}
