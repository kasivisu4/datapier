// Numbers for people: the app's own writing, and the same thing written by DuckDB inside a chart.
import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';
import { readable, tick } from './number';
import { readableSql } from './dialect';
import { factsQuery, parseFacts } from './tileFacts';

const require = createRequire(import.meta.url);
let query;
beforeAll(async () => {
  const duckdb = require('@duckdb/duckdb-wasm/dist/duckdb-node-blocking.cjs');
  const bundle = { mainModule: require.resolve('@duckdb/duckdb-wasm/dist/duckdb-base.wasm'), mainWorker: '' };
  const db = await duckdb.createDuckDB({ base: bundle, mvp: bundle }, new duckdb.VoidLogger(), duckdb.NODE_RUNTIME);
  await db.instantiate(() => {});
  db.open({});
  const con = db.connect();
  query = (sql) => con.query(sql).toArray().map((r) => r.toJSON());
});

describe('Numbers', () => {
  it.each([
    [2700, '2,700'], [961.583, '961.58'], [729836, '729,836'], [0, '0'], [0.00042, '0.00042'],
    [1.5e9, '1.5B'], [3.25e12, '3.25T'], [1.5835206174595206e24, '1.58 × 10²⁴'], [-2.0189887e27, '-2.02 × 10²⁷'], [3e-7, '3.00 × 10⁻⁷'],
  ])('reads %d as %s', (v, text) => expect(readable(v)).toBe(text));

  it.each([[250000, '250,000'], [2.5e6, '2.5M'], [1e24, '10²⁴'], [1.5000000000000002e26, '1.5×10²⁶'], [-1e20, '−10²⁰'], [0.30000000000000004, '0.3']])('ticks %d as %s', (v, text) => expect(tick(v)).toBe(text));

  it('writes one axis one way when it reaches powers of ten', () => {
    expect([0, 10, 1000, 1e7, 1e13, 1e25].map((v) => tick(v, true))).toEqual(['0', '10', '1,000', '10⁷', '10¹³', '10²⁵']);
  });

  it.each([1.5835206174595206e24, -2.0189887e27, 1e15, 9.06e18])('a chart writes %d the way the app does', (v) => {
    expect(query(`SELECT ${readableSql(`${v}::DOUBLE`, `'small'`)} AS t`)[0].t).toBe(readable(v));
  });

  it('leaves ordinary numbers to the chart', () => {
    expect(query(`SELECT ${readableSql('12.5::DOUBLE', `'small'`)} AS t`)[0].t).toBe('small');
  });
});

describe('Facts about the value axis', () => {
  it('a line over time knows its range, without periods that have no value', () => {
    query(`CREATE OR REPLACE TABLE d AS SELECT * FROM (VALUES (DATE '2020-01-01', 1e20), (DATE '2020-01-01', 2e20), (DATE '2020-02-01', NULL), (DATE '2020-03-01', 5e26)) t(day, v)`);
    const shape = { type: 'line-over-time', x: 'day', y: 'sum("v")', yLabel: 'v' };
    expect(parseFacts(shape, query(factsQuery(shape, 'd'))[0])).toMatchObject({ kind: 'time', max: 5e26, min: 3e20, low: 3e20 });
  });

  it('bars know the smallest value among the ones shown', () => {
    query(`CREATE OR REPLACE TABLE d AS SELECT 'c' || i AS c, i::DOUBLE AS v FROM range(1, 31) t(i)`);
    const shape = { type: 'ranked-bars', y: 'c', x: 'sum("v")', xLabel: 'v' };
    expect(parseFacts(shape, query(factsQuery(shape, 'd'))[0]).low).toEqual([{ top: 10, value: 21 }, { top: 15, value: 16 }, { top: 25, value: 6 }, { top: null, value: 1 }]);
  });
});
