// CSV files whose first rows don't show what is further down, read by DuckDB itself.
import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';
import { csvProblem, csvRowsToCheck, findBrokenRowSql } from './dataFormat';

const require = createRequire(import.meta.url);
let db, query;
beforeAll(async () => {
  const duckdb = require('@duckdb/duckdb-wasm/dist/duckdb-node-blocking.cjs');
  const bundle = { mainModule: require.resolve('@duckdb/duckdb-wasm/dist/duckdb-base.wasm'), mainWorker: '' };
  db = await duckdb.createDuckDB({ base: bundle, mvp: bundle }, new duckdb.VoidLogger(), duckdb.NODE_RUNTIME);
  await db.instantiate(() => {});
  db.open({});
  const con = db.connect();
  query = (sql) => con.query(sql).toArray().map((r) => r.toJSON());
});

let n = 0;
/** 75,888 plain rows, then `last`: the columns' types and the last row as text. */
const read = (last, row = (i) => `Country${i % 90},${i % 1000}`) => {
  const bytes = new TextEncoder().encode(['Country,Confirmed', ...Array.from({ length: 75_888 }, (_, i) => row(i)), last].join('\n'));
  const name = `late${++n}.csv`;
  db.registerFileBuffer(name, bytes);
  const from = `read_csv('${name}', sample_size = ${csvRowsToCheck(bytes.length, bytes.slice(0, 1024 ** 2))})`;
  return {
    types: query(`DESCRIBE SELECT * FROM ${from}`).map((c) => c.column_type),
    last: Object.values(query(`SELECT COLUMNS(*)::VARCHAR FROM ${from} OFFSET 75888`)[0]),
  };
};

describe('A CSV file that changes far down', () => {
  it.each([
    ['a first quote around a comma', '"Korea, South",1', ['VARCHAR', 'BIGINT'], ['Korea, South', '1']],
    ['a first quote around plain text', '"Korea",1', ['VARCHAR', 'BIGINT'], ['Korea', '1']],
    ['a first decimal, which is not rounded', 'Korea,1.5', ['VARCHAR', 'DOUBLE'], ['Korea', '1.5']],
    ['a first word among numbers', 'Korea,unknown', ['VARCHAR', 'VARCHAR'], ['Korea', 'unknown']],
    ['a stray quote inside text', '5" pipe,1', ['VARCHAR', 'BIGINT'], ['5" pipe', '1']],
  ])('reads %s', (_, last, types, values) => expect(read(last)).toEqual({ types, last: values }));

  it('still reads single quotes', () => {
    expect(read("'Korea, South',1", (i) => `'Country, ${i % 90}',${i % 1000}`)).toEqual({ types: ['VARCHAR', 'BIGINT'], last: ['Korea, South', '1'] });
  });
});

it('checks every row up to the limit, and about that much of a larger file', () => {
  const head = new TextEncoder().encode('1234,6789\n'.repeat(100));
  expect(csvRowsToCheck(1000, head, 1000)).toBe(-1);
  expect(csvRowsToCheck(2_000_000, head, 1_000_000)).toBe(100_000);
  expect(csvRowsToCheck(2_000_000, head.slice(0, 5), 1_000_000)).toBe(20_000);
});

it('says what is wrong with a file, without the advice on SQL options', () => {
  expect(csvProblem('Conversion Error: CSV Error on Line: 7\nOriginal Line: a,b\nError when converting column "x".\n\nPossible solutions:\n* Override'))
    .toBe('This CSV file can\'t be read. DuckDB says: CSV Error on Line: 7 · Original Line: a,b · Error when converting column "x".');
  expect(csvProblem('Invalid Input Error: Error when sniffing file "a.csv".\nIt was not possible')).toBe('This CSV file can\'t be read. DuckDB says: Error when sniffing file "a.csv".');
});

it.each([['too few', 'Korea', 1], ['too many', 'Korea,1,2', 3]])('names the row with %s values, not an earlier quoted one', (_, broken, found) => {
  const bytes = new TextEncoder().encode(['Country,Confirmed', ...Array(5000).fill('France,1'), '"Korea, South",1', broken, 'France,1'].join('\n'));
  db.registerFileBuffer(`broken${found}.csv`, bytes);
  expect(() => query(findBrokenRowSql(`broken${found}.csv`))).toThrow(new RegExp(`CSV Error on Line: 5003\nOriginal Line: ${broken}\nExpected Number of Columns: 2 Found: ${found}`));
});
