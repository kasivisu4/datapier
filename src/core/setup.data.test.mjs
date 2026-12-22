// The setup's counts and its check for inputs that give the answer away, on DuckDB itself with the sample file.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';
import { emptyBrief, reduceBrief } from './brief';
import { genericPack } from '../domain/generic';
import { lendingPack } from '../domain/lending';
import { countSql, goalOf, goalsOf, inputsFor, leaksIn, leakSql, neverInputs, trainingOf } from './setup';
import { snapshotSql } from './training';

const require = createRequire(import.meta.url);
let query, profile;
beforeAll(async () => {
  const duckdb = require('@duckdb/duckdb-wasm/dist/duckdb-node-blocking.cjs');
  const bundle = { mainModule: require.resolve('@duckdb/duckdb-wasm/dist/duckdb-base.wasm'), mainWorker: '' };
  const db = await duckdb.createDuckDB({ base: bundle, mvp: bundle }, new duckdb.VoidLogger(), duckdb.NODE_RUNTIME);
  await db.instantiate(() => {});
  db.open({});
  const con = db.connect();
  query = (sql) => con.query(sql).toArray().map((r) => r.toJSON());
  db.registerFileBuffer('loans.csv', new Uint8Array(readFileSync('public/sample/loans.csv')));
  query(`CREATE TABLE raw AS SELECT *, loan_id AS code, 'x' AS same, days_past_due > 0 AS late FROM 'loans.csv'`);
  const columns = query('DESCRIBE raw').map(({ column_name: name, column_type: type }) => {
    const [r] = query(`SELECT count(DISTINCT "${name}")::INT AS distinct, min("${name}")::VARCHAR AS min, max("${name}")::VARCHAR AS max FROM raw`);
    const top = query(`SELECT "${name}"::VARCHAR AS value, count(*)::INT AS n FROM raw GROUP BY 1 ORDER BY 2 DESC LIMIT 20`);
    return { name, type, nullPct: 0, ...r, top };
  });
  profile = { table: 'raw', fileName: 'loans.csv', rows: Number(query('SELECT count(*) AS n FROM raw')[0].n), fingerprint: 'x', columns };
});
const using = (pack) => ({ pack, profile, brief: reduceBrief(emptyBrief(), { type: 'draft', fields: pack.draftFields(profile) }) });
const facts = (ctx, id, yes) => {
  const goal = goalOf(ctx, id, yes), select = ctx.pack.compileSelect(ctx.brief);
  const [r] = query(countSql(select, goal, ctx));
  return { goal, all: Number(r.all), tooNew: Number(r.too_new), usable: Number(r.usable), yes: r.yes == null ? null : Number(r.yes), leaks: leaksIn(query(leakSql(select, goal, ctx))) };
};

describe('Setting up a model', () => {
  it('on a pack\'s target: leaves out what defines it, and rows too new to judge', () => {
    const ctx = using(lendingPack), f = facts(ctx, 'default');
    expect(goalsOf(ctx)[0].id).toBe('default');
    expect(neverInputs(f.goal).map((x) => x.column)).toEqual(['loan_status', 'days_past_due', 'issue_date']);
    expect(f.tooNew).toBeGreaterThan(3_000);
    expect(f.usable + f.tooNew).toBe(f.all);
    expect(f.yes / f.usable).toBeGreaterThan(0.02);
    // This test made it from the days past due: no rule knows it, the check does.
    expect(f.leaks).toEqual(['late']);
    const names = inputsFor(f.goal, ctx, f.leaks).filter((x) => !x.doubt).map((x) => x.name);
    expect(names).toEqual(expect.arrayContaining(['grade', 'int_rate', 'loan_age']));
    expect(inputsFor(f.goal, ctx, f.leaks).find((x) => x.name === 'addr_state').doubt).toContain('who the borrower is');
    for (const n of ['addr_state', 'loan_status', 'days_past_due', 'issue_date', 'is_default', 'loan_id', 'code', 'same', 'first_payment_date']) expect(names).not.toContain(n);
  });
  it('saves only the chosen columns, and an age that can be worked out', () => {
    const ctx = using(lendingPack), goal = goalOf(ctx, 'default');
    const { columns, settings } = trainingOf({ target: 'default', inputs: ['grade', 'loan_age', 'loan_status'], algorithm: 'linear', by: 'user' }, goal, ctx);
    expect(settings).toEqual({ target: 'outcome', features: ['grade', 'loan_age'], task: 'yes_no', algorithm: 'linear', timeColumn: 'row_date', trainOn: 'old_enough', horizon: { input: 'loan_age', at: expect.closeTo(Math.log(365.25)), low: expect.closeTo(Math.log(273.9), 2), high: expect.closeTo(Math.log(456.6), 2) } });
    const sql = snapshotSql(ctx.pack.compileSelect(ctx.brief), columns);
    const [r] = query(`SELECT min(loan_age) AS low, max(loan_age) AS high, count(*) FILTER (WHERE outcome IS NULL OR loan_age IS NULL) AS missing FROM (${sql})`);
    expect(Number(r.low)).toBeGreaterThanOrEqual(0);
    expect(Number(r.high)).toBeLessThan(8);
    expect(Number(r.missing)).toBe(0);
    expect(Object.keys(query(`SELECT * FROM (${sql}) LIMIT 1`)[0])).toEqual(['_row', 'grade', 'loan_age', 'outcome', 'row_date', 'old_enough']);
  });
  it('offers only ages the loans have reached, and takes the nearest', () => {
    const ctx = using(lendingPack);
    expect(goalOf(ctx, 'default').horizon).toMatchObject({ months: 12, choices: [6, 12, 18, 24] });
    expect(goalOf(ctx, 'default', undefined, 60).horizon.months).toBe(24);
  });
  it('on any column: finds the input that gives the answer away, and no other', () => {
    const f = facts(using(genericPack), 'late');
    expect(f.leaks).toContain('days_past_due');
    for (const honest of ['grade', 'int_rate', 'loan_amount', 'term_months', 'addr_state']) expect(f.leaks).not.toContain(honest);
    expect(f.tooNew).toBe(0);
  });
  it('takes a category against the rest, or a number', () => {
    const ctx = using(genericPack), g = facts(ctx, 'grade', 'A');
    expect(g.yes).toBe(Number(query('SELECT count(*) AS n FROM raw WHERE grade = \'A\'')[0].n));
    expect(goalOf(ctx, 'loan_amount').task).toBe('number');
    expect(facts(ctx, 'loan_amount')).toMatchObject({ yes: null, leaks: [] });
    expect(goalOf(ctx, 'loan_id')).toBeNull();
  });
});
