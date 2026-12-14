// Years written as plain numbers, as in many public files, read by the real DuckDB.
import { createRequire } from 'node:module';
import { beforeAll, expect, it } from 'vitest';
import { genericPack } from './generic';
import { emptyBrief, reduceBrief } from '../core/brief';
import { holdsYears } from '../core/period';

const require = createRequire(import.meta.url);
let con;
beforeAll(async () => {
  const duckdb = require('@duckdb/duckdb-wasm/dist/duckdb-node-blocking.cjs');
  const bundle = { mainModule: require.resolve('@duckdb/duckdb-wasm/dist/duckdb-base.wasm'), mainWorker: '' };
  const db = await duckdb.createDuckDB({ base: bundle, mvp: bundle }, new duckdb.VoidLogger(), duckdb.NODE_RUNTIME);
  await db.instantiate(() => {});
  con = db.connect();
  con.query(`CREATE TABLE raw AS SELECT * FROM (VALUES ('Peru', 'America', 1952::BIGINT, 43.9, '1952-06-01'), ('Peru', 'America', 1957, 46.3, 'soon'), ('Japan', 'Asia', 2007, 82.6, NULL)) t(country, continent, "year", lifeExp, noted)`);
});
const col = (name, type, distinct, extra = {}) => ({ name, type, nullPct: 0, distinct, ...extra });
const profile = { table: 'raw', fileName: 'c.csv', rows: 3, fingerprint: 'c', columns: [
  col('country', 'VARCHAR', 142), col('continent', 'VARCHAR', 5), col('year', 'BIGINT', 12, { min: '1952', max: '2007', grain: 'year' }), col('lifeExp', 'DOUBLE', 1600), col('pop', 'BIGINT', 1700), col('noted', 'VARCHAR', 2),
] };
const drafted = () => reduceBrief(emptyBrief(), { type: 'draft', fields: genericPack.draftFields(profile) });
const months = (brief) => con.query(`SELECT CAST(period_month AS VARCHAR) AS m FROM (${genericPack.compileSelect(brief)})`).toArray().map((r) => r.toJSON().m);

it('tells years from other whole numbers', () => {
  const is = (name, min, max, type = 'BIGINT') => holdsYears({ name, type, min, max });
  for (const name of ['year', 'Year', 'model_year', 'releaseYear', 'birth year', 'yr']) expect(is(name, '1952', '2007'), name).toBe(true);
  expect(is('years_experience', '0', '40')).toBe(false);
  expect(is('year', '1', '12')).toBe(false);
  expect(is('price', '1600', '2100')).toBe(false);
  expect(is('year', '1952', '2007', 'VARCHAR')).toBe(false);
});
it('drafts a year as the date, not as the number to add up', () => {
  const { date, measure, category } = drafted().fields;
  expect([date.value, measure.value, category.value]).toEqual(['year', 'lifeExp', 'continent']);
  expect(genericPack.charts(drafted())[0]).toMatchObject({ title: 'Average lifeExp by year', spec: { y: { measure: 'average' } } });
});
it('turns year numbers into dates', () => expect(months(drafted())).toEqual(['1952-01-01', '1957-01-01', '2007-01-01']));
it('reads any column chosen as the date, and leaves what is not one empty', () => {
  const pick = (value) => { const b = drafted(); return { ...b, fields: { ...b.fields, date: { ...b.fields.date, value } } }; };
  expect(months(pick('noted'))).toEqual(['1952-06-01', null, null]);
  expect(months(pick('lifeExp'))).toEqual([null, null, null]);
});
