// The line under a chart, worked out by DuckDB from the rows a filter keeps.
import { createRequire } from 'node:module';
import { beforeAll, expect, it } from 'vitest';
import { lineOf, lineQuery, shownTakeaway } from './takeaway';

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
  run(`CREATE TABLE sales AS SELECT * FROM (VALUES
    ('North', DATE '2024-01-05', 10.0, 'web'), ('South', DATE '2024-01-20', 4.0, 'web'), ('East', DATE '2024-02-10', 6.0, 'web'),
    ('North', DATE '2024-02-11', 1.0, 'shop'), ('South', DATE '2024-03-02', 8.0, 'shop'), (NULL, DATE '2024-03-03', 99.0, 'shop')) t(region, day, price, via)`);
  run(`CREATE VIEW sales_shop AS SELECT * FROM sales WHERE via = 'shop'`);
});

const bars = { type: 'bar-by-category', x: 'region', y: 'avg("price")', yLabel: 'Average price' };
const words = { name: 'average price' };
const line = (shape, view, where) => lineOf(shape, run(lineQuery(shape, view, where)), words);

it('follows the filter and the selection, and gives the saved words back without them', () => {
  const saved = { text: 'The north has the highest prices', suggested: true };
  const filtered = shownTakeaway(saved, 'shop', line(bars, 'sales_shop'));
  expect(filtered.text).toBe('Average price is highest for South, at 8, and lowest for North, at 1.');
  expect(shownTakeaway(saved, 'shop|day', line(bars, 'sales_shop', `WHERE (day < DATE '2024-03-01')`)).text).toBe('Average price is 1 for North, the only one shown.');
  expect(shownTakeaway(saved, '', filtered.text)).toEqual(saved);
});

it('reads months in order, and the middle of a histogram', () => {
  const month = { type: 'line-over-time', x: { sql: `date_trunc('month', "day")` }, y: 'avg("price")', yLabel: 'Average price', period: 'month' };
  expect(line(month, 'sales', `WHERE (via = 'web')`)).toBe('Average price went from 7 in Jan 2024 to 6 in Feb 2024.');
  expect(line({ type: 'histogram', x: 'price', xLabel: 'price' }, 'sales', `WHERE (via = 'web')`)).toBe('For half of the 3 rows shown, average price is 6 or less. It runs from 4 to 10.');
});
