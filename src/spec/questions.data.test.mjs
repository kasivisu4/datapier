// A question as a spec gives the numbers that SQL written by hand gives for it, on the sample loans, with no model.
import { beforeAll, describe, expect, it } from 'vitest';
import { scopeSql } from '../core/filter';
import { answerKind, questionTile } from '../core/questionSpec';
import { lendingPack as pack } from '../domain/lending';
import { specOf } from './buildSpec';
import { changesMeasure, compile, compileQuestion } from './compile';
import { openData } from './duckdb.fixture.mjs';

let data;
beforeAll(async () => { data = await openData(pack, 'loans'); });

const V = `"${pack.viewName}"`;
const plain = (v) => (typeof v === 'number' ? Number(v.toPrecision(10)) : v);
/** Rows without their column names: a model calls a number what it likes. */
const values = (sql) => data.run(sql).map((r) => Object.values(r).map(plain));
const sqlOf = (chart) => { const q = compileQuestion(chart, data.ctx, pack.viewName); if (!q.ok) throw new Error(q.error); return q.sql; };
const refused = (chart) => { const q = compileQuestion(chart, data.ctx, pack.viewName); return q.ok ? null : q.error; };
const RATE = '100.0 * sum(default_weight) / sum(rate_weight)';

const CASES = [
  ['how many loans are there', { mark: 'number', y: { measure: 'loans' } }, `SELECT count(*) FROM ${V}`],
  ['which grade defaults most', { mark: 'bar', x: { role: 'grade' }, y: { measure: 'default_rate' } }, `SELECT grade, ${RATE} FROM ${V} GROUP BY 1 ORDER BY 2 DESC`],
  ['loans by year', { mark: 'line', x: { role: 'issue_date', time: 'year' }, y: { measure: 'loans' } }, `SELECT strftime(date_trunc('year', issue_date), '%Y'), count(*) FROM ${V} GROUP BY 1 ORDER BY 1`],
  ['the five states with the most lent', { mark: 'bar', y: { role: 'state', top: 5 }, x: { measure: 'amount_lent' } }, `SELECT addr_state, sum(loan_amount) / 1e6 FROM ${V} GROUP BY 1 ORDER BY 2 DESC LIMIT 5`],
  ['average rate by grade in California since 2015', { mark: 'bar', x: { role: 'grade', sort: 'label' }, y: { field: 'int_rate', aggregate: 'mean' }, filter: [{ role: 'state', keep: ['CA'] }, { role: 'issue_date', min: '2015-01-01' }] },
    `SELECT grade, avg(int_rate) FROM ${V} WHERE addr_state = 'CA' AND issue_date >= DATE '2015-01-01' GROUP BY 1 ORDER BY 1`],
  ['median amount without grade A', { mark: 'number', y: { field: 'loan_amount', aggregate: 'median' }, filter: [{ role: 'grade', drop: ['A'] }] }, `SELECT quantile_cont(loan_amount, 0.5) FROM ${V} WHERE grade <> 'A'`],
  ['what share of defaulted loans is grade E', { mark: 'bar', x: { role: 'grade' }, y: { measure: 'loans', share: 'total' }, filter: [{ field: 'is_default', keep: [1] }] }, `SELECT grade, 100.0 * count(*) / (SELECT count(*) FROM ${V} WHERE is_default = 1) FROM ${V} WHERE is_default = 1 GROUP BY 1 ORDER BY 2 DESC`],
  ['what percent of the money went to each term', { mark: 'table', x: { field: 'term_months' }, y: { measure: 'amount_lent', share: 'total' } }, `SELECT term_months, 100.0 * sum(loan_amount) / (SELECT sum(loan_amount) FROM ${V}) FROM ${V} GROUP BY 1 ORDER BY 2 DESC`],
];

