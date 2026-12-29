// What a preview says of a pipeline, on a real DuckDB: it has to be what building it then gives.
import { beforeEach, describe, expect, it } from 'vitest';
import { nodeEngine } from '../app/engine.fixture.mjs';
import { startWith } from './combine';
import { barsSql, fixesFor, lookupStage, matchSql, readMatch, repeatedKeysSql, samplesSql, statsSql, stepSql, troubleSql, verdictOf } from './inspect';

let run;
beforeEach(async () => { ({ run } = await nodeEngine()); });
const open = (id, select, steps = []) => {
  run(`CREATE OR REPLACE TABLE src_${id} AS ${select}`);
  return { id, name: `${id}.csv`, rows: Number(run(`SELECT count(*) AS n FROM src_${id}`)[0].n), steps, pulled: { from: 'file', at: '2026-12-28T10:00:00.000Z' }, columns: run(`DESCRIBE src_${id}`).map((c) => ({ name: c.column_name, type: c.column_type })) };
};
const sales = () => open('sales', `SELECT i AS id, ['CA', 'ca ', 'NY', 'TX'][i % 4 + 1] AS state, i * 1.5::DOUBLE AS amount FROM range(100) t(i)`);
const states = (more = '') => open('states', `SELECT * FROM (VALUES ('CA', 'West', DATE '2024-01-01'), ('NY', 'East', DATE '2024-01-01')${more}) t(state, area, since)`);
const tried = (sources, options) => { const recipe = startWith(sources), at = lookupStage(sources, recipe, recipe.uses[0]); return { recipe, at, m: readMatch(run(matchSql(at.stages, at.lookup, at.types, options))[0]) }; };

describe('Trying a match', () => {
  it('counts what matches, what would match written the same way, and what is repeated', () => {
    const { at, m } = tried([sales(), states(`, ('CA', 'Coast', DATE '2025-01-01')`)]);
    expect(m).toMatchObject({ total: 100, rows: 100, matched: 50, tidyMatched: 75, leftUntidy: 25, rightUntidy: 0, keys: 2, twice: 1, more: 0, most: 2, extra: 1, joined: 125, leftRepeated: 4 });
    expect(run(troubleSql(at.stages, at.lookup, 'unmatched'))).toHaveLength(50);
    expect(run(troubleSql(at.stages, at.lookup, 'repeated')).map((r) => r.area).sort()).toEqual(['Coast', 'West']);
    expect(run(samplesSql(at.stages, 'src_sales', 'state')).map((r) => r.v)).toEqual(['CA', 'NY', 'TX']);
    expect(run(repeatedKeysSql(at.stages, at.lookup)).map((r) => r.v)).toEqual(['CA']);
    expect(verdictOf(m)).toMatchObject({ added: 25, after: 125, unmatched: 50 });
  });
  it('is right after its own fixes', () => {
    let sources = [sales(), states(`, ('CA', 'Coast', DATE '2025-01-01')`)], got = tried(sources);
    const fixes = fixesFor(sources, got.recipe, got.recipe.uses[0], got.m);
    expect(fixes.map((f) => f.id)).toEqual(['tidy', 'dedupe']);
    sources = sources.map((x) => ({ ...x, steps: fixes.flatMap((f) => f.steps.filter((s) => s.source === x.id).map((s, i) => ({ ...s.step, id: `${f.id}${i}`, by: 'user', reason: s.reason }))) }));
    got = tried(sources);
    expect(got.m).toMatchObject({ matched: 75, tidyMatched: 75, twice: 0, joined: 100 });
    expect(fixesFor(sources, got.recipe, got.recipe.uses[0], got.m)).toEqual([]);
    const made = run(stepSql(got.at.stages, got.at.stages.at(-1).table));
    expect(made).toHaveLength(100);
    expect(made.find((r) => r.state === 'CA').area).toBe('Coast');
  });
  it('samples the first table and never the one looked up, and a key without a value matches nothing', () => {
    const { m } = tried([open('big', 'SELECT CASE WHEN i % 2 = 0 THEN i % 50 END AS k, i AS id FROM range(5000) t(i)'), open('small', "SELECT i AS k, 'x' AS name FROM range(50) t(i)")], { sample: 500 });
    expect(m).toMatchObject({ total: 5000, rows: 500, keys: 50 });
    expect(verdictOf(m).pct).toBeGreaterThan(40); expect(verdictOf(m).pct).toBeLessThan(60);
    expect(verdictOf(m).after).toBe(5000);
  });
  it('matches on two columns, one of them a number', () => {
    const a = open('a', "SELECT * FROM (VALUES (1, 'x'), (2, 'y'), (2, 'z')) t(n, s)"), b = open('b', "SELECT * FROM (VALUES (1, 'x', 5), (2, 'Y', 6)) t(n, s, v)");
    const recipe = startWith([a, b]), at = lookupStage([a, b], recipe, { ...recipe.uses[0], how: 'columns', on: [{ left: 'n', right: 'n' }, { left: 's', right: 's' }], expect: 'many-to-one' });
    expect(readMatch(run(matchSql(at.stages, at.lookup, at.types))[0])).toMatchObject({ matched: 1, tidyMatched: 2, leftUntidy: 3 });
  });
});

describe('What each column holds', () => {
  it('counts missing and different values, and draws the range or the most common', () => {
    const x = open('x', "SELECT i AS n, CASE WHEN i < 10 THEN 'a''b' WHEN i < 15 THEN 'c' END AS t, DATE '2024-01-01' + CAST(i AS INTEGER) AS d, 7 AS one FROM range(24) t(i)"), select = stepSql([], 'src_x');
    const [r] = run(statsSql(select, x.columns, true));
    expect([r.n, r.a0, r.d0, r.a1, r.d1, r.d2, r.lo3, r.hi3].map(Number)).toEqual([24, 0, 24, 9, 2, 24, 7, 7]);
    const bars = run(barsSql(select, x.columns.map((c, i) => ({ ...c, lo: Number(r[`lo${i}`]), hi: Number(r[`hi${i}`]) })))).map((b) => ({ ...b, c: Number(b.c), b: Number(b.b), n: Number(b.n) }));
    expect(bars.filter((b) => b.c === 0).sort((a, b) => a.b - b.b).map((b) => b.n)).toEqual(Array(12).fill(2));
    expect(bars.filter((b) => b.c === 1).sort((a, b) => a.b - b.b)).toMatchObject([{ v: "a'b", n: 10 }, { v: 'c', n: 5 }]);
    expect(bars.filter((b) => b.c === 2).reduce((n, b) => n + b.n, 0)).toBe(24);
    expect(bars.filter((b) => b.c === 3)).toMatchObject([{ b: 0, n: 24 }]);
  });
});
