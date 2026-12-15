// Each dialect fragment gives the same answer on DuckDB and on ClickHouse. DuckDB always runs; ClickHouse runs when
// CLICKHOUSE_URL (and CLICKHOUSE_USER, CLICKHOUSE_PASSWORD) is set, e.g. the Docker server in docs/c1-clickhouse-findings.md.
import { createRequire } from 'node:module';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as d from './dialect';
import { readable } from './number';

const require = createRequire(import.meta.url);
let duck;
beforeAll(async () => {
  const duckdb = require('@duckdb/duckdb-wasm/dist/duckdb-node-blocking.cjs');
  const bundle = { mainModule: require.resolve('@duckdb/duckdb-wasm/dist/duckdb-base.wasm'), mainWorker: '' };
  const db = await duckdb.createDuckDB({ base: bundle, mvp: bundle }, new duckdb.VoidLogger(), duckdb.NODE_RUNTIME);
  await db.instantiate(() => {});
  db.open({});
  const con = db.connect();
  duck = async (sql) => {
    const row = con.query(`SELECT ${sql} AS v`).toArray()[0].toJSON().v;
    return typeof row === 'bigint' ? Number(row) : row instanceof Date ? row.toISOString().slice(0, 10) : row;
  };
});

const server = process.env.CLICKHOUSE_URL;
const house = async (sql) => {
  const auth = Buffer.from(`${process.env.CLICKHOUSE_USER ?? 'default'}:${process.env.CLICKHOUSE_PASSWORD ?? ''}`).toString('base64');
  const res = await fetch(`${server}/?readonly=1`, { method: 'POST', headers: { Authorization: `Basic ${auth}` }, body: `SELECT ${sql} AS v FORMAT JSON` });
  if (!res.ok) throw new Error(await res.text());
  const { data, meta } = await res.json();
  // 64-bit integers arrive as text in ClickHouse's JSON.
  return /Int64/.test(meta[0].type) ? Number(data[0].v) : data[0].v;
};

const databases = [['duckdb', () => duck], ...(server ? [['clickhouse', () => house]] : [])];
afterEach(() => d.setDialect('duckdb'));

describe.each(databases)('The dialect on %s', (name, get) => {
  const run = (sql) => get()(sql);
  const on = (f) => { d.setDialect(name); try { return f(); } finally { d.setDialect('duckdb'); } };

  it('contains', async () => {
    expect(await run(on(() => d.containsSql("'a-b'", "'-'")))).toBeTruthy();
    expect(await run(on(() => d.containsSql("'ab'", "'-'")))).toBeFalsy();
  });

  it('value at max and min', async () => {
    const t = '(SELECT * FROM (VALUES (\'x\', 1), (\'y\', 3), (\'z\', 2)) AS t(a, b))';
    expect(await run(`(SELECT ${on(() => d.argMaxSql('a', 'b'))} FROM ${t})`)).toBe('y');
    expect(await run(`(SELECT ${on(() => d.argMinSql('a', 'b'))} FROM ${t})`)).toBe('x');
  });

  it('exact quantiles', async () => {
    const t = '(SELECT * FROM (VALUES (1), (2), (3), (10)) AS t(x))';
    expect(Number(await run(`(SELECT ${on(() => d.quantileContSql('x', 0.5))} FROM ${t})`))).toBe(2.5);
    expect(Number(await run(`(SELECT ${on(() => d.quantileDiscSql('x', 0.05))} FROM ${t})`))).toBe(1);
  });

  it('text length in characters', async () => {
    expect(Number(await run(on(() => d.textLengthSql("'é1'"))))).toBe(2);
  });

  it('dates as text, a made date, an empty date', async () => {
    expect(await run(on(() => d.dateTextSql("CAST('2023-05-17' AS DATE)", '%Y-%m')))).toBe('2023-05');
    expect(await run(on(() => d.dateTextSql("CAST('2023-05-17' AS DATE)", '%Y')))).toBe('2023');
    expect(await run(`CAST(${on(() => d.makeDateSql('2024', '4', '1'))} AS VARCHAR)`)).toBe('2024-04-01');
    expect(await run(on(() => d.nullDateSql()))).toBeNull();
  });

  it.each([[1234567.4, '1,234,567'], [-1234.6, '-1,235'], [999, '999'], [12.5, '12.5'], [3, '3'], [0.25, '0.25'], [-7.1, '-7.1']])(
    'a chart prints %d as %s', async (v, text) => {
      expect(await run(on(() => d.chartNumberSql(`CAST(${v} AS DOUBLE)`)))).toBe(text);
    });

  it.each([1.5835206174595206e24, -2.0189887e27, 1e15, 9.06e18, 3.25e12, 1.5e9])('a chart writes %d the way the app does', async (v) => {
    const text = await run(on(() => d.readableSql(`CAST(${v} AS DOUBLE)`, "'small'")));
    // The app trims a trailing zero on B and T ("1.5B"); the chart keeps two decimals ("1.50B"), as it always has.
    expect(text.replace(/(\.\d)0([BT])$/, '$1$2')).toBe(readable(v));
  });
});