describe('questions as specs', () => {
  it.each(CASES)('%s', (_, chart, byHand) => {
    const rows = values(sqlOf(chart));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows).toEqual(values(byHand));
  });

  it('follows the filters of the dashboard, like SQL a model wrote', () => {
    const where = `WHERE ("grade" = 'C')`;
    expect(values(scopeSql(sqlOf(CASES[4][1]), pack.viewName, where))).toEqual(values(`SELECT grade, avg(int_rate) FROM ${V} WHERE addr_state = 'CA' AND issue_date >= DATE '2015-01-01' AND grade = 'C' GROUP BY 1`));
  });

  it('keeps every category and month, and with groups in a group the largest categories whole', () => {
    expect(values(sqlOf({ mark: 'bar', y: { role: 'state' }, x: { measure: 'loans' } })).length).toBe(Number(data.run(`SELECT count(DISTINCT addr_state) AS n FROM ${V}`)[0].n));
    const rows = values(sqlOf({ mark: 'bar', y: { role: 'state', top: 2 }, x: { measure: 'loans' }, color: { role: 'grade' } }));
    expect([...new Set(rows.map((r) => r[0]))].length).toBe(2);
    expect(rows.length).toBe(10);
  });

  it('measures a difference from the rows it asks about, not from all of them', () => {
    const chart = { mark: 'bar', x: { role: 'grade', sort: 'label' }, y: { measure: 'avg_int_rate', relative: 'average' }, filter: [{ role: 'state', keep: ['CA'] }] };
    expect(values(sqlOf(chart))).toEqual(values(`SELECT grade, avg(int_rate) - (SELECT avg(int_rate) FROM ${V} WHERE addr_state = 'CA') FROM ${V} WHERE addr_state = 'CA' GROUP BY 1 ORDER BY 1`));
  });

  it('is pinned as a chart that draws the same thing and remembers the question', () => {
    const [question, chart] = CASES[4];
    const tile = questionTile('answer_1', { question, title: 'Rate in California', chart, explanation: 'The average rate.' });
    expect(tile.source).toEqual({ kind: 'chart', asked: { question, explanation: 'The average rate.' } });
    const spec = specOf(tile);
    expect(spec).toMatchObject({ ...chart, title: 'Rate in California' });
    expect(compile(spec, data.ctx)).toMatchObject({ ok: true, shape: { type: 'bar-by-category', y: 'avg("int_rate")' } });
    expect(JSON.stringify(tile)).not.toMatch(/SELECT/i);
  });

  it('says what to change when it cannot be drawn', () => {
    expect(refused({ mark: 'line', x: { role: 'grade' }, y: { measure: 'loans' } })).toMatch(/needs a date/);
    expect(refused({ mark: 'bar', x: { role: 'grade' }, y: { measure: 'loans' }, filter: [{ role: 'grade' }] })).toMatch(/^filter: /);
    expect(refused({ mark: 'number', y: { measure: 'nope' } })).toMatch(/isn't available/);
  });

  it('gives a share only where the parts add up, and draws it as a percentage', () => {
    const share = (y, mark = 'bar') => ({ mark, ...(mark === 'number' ? {} : { x: { role: 'grade' } }), y: { ...y, share: 'total' } });
    expect(refused(share({ measure: 'default_rate' }))).toMatch(/adds? up/);
    expect(refused(share({ field: 'int_rate', aggregate: 'mean' }))).toMatch(/adds? up/);
    expect(refused({ ...share({ measure: 'loans' }), filter: [{ field: 'grade', keep: ['E'] }] })).toMatch(/every value of "grade"/);
    expect(refused(share({ measure: 'loans' }, 'number'))).toMatch(/always be 100%/);
    expect(refused(share({ measure: 'loans', relative: 'average' }))).toMatch(/not both/);
    expect(compile(share({ measure: 'loans' }), data.ctx)).toMatchObject({ ok: true, shape: { yLabel: 'Share of loans (%)', overall: { percent: true } } });
  });

  it('knows an aggregate that asks for something else than its measure', () => {
    expect(changesMeasure('sum("loan_amount") / 1e6', 'mean')).toBe(true);
    expect(changesMeasure('sum("loan_amount") / 1e6', 'sum')).toBe(false);
    expect(changesMeasure('count(*)', 'count')).toBe(false);
    expect(changesMeasure('avg("int_rate")', 'median')).toBe(true);
  });

  it('is a table in the conversation when it has groups in a group', () => {
    expect(answerKind({ mark: 'bar', color: { role: 'grade' } })).toBe('table');
    expect(answerKind({ mark: 'point' })).toBe('bar');
  });
});
