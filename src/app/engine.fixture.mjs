// The data engine for tests that run the whole app without a browser: the same functions as engine/duckdb.ts, over
// DuckDB in Node. Use it with vi.mock('../engine/duckdb', ...). What charts draw is left to the verify skill.
import { createRequire } from 'node:module';
import { gunzipSync, gzipSync } from 'node:zlib';
import { rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { quoteIdent } from '../core/pack';
import { cleaning } from '../engine/cleaning';
import { pipelines } from '../engine/pipeline';
import { readCsvSql, sharedColumns, writeCsvSql } from '../core/share';

const require = createRequire(import.meta.url);

/** `engine`: what takes the place of the module. `run`: asks the database directly. */
export async function nodeEngine() {
  const duckdb = require('@duckdb/duckdb-wasm/dist/duckdb-node-blocking.cjs');
  const bundle = { mainModule: require.resolve('@duckdb/duckdb-wasm/dist/duckdb-base.wasm'), mainWorker: '' };
  const db = await duckdb.createDuckDB({ base: bundle, mvp: bundle }, new duckdb.VoidLogger(), duckdb.NODE_RUNTIME);
  await db.instantiate(() => {});
  db.open({ query: { castBigIntToDouble: true } });
  const con = db.connect();
  const run = (sql) => con.query(sql).toArray().map((r) => r.toJSON());
  const columns = (table = 'raw') => run(`DESCRIBE ${table}`).map((c) => ({ name: c.column_name, type: c.column_type }));
  let files = 0;
  const engine = {
    isLive: () => false, useLoaded: () => {},
    query: async (sql) => run(sql),
    guardedQuery: async (sql, _tables, _source, limit = 1000, wrap = (body) => body) => {
      try {
        const rows = run(`SELECT * FROM (\n${wrap(sql)}\n) AS answer LIMIT ${limit}`);
        return { ok: true, rows, columns: run(`DESCRIBE SELECT * FROM (\n${wrap(sql)}\n)`).map((c) => c.column_name), ms: 0 };
      } catch (e) { return { ok: false, reason: String(e.message ?? e).split('\n')[0], blocked: false }; }
    },
    applyView: async (name, select) => { run(`CREATE OR REPLACE VIEW ${quoteIdent(name)} AS ${select}`); },
    addFilteredView: async (name, select) => { run(`CREATE OR REPLACE VIEW ${quoteIdent(name)} AS ${select}`); },
    loadFile: async (file, table = 'raw') => {
      const name = `upload_${files++}.csv`;
      db.registerFileText(name, await file.text());
      run(`CREATE OR REPLACE TABLE ${table} AS SELECT * FROM read_csv('${name}')`);
      return [];
    },
    profile: async (fileName, _quarters = [], table = 'raw') => {
      const [{ n }] = run(`SELECT count(*) AS n FROM ${table}`), rows = Number(n);
      const list = columns(table).map(({ name, type }) => {
        const q = quoteIdent(name), [r] = run(`SELECT count(DISTINCT ${q}) AS n, count(*) FILTER (WHERE ${q} IS NULL) AS gone, CAST(min(${q}) AS VARCHAR) AS lo, CAST(max(${q}) AS VARCHAR) AS hi FROM ${table}`);
        const top = type === 'VARCHAR' && Number(r.n) <= 60 ? { top: run(`SELECT ${q} AS value, count(*) AS n FROM ${table} GROUP BY 1 ORDER BY 2 DESC LIMIT 8`).map((t) => ({ value: String(t.value), n: Number(t.n) })) } : {};
        return { name, type, nullPct: (100 * Number(r.gone)) / rows, distinct: Number(r.n), min: r.lo, max: r.hi, ...top };
      });
      return { table, fileName, rows, columns: list, fingerprint: `${fileName}|${rows}|${list.map((c) => `${c.name}:${c.type}:${c.max}`).join()}` };
    },
    writeSnapshot: async (only) => {
      const kept = sharedColumns(columns().filter((c) => only.includes(c.name))), file = join(tmpdir(), `datapier_snapshot_${process.pid}_${files++}.csv`);
      try {
        run(writeCsvSql('raw', kept, file));
        return { data: new Blob([gzipSync(readFileSync(file))]), columns: kept, rows: Number(run('SELECT count(*) AS n FROM raw')[0].n) };
      } finally { rmSync(file, { force: true }); }
    },
    exportData: async (_purpose, table = 'raw') => {
      const kept = sharedColumns(columns(table)), file = join(tmpdir(), `datapier_export_${process.pid}_${files++}.csv`);
      try { run(writeCsvSql(table, kept, file)); return { data: new Blob([gzipSync(readFileSync(file))]), columns: kept }; } finally { rmSync(file, { force: true }); }
    },
    loadShared: async (data, kept, table = 'raw') => {
      const name = `shared_${files++}.csv`;
      db.registerFileText(name, gunzipSync(Buffer.from(await data.arrayBuffer())).toString());
      run(readCsvSql(table, kept, name));
    },
    missingIn: async (data, kept) => {
      await engine.loadShared(data, kept, 'compared_rows');
      const [r] = run(`SELECT ${kept.map((c, i) => `100.0 * count(*) FILTER (WHERE ${quoteIdent(c.name)} IS NULL) / count(*) AS c${i}`).join(', ')} FROM compared_rows`);
      run('DROP TABLE compared_rows');
      return Object.fromEntries(kept.map((c, i) => [c.name, Number(r[`c${i}`])]));
    },
  };
  Object.assign(engine, cleaning({ query: engine.query, exec: engine.query, guardedQuery: engine.guardedQuery, isLive: engine.isLive }));
  Object.assign(engine, pipelines({ query: engine.query, exec: async (sql) => { run(sql); }, guardedQuery: engine.guardedQuery }));
  return { engine, run };
}

/** 244 made-up subscriptions, as a CSV someone uploads: a yes/no column, an email address, and a number per month. */
export const SUBSCRIPTIONS = ['customer_email,signup_date,plan_tier,region,mrr,seats,is_churned',
  ...Array.from({ length: 244 }, (_, i) => {
    const plan = ['Starter', 'Pro', 'Enterprise'][i % 3];
    return [`p${i}@example.com`, `2025-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 27) + 1).padStart(2, '0')}`, plan, ['North', 'South', 'East', 'West'][(i * 7) % 4], { Starter: 29, Pro: 120, Enterprise: 900 }[plan] + (i % 10), 1 + (i % 40), i % (plan === 'Starter' ? 2 : 5) === 0].join();
  })].join('\n');
