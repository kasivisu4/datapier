// A share table's numbers on the sample loans, against SQL written by hand.
import { beforeAll, describe, expect, it } from 'vitest';
import { lendingPack as pack } from '../domain/lending';
import { compileShares } from './compile';
import { openData } from './duckdb.fixture.mjs';

let data;
beforeAll(async () => { data = await openData(pack, 'loans'); });

const V = `"${pack.viewName}"`;
const of = (spec) => compileShares(spec, data.ctx, pack.viewName);

describe('a share table', () => {
  it('gives each group its number, its rows and the whole they are shares of', () => {
    const shares = of({ mark: 'table', x: { role: 'grade' }, y: { measure: 'amount_lent' } });
    const rows = data.run(shares.sql);
    const [all] = data.run(`SELECT count(*) AS n, sum(loan_amount) / 1e6 AS v FROM ${V}`);
    expect(shares).toMatchObject({ adds: true, reads: ['loan_amount'] });
    expect(rows.reduce((s, r) => s + Number(r.v), 0)).toBeCloseTo(Number(all.v), 6);
    expect(Number(rows[0].total)).toBeCloseTo(Number(all.v), 6);
    expect(Number(rows[0].rows)).toBe(Number(all.n));
    expect(rows.every((r) => Number(r.measured) === 100)).toBe(true);
  });
  it('has no share of a rate, only of its rows', () => {
    const shares = of({ mark: 'table', x: { role: 'grade' }, y: { measure: 'default_rate' } });
    expect(shares.adds).toBe(false);
    expect(data.run(shares.sql)[0].total).toBeUndefined();
  });
  it('says how many of a group\'s rows have a value', () => {
    data.run(`CREATE OR REPLACE TABLE gaps AS SELECT * FROM (VALUES ('a', 1.0), ('a', NULL), ('a', NULL), ('b', 2.0)) t(g, x)`);
    const ctx = { brief: data.ctx.brief, measures: [], fields: { g: { type: 'category' }, x: { type: 'number' } }, view: 'gaps' };
    const rows = data.run(compileShares({ mark: 'table', x: { field: 'g' }, y: { field: 'x', aggregate: 'sum' } }, ctx, 'gaps').sql);
    expect(rows.map((r) => [r.g, Math.round(Number(r.measured))])).toEqual([['b', 100], ['a', 33]]);
  });
  it('is only for one group and one number', () => {
    expect(of({ mark: 'table', y: { measure: 'loans' } })).toBeNull();
    expect(of({ mark: 'bar', x: { role: 'grade' }, y: { measure: 'loans' } })).toBeNull();
  });
});
