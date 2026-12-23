// The snapshot a model learns from, written by DuckDB itself.
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { snapshotSql } from './training';

const require = createRequire(import.meta.url);
let db, con;
// DuckDB writes a real file here, unlike in a browser.
const folder = mkdtempSync(join(tmpdir(), 'datapier-'));
afterAll(() => rmSync(folder, { recursive: true }));
beforeAll(async () => {
  const duckdb = require('@duckdb/duckdb-wasm/dist/duckdb-node-blocking.cjs');
  const bundle = { mainModule: require.resolve('@duckdb/duckdb-wasm/dist/duckdb-base.wasm'), mainWorker: '' };
  db = await duckdb.createDuckDB({ base: bundle, mvp: bundle }, new duckdb.VoidLogger(), duckdb.NODE_RUNTIME);
  await db.instantiate(() => {});
  db.open({});
  con = db.connect();
  con.query(`CREATE TABLE raw AS SELECT * FROM (VALUES
    ('a', 'plain', 1.5, DATE '2024-01-02'), ('a', 'comma, "quote"', NULL, DATE '2024-01-03'), ('b', '\\N', 2, NULL), ('c', NULL, 3, DATE '2024-02-01'), ('d', '', 4, DATE '2024-03-01'), ('e', 'two\nlines', 5, DATE '2024-04-01')
  ) t(id, "a name", size, day)`);
});
// As a pack compiles it: every column, one worked out, and one row left out.
const VIEW = 'SELECT *, size > 1 AS big FROM raw WHERE id <> \'c\'';

describe('A snapshot for the model runner', () => {
  it('has only the chosen columns, each row\'s place in the file, and no row twice', () => {
    const rows = con.query(snapshotSql(VIEW, [{ name: 'a name', type: 'text' }, { name: 'won', type: 'yes_no', sql: 'big' }])).toArray().map((r) => r.toJSON());
    expect(Object.keys(rows[0])).toEqual(['_row', 'a name', 'won']);
    expect(rows.map((r) => Number(r._row))).toEqual([0, 1, 2, 4, 5]);
  });
  it('tells a missing value from empty text and from text that looks like one', () => {
    const file = join(folder, 'out.csv');
    con.query(`COPY (${snapshotSql(VIEW, [{ name: 'a name', type: 'text' }, { name: 'size', type: 'number' }, { name: 'big', type: 'yes_no' }, { name: 'day', type: 'date' }])}) TO '${file}' (FORMAT csv, HEADER false, NULLSTR '\\N')`);
    expect(new TextDecoder().decode(db.copyFileToBuffer(file)).split('\n')).toEqual([
      '0,plain,1.5,true,2024-01-02', '1,"comma, ""quote""",\\N,\\N,2024-01-03', '2,"\\N",2.0,true,\\N', '4,,4.0,true,2024-03-01', '5,"two', 'lines",5.0,true,2024-04-01', '',
    ]);
  });
  it('refuses a column that would hide the row\'s place', () => {
    expect(() => snapshotSql(VIEW, [{ name: '_row', type: 'number' }])).toThrow('_row');
  });
});
