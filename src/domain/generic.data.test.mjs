// Years written as plain numbers, as in many public files, read by the real DuckDB.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { pickPack } from '.';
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

describe('The main measure, with no model to choose it', () => {
  const num = (name, nullPct = 0, distinct = 100) => col(name, 'DOUBLE', distinct, { nullPct });
  const measureOf = (...columns) => { const f = genericPack.draftFields({ ...profile, columns }).find((x) => x.id === 'measure'); return f.value; };
  it('is the money of a billing table, not the score some customers gave', () => {
    const billing = [num('nps_score', 11.1, 11), num('seats'), num('mrr_usd')];
    expect(measureOf(...billing)).toBe('mrr_usd');
    expect(measureOf(...billing.reverse())).toBe('mrr_usd');
  });
  it('is a duration of a support table, not the score some customers gave', () => {
    expect(measureOf(num('csat_score', 12.2, 5), num('first_response_mins'), num('resolution_hours'))).toBe('first_response_mins');
    expect(measureOf(num('csat_score', 0, 5), num('resolution_hours'))).toBe('resolution_hours');
  });
  it('is a complete amount before a sparse one, and a sparse one before a score', () => {
    expect(measureOf(num('refund_amount', 80), num('quantity'))).toBe('quantity');
    expect(measureOf(num('refund_amount', 80), num('order_amount'))).toBe('order_amount');
    expect(measureOf(num('rating'), num('refund_amount', 80))).toBe('refund_amount');
  });
  it('is what it was before in other tables', () => {
    expect(measureOf(num('student'), num('score'))).toBe('score');
    expect(measureOf(num('quantity'), num('unit_price'))).toBe('quantity');
    expect(measureOf(num('longitude'), num('housing_median_age'), num('total_rooms'), num('median_income'))).toBe('total_rooms');
    expect(measureOf(num('age'), num('hours_per_week'))).toBe('age');
    expect(measureOf(num('discount_pct'), num('revenue'))).toBe('revenue');
    expect(measureOf(num('Time'), num('Amount'))).toBe('Amount');
    expect(measureOf(num('quantity'), num('days_to_ship'))).toBe('quantity');
  });
  it('is a column that can be chosen, and says why', () => {
    const f = genericPack.draftFields({ ...profile, columns: [num('nps_score', 11.1), num('mrr_usd')] }).find((x) => x.id === 'measure');
    expect(f).toMatchObject({ value: 'mrr_usd', reason: 'Column name "mrr_usd" fits.' });
    expect(f.options.map((o) => o.id)).toEqual(['nps_score', 'mrr_usd']);
  });
});

it('still leads the demo\'s loans with the amount lent', () => {
  con.query(`CREATE OR REPLACE TABLE loans AS SELECT * FROM (VALUES ${readFileSync('public/sample/loans.csv', 'utf8').split('\n').slice(1, 400).map((l) => `(${l.split(',').map((v) => `'${v}'`).join()})`).join()})`);
  const names = readFileSync('public/sample/loans.csv', 'utf8').split('\n')[0].split(','), numbers = ['loan_amount', 'term_months', 'int_rate', 'days_past_due'], dates = ['issue_date', 'first_payment_date'];
  const columns = names.map((name, i) => col(name, numbers.includes(name) ? 'DOUBLE' : dates.includes(name) ? 'DATE' : 'VARCHAR', Number(con.query(`SELECT count(DISTINCT col${i}) AS n FROM loans`).toArray()[0].n)));
  const loans = { ...profile, columns }, pack = pickPack(loans);
  expect(pack.id).toBe('lending');
  expect(pack.draftFields(loans).find((f) => f.id === 'amount').value).toBe('loan_amount');
  expect(genericPack.draftFields(loans).find((f) => f.id === 'measure').value).toBe('loan_amount');
});
