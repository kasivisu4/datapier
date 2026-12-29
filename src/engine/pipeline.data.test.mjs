// Pipelines on a real DuckDB: what several sources give together has to be right, or be refused.
import { beforeEach, describe, expect, it } from 'vitest';
import { PIPELINE_COMPILER, compilePipeline, withColumns } from '../core/pipeline';
import { nodeEngine } from '../app/engine.fixture.mjs';
import { pipelines } from './pipeline';

const AT = '2026-12-28T10:00:00.000Z';
let run, build, land, silverOf;
beforeEach(async () => {
  const { engine, run: ask } = await nodeEngine();
  run = ask;
  const p = pipelines({ query: engine.query, exec: engine.query, guardedQuery: engine.guardedQuery });
  [build, land, silverOf] = [p.buildPipeline, p.landPipeline, p.withSilver];
});
/** Opens a source, and says what a pipeline knows of it. */
const open = (id, select, more = {}) => {
  run(`CREATE OR REPLACE TABLE src_${id} AS ${select}`);
  return { id, name: `${id}.csv`, columns: run(`DESCRIBE src_${id}`).map((c) => ({ name: c.column_name, type: c.column_type })), pulled: { from: 'file', at: AT }, ...more };
};
const by = { by: 'user', reason: '' };
const spec = (sources, steps = [], { silver = [], grain = [] } = {}) => ({ v: 1, compiler: PIPELINE_COMPILER, request: '', sources, silver, gold: { grain, from: sources[0].id, steps, columns: [] } });
const lookup = (to, left, right = left, expect = 'many-to-one') => ({ ...by, id: `look_${to}`, op: 'lookup', to, on: [{ left, right }], expect });
const one = (sql) => run(sql)[0];

const year = (y, n, amount) => `SELECT ${y} * 1000 + i AS order_id, DATE '${y}-01-01' + CAST(i * 30 AS INTEGER) AS order_date, ${amount} AS amount FROM range(${n}) t(i)`;
const orders = () => open('orders', `SELECT i AS order_id, CASE WHEN i % 10 = 9 THEN NULL ELSE 'B' || (i % 4) END AS branch, CAST(i * 1.5 AS DOUBLE) AS amount FROM range(200) t(i)`);
const BRANCHES = `SELECT 'B' || i AS branch, ['North', 'South', 'East'][i + 1] AS region FROM range(3) t(i)`;

describe('Files of the same thing', () => {
  it('three years are one trend, with every row and the same total', async () => {
    // A year without cents reads as whole numbers, as it does from a file.
    const all = [open('y2022', year(2022, 12, 'CAST(100 AS BIGINT)')), open('y2023', year(2023, 10, 'CAST(20.5 AS DOUBLE)')), open('y2024', year(2024, 8, 'CAST(3.25 AS DOUBLE)'))];
    const report = await build(spec(all, [{ ...by, id: 'stack', op: 'union', with: ['y2023', 'y2024'], tag: 'source_file' }], { grain: ['order_id'] }));
    await land();
    expect(report).toMatchObject({ rows: 30, sources: [{ rows: 12 }, { rows: 10 }, { rows: 8 }], steps: [{ op: 'union', rowsIn: 30, rowsOut: 30 }] });
    expect(run('SELECT year(order_date) AS y, count(*) AS n, sum(amount) AS total FROM raw GROUP BY 1 ORDER BY 1').map((r) => [Number(r.y), Number(r.n), r.total])).toEqual([[2022, 12, 1200], [2023, 10, 205], [2024, 8, 26]]);
    expect(run('SELECT DISTINCT source_file AS f FROM raw ORDER BY 1').map((r) => r.f)).toEqual(['y2022.csv', 'y2023.csv', 'y2024.csv']);
  });
  it('a column only one of them has is empty for the others, and said', async () => {
    const report = await build(spec([open('a', 'SELECT 1 AS id'), open('b', `SELECT 2 AS id, 'x' AS note`)], [{ ...by, id: 's', op: 'union', with: ['b'] }]));
    await land();
    expect(report.steps[0].gaps).toEqual(['note']);
    expect(run('SELECT id, note FROM raw ORDER BY id').map((r) => [r.id, r.note])).toEqual([[1, null], [2, 'x']]);
  });
  it('rows that are in two files are found by the grain', async () => {
    await expect(build(spec([open('a', 'SELECT 1 AS id'), open('b', 'SELECT 1 AS id')], [{ ...by, id: 's', op: 'union', with: ['b'] }], { grain: ['id'] }))).rejects.toThrow("id doesn't name one row: 1 value is there more than once.");
  });
});

