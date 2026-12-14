// Quarters written as text, read by the real DuckDB.
import { createRequire } from 'node:module';
import { beforeAll, expect, it } from 'vitest';
import { allQuartersSql, firstValuesSql, isQuarterlySql, looksLikeQuarter, toDatesSql } from './quarter';

const require = createRequire(import.meta.url);
let con;
beforeAll(async () => {
  const duckdb = require('@duckdb/duckdb-wasm/dist/duckdb-node-blocking.cjs');
  const bundle = { mainModule: require.resolve('@duckdb/duckdb-wasm/dist/duckdb-base.wasm'), mainWorker: '' };
  const db = await duckdb.createDuckDB({ base: bundle, mvp: bundle }, new duckdb.VoidLogger(), duckdb.NODE_RUNTIME);
  await db.instantiate(() => {});
  con = db.connect();
});
const rows = (sql) => con.query(sql).toArray().map((r) => r.toJSON());
const load = (values) => rows(`CREATE OR REPLACE TABLE t AS SELECT * FROM (VALUES ${values.map((v) => `(${v == null ? 'NULL' : `'${v}'`})`).join()}) x("the ""q""")`);
const C = 'the "q"';
const ok = (sql) => rows(sql)[0].ok;

it('reads the usual ways to write a quarter, and leaves empty ones empty', () => {
  load(['2026-Q1', '2027Q2', '2026-q3', 'Q4 2025', '1Q 2024', '2026 / Q2', ' 2026_Q1 ', '', null]);
  expect(looksLikeQuarter(rows(firstValuesSql('t', [C]))[0].c0)).toBe(true);
  expect(ok(allQuartersSql('t', C))).toBe(true);
  rows(toDatesSql('t', C));
  expect(rows('SELECT CAST("the ""q""" AS VARCHAR) AS d FROM t').map((r) => r.d)).toEqual(['2026-01-01', '2027-04-01', '2026-07-01', '2025-10-01', '2024-01-01', '2026-04-01', '2026-01-01', null, null]);
  expect(ok(isQuarterlySql('t', C))).toBe(true);
});
it('keeps a column as text when one value is something else', () => {
  for (const other of ['2026-Q5', 'Total', '2026', 'Q1', 'FY2026 Q1']) {
    load(['2026-Q1', other]);
    expect(ok(allQuartersSql('t', C)), other).toBe(false);
  }
  load(['', null]);
  expect(ok(allQuartersSql('t', C))).toBe(false);
});
it('tells quarterly dates from daily, monthly and yearly ones', () => {
  const quarterly = (...d) => { rows(`CREATE OR REPLACE TABLE t AS SELECT CAST(d AS DATE) AS d FROM (VALUES ${d.map((x) => `('${x}')`).join()}) x(d)`); return ok(isQuarterlySql('t', 'd')); };
  expect(quarterly('2024-01-01', '2024-04-01', '2024-10-01')).toBe(true);
  expect(quarterly('2024-01-01', '2024-02-01', '2024-04-01')).toBe(false);
  expect(quarterly('2023-01-01', '2024-01-01', '2025-01-01')).toBe(false);
  expect(quarterly('2024-01-01', '2024-04-02', '2024-07-01')).toBe(false);
});
