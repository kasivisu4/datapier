// The data in a share link, written and read back by DuckDB itself.
import { rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { readCsvSql, sharedColumns, writeCsvSql } from './share';

const require = createRequire(import.meta.url);
let run;
beforeAll(async () => {
  const duckdb = require('@duckdb/duckdb-wasm/dist/duckdb-node-blocking.cjs');
  const bundle = { mainModule: require.resolve('@duckdb/duckdb-wasm/dist/duckdb-base.wasm'), mainWorker: '' };
  const db = await duckdb.createDuckDB({ base: bundle, mvp: bundle }, new duckdb.VoidLogger(), duckdb.NODE_RUNTIME);
  await db.instantiate(() => {});
  db.open({});
  const con = db.connect();
  run = (sql) => con.query(sql).toArray().map((r) => r.toJSON());
  run.copy = (name) => db.copyFileToBuffer(name);
  run.put = (name, bytes) => db.registerFileBuffer(name, bytes);
});

let n = 0;
// DuckDB in Node writes its copies to the real disk.
afterAll(() => { for (let i = 1; i <= n; i++) rmSync(`out${i}.csv`, { force: true }); });
const roundTrip = (select) => {
  const [out, back] = [`out${++n}.csv`, `in${n}.csv`];
  run(`CREATE OR REPLACE TABLE raw AS ${select}`);
  const before = run('DESCRIBE raw').map((c) => ({ name: c.column_name, type: c.column_type }));
  run(writeCsvSql('raw', before, out));
  run.put(back, run.copy(out).slice());
  run(readCsvSql('back', sharedColumns(before), back));
  return { before, after: run('DESCRIBE back').map((c) => ({ name: c.column_name, type: c.column_type })) };
};
const same = () => Number(run('SELECT (SELECT count(*) FROM (SELECT * FROM raw EXCEPT ALL SELECT * FROM back)) + (SELECT count(*) FROM (SELECT * FROM back EXCEPT ALL SELECT * FROM raw)) AS n')[0].n) === 0;

it('keeps every type, and tells empty text from missing', () => {
  const { before, after } = roundTrip(`SELECT * FROM (VALUES
    (1::BIGINT, 0.1::DOUBLE, 12.50::DECIMAL(9,2), true, DATE '2024-02-29', TIMESTAMP '2024-01-01 10:11:12.345678', 'plain', 'it''s'),
    (NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
    (9007199254740993, 1e-300, -0.01, false, DATE '1890-01-01', TIMESTAMP '1999-12-31 23:59:59', '', '\\N'),
    (3, 'nan'::DOUBLE, 0, true, DATE '2024-01-01', TIMESTAMP '2024-01-01', 'a,"b"' || chr(10) || 'next line', ' 007 '),
    (4, 2, 0, true, DATE '2024-01-01', TIMESTAMP '2024-01-01', 'NULL', 'é 日本 😀')
  ) t("id", "x", "money", "ok", "day", "at", "it's, a ""name""", "text")`);
  expect(after).toEqual(before);
  expect(same()).toBe(true);
});

it('keeps rows of a single column, empty or missing', () => {
  roundTrip(`SELECT * FROM (VALUES (''), (NULL), ('a'), (NULL)) t(word)`);
  expect(same()).toBe(true);
  expect(Number(run('SELECT count(*) AS n FROM back')[0].n)).toBe(4);
});

it('shares a list as text', () => {
  expect(roundTrip('SELECT [1, 2] AS l, 5 AS n').after).toEqual([{ name: 'l', type: 'VARCHAR' }, { name: 'n', type: 'INTEGER' }]);
});