describe('A lookup', () => {
  it('keeps every row and the total, and counts the rows that found nothing', async () => {
    const sources = [orders(), open('branches', BRANCHES)], before = one('SELECT count(*) AS n, sum(amount) AS total FROM src_orders');
    const report = await build(spec(sources, [lookup('branches', 'branch')], { grain: ['order_id'] }));
    await land();
    const after = one('SELECT count(*) AS n, sum(amount) AS total, count(*) FILTER (WHERE region IS NULL) AS none FROM raw');
    expect([Number(after.n), after.total]).toEqual([Number(before.n), before.total]);
    // B3 isn't in the table, and a row without a branch finds nothing.
    const unmatched = Number(one(`SELECT count(*) AS n FROM src_orders WHERE branch IS NULL OR branch = 'B3'`).n);
    expect(unmatched).toBeGreaterThan(20);
    expect(report.steps[0]).toMatchObject({ rowsIn: 200, rowsOut: 200, unmatched });
    expect(Number(after.none)).toBe(unmatched);
  });
  it('with a repeated key is refused as fan-out, and leaves what is open as it was', async () => {
    run('CREATE TABLE raw AS SELECT 7 AS mine');
    const sources = [orders(), open('branches', `${BRANCHES} UNION ALL SELECT 'B1', 'West' UNION ALL SELECT 'B1', 'Center'`)];
    const failed = await build(spec(sources, [lookup('branches', 'branch')])).catch((e) => e);
    expect(failed.message).toMatch(/^1 key is there more than once in the table looked up \(branch\), so 200 rows would become 280 \(\+80\) and be counted twice/);
    expect(failed).toMatchObject({ step: 'look_branches', report: { steps: [{ repeated: 1, extra: 80, rowsIn: 200, rowsOut: 280 }] } });
    expect(one('SELECT mine FROM raw').mine).toBe(7);
    expect(run('SHOW TABLES').map((t) => t.name).sort()).toEqual(['raw', 'src_branches', 'src_orders']);
  });
  it('one to one also needs each key once on the left', async () => {
    await expect(build(spec([orders(), open('branches', BRANCHES)], [lookup('branches', 'branch', 'branch', 'one-to-one')]))).rejects.toThrow('there more than once in the rows so far');
  });
  it('works after the repeats are taken out in Silver', async () => {
    const sources = [orders(), open('branches', `SELECT *, 1 AS seen FROM (${BRANCHES}) UNION ALL SELECT 'B1', 'Center', 2`)];
    const report = await build(spec(sources, [lookup('branches', 'branch')], { silver: [{ id: 's', source: 'branches', steps: [{ ...by, id: 'd', op: 'dedupe', key: ['branch'], keepLatestBy: 'seen' }] }] }));
    await land();
    expect(report.steps.map((x) => [x.op, x.rowsIn, x.rowsOut])).toEqual([['dedupe', 4, 3], ['lookup', 200, 200]]);
    expect(run(`SELECT DISTINCT region FROM raw WHERE branch = 'B1'`).map((r) => r.region)).toEqual(['Center']);
  });
});

describe('Never a wrong number without a sign of it', () => {
  it('a source of which only the first rows are here is not combined', async () => {
    const cut = open('branches', BRANCHES, { pulled: { from: 'clickhouse', at: AT, totalRows: 5000 } });
    for (const steps of [[lookup('branches', 'branch')], [{ ...by, id: 's', op: 'union', with: ['branches'] }]]) await expect(build(spec([orders(), cut], steps))).rejects.toThrow('Only the first 3 of 5,000 rows of branches.csv are here');
  });
  it('a source that isn\'t the one the pipeline was made for is not read', async () => {
    const src = open('a', 'SELECT 1 AS id');
    run('CREATE OR REPLACE TABLE src_a AS SELECT 1 AS other');
    await expect(build(spec([src]))).rejects.toThrow("aren't the ones this was made for");
    run('DROP TABLE src_a');
    await expect(build(spec([src]))).rejects.toThrow("a.csv isn't open");
  });
  it('typed SQL gives back the columns it reads, and no flood of rows', async () => {
    const step = (sql) => spec([orders()], [], { silver: [{ id: 's', source: 'orders', steps: [{ ...by, id: 'q', op: 'sql', sql }] }] });
    expect((await build(step('SELECT * FROM input WHERE amount > 150'))).steps[0]).toMatchObject({ rowsIn: 200, rowsOut: 99 });
    await expect(build(step('SELECT order_id FROM input'))).rejects.toThrow('It leaves out "branch", "amount"');
    await expect(build(step('SELECT a.* FROM input a, input b'))).rejects.toThrow('more than 10 times the rows');
    await expect(build(step('SELECT * FROM input WHERE false'))).rejects.toThrow('No rows are left');
  });
});

