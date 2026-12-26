// DuckDB in Node with the sample loans or a few orders in it, set up as the app does: the raw table, a drafted Brief
// and the pack's view over both. For tests that compare numbers.
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { emptyBrief, reduceBrief } from '../core/brief';
import { semanticTypes } from '../core/semantic';

const require = createRequire(import.meta.url);
const LOANS = 'public/sample/loans.csv';

// Prices as a CSV file gives them, not as the exact decimals SQL would make of them.
const ORDERS = `SELECT order_date, CAST(price AS DOUBLE) AS price, region, channel FROM (VALUES
  (DATE '2023-11-03', 120.5, 'North', 'web'), (DATE '2023-12-15', 80.0, 'South', 'web'), (DATE '2024-01-05', 10.0, 'North', 'web'),
  (DATE '2024-01-20', 4.0, 'South', 'shop'), (DATE '2024-02-10', 6.0, 'East', 'web'), (DATE '2024-02-11', 100.0, 'North', 'shop'),
  (DATE '2024-03-02', 8.0, 'South', 'shop'), (DATE '2024-03-03', 99.0, NULL, 'shop'), (DATE '2024-05-09', 99.0, 'West', 'web'),
  (DATE '2024-05-10', NULL, 'O''Hara "x"', 'web')) t(order_date, price, region, channel)`;

/** `file`: 'loans' or 'orders'. Gives what the compiler needs (`ctx`), and `run` to ask the database. */
export async function openData(pack, file) {
  const duckdb = require('@duckdb/duckdb-wasm/dist/duckdb-node-blocking.cjs');
  const bundle = { mainModule: require.resolve('@duckdb/duckdb-wasm/dist/duckdb-base.wasm'), mainWorker: '' };
  const db = await duckdb.createDuckDB({ base: bundle, mvp: bundle }, new duckdb.VoidLogger(), duckdb.NODE_RUNTIME);
  await db.instantiate(() => {});
  db.open({ query: { castBigIntToDouble: true } });
  const con = db.connect();
  const run = (sql) => con.query(sql).toArray().map((r) => r.toJSON());
  if (file === 'loans') {
    if (!existsSync(LOANS)) throw new Error(`${LOANS} is missing: run "pnpm sample".`);
    db.registerFileText('loans.csv', readFileSync(LOANS, 'utf8'));
  }
  run(`CREATE TABLE raw AS ${file === 'loans' ? `SELECT * FROM read_csv('loans.csv')` : ORDERS}`);
  const columns = run('DESCRIBE raw').map((c) => {
    const [r] = run(`SELECT count(DISTINCT "${c.column_name}") AS n, CAST(min("${c.column_name}") AS VARCHAR) AS lo, CAST(max("${c.column_name}") AS VARCHAR) AS hi FROM raw`);
    return { name: c.column_name, type: c.column_type, nullPct: 0, distinct: Number(r.n), ...(/DATE/.test(c.column_type) ? { min: r.lo, max: r.hi } : {}) };
  });
  const profile = { table: 'raw', fileName: `${file}.csv`, rows: Number(run('SELECT count(*) AS n FROM raw')[0].n), fingerprint: file, columns };
  const roles = pack.draftFields(profile);
  // Some packs draft their definitions with the roles, some once the roles are known.
  const have = new Set(roles.map((f) => f.id));
  const more = pack.definitionFields(Object.fromEntries(roles.map((f) => [f.id, f.value])), profile).filter((f) => !have.has(f.id));
  const brief = reduceBrief(emptyBrief(), { type: 'draft', fields: [...roles, ...more] });
  const select = pack.compileSelect(brief);
  run(`CREATE VIEW "${pack.viewName}" AS ${select}`);
  return { run, brief, profile, select, ctx: { brief, measures: pack.measures(brief), fields: semanticTypes(profile, pack.derivedColumns, brief), view: pack.viewName } };
}