describe('Each cleaning step', () => {
  const src = () => open('a', `SELECT * FROM (VALUES (1, '10', 'NY', DATE '2024-01-01'), (1, 'x', 'N.Y.', DATE '2024-02-01'), (2, '30', 'CA', NULL)) t(id, amount, state, seen_on)`);
  const after = async (steps, of = src()) => { const report = await build(spec([of], [], { silver: [{ id: 's', source: 'a', steps: steps.map((x, i) => ({ ...by, id: `s${i}`, ...x })) }] })); await land(); return report; };
  it('does what it says, in order', async () => {
    const report = await after([
      { op: 'cast', column: 'amount', to: 'DOUBLE' }, { op: 'mapValues', column: 'state', map: [{ from: 'N.Y.', to: 'NY' }] },
      { op: 'rename', column: 'state', to: 'home state' }, { op: 'keepRows', filter: { field: 'home state', keep: ['NY'] } },
      { op: 'dedupe', key: ['id'], keepLatestBy: 'seen_on' }, { op: 'dropColumn', column: 'id' },
    ]);
    expect(report.steps.map((x) => [x.rowsIn, x.rowsOut])).toEqual([[3, 3], [3, 3], [3, 3], [3, 2], [2, 1], [1, 1]]);
    expect(report.steps[0].lost).toBe(1);
    expect(run('SELECT * FROM raw').map((r) => [r.amount, r['home state']])).toEqual([[null, 'NY']]);
    expect(run('DESCRIBE raw').map((c) => c.column_type)).toEqual(['DOUBLE', 'VARCHAR', 'DATE']);
  });
  it('one source can be looked at alone, and leaves nothing behind', async () => {
    const n = await silverOf(spec([src()], [], { silver: [{ id: 's', source: 'a', steps: [{ ...by, id: 'k', op: 'keepRows', filter: { field: 'seen_on', missing: 'drop' } }] }] }), 'a', async (table) => Number(one(`SELECT count(*) AS n FROM ${table}`).n));
    expect(n).toBe(2);
    expect(run('SHOW TABLES').map((t) => t.name)).toEqual(['src_a']);
  });
  it('gives the types it says it does', async () => {
    const sources = [orders(), open('branches', BRANCHES)], p = withColumns(spec(sources, [lookup('branches', 'branch')]));
    await build(p);
    await land();
    expect(run('DESCRIBE raw').map((c) => ({ name: c.column_name, type: c.column_type }))).toEqual(compilePipeline(p).columns.map(({ name, type }) => ({ name, type })));
  });
});

describe('Steps after the join', () => {
  const sources = () => [orders(), open('branches', `SELECT branch, chr(9) || ' ' || region || '  ' || chr(10) AS region FROM (${BRANCHES})`)];
  const trim = { ...by, id: 'tidy', op: 'trim', select: ['order_id', 'region', 'amount'], trimSpaces: ['region'] };
  const north = { ...by, id: 'north', op: 'keepRows', filter: { field: 'region', keep: ['North'] } };
  it('trims every kind of white space, then filters by a column that was looked up', async () => {
    const report = await build(spec(sources(), [lookup('branches', 'branch'), trim, north], { grain: ['order_id'] }));
    await land();
    const expected = Number(one(`SELECT count(*) AS n FROM src_orders WHERE branch = 'B0'`).n);
    expect(report).toMatchObject({ rows: expected, steps: [{ op: 'lookup', rowsOut: 200 }, { op: 'trim', rowsIn: 200, rowsOut: 200 }, { op: 'keepRows', rowsIn: 200, rowsOut: expected }] });
    expect(run('DESCRIBE raw').map((c) => c.column_name)).toEqual(['order_id', 'region', 'amount']);
    expect(run('SELECT DISTINCT region FROM raw').map((r) => r.region)).toEqual(['North']);
  });
  it('filters rows that were stacked, by a column of either side', async () => {
    const all = [open('a', `SELECT 1 AS id, 'x' AS here`), open('b', `SELECT 2 AS id, 'y' AS there`)];
    await build(spec(all, [{ ...by, id: 's', op: 'union', with: ['b'] }, { ...by, id: 'k', op: 'keepRows', filter: { field: 'there', keep: ['y'] } }]));
    await land();
    expect(run('SELECT id FROM raw').map((r) => r.id)).toEqual([2]);
  });
  it('with no row left is refused, and leaves what is open as it was', async () => {
    run('CREATE TABLE raw AS SELECT 7 AS mine');
    await expect(build(spec(sources(), [lookup('branches', 'branch'), north]))).rejects.toThrow('No rows are left');
    expect(one('SELECT mine FROM raw').mine).toBe(7);
  });
});
