import { describe, expect, it } from 'vitest';
import { keepUp, largest, startWith, type Use } from './combine';
import { addedWords, fixesFor, lookupStage, matchedWords, percent, stepSql, troubleSql, verdictOf, type Match } from './inspect';
import type { OpenSource } from './pipeline';

const open = (id: string, rows: number, columns: Record<string, string>): OpenSource => ({ id, name: `${id}.csv`, rows, steps: [], pulled: { from: 'file', at: '2026-12-28T10:00:00.000Z' }, columns: Object.entries(columns).map(([name, type]) => ({ name, type })) });
const branches = open('branches', 4, { branch: 'VARCHAR', region: 'VARCHAR', opened: 'DATE' }), sales = open('sales', 400, { id: 'BIGINT', branch: 'VARCHAR', amount: 'DOUBLE' });
const match = (m: Partial<Match>): Match => ({ total: 100, rows: 100, matched: 100, tidyMatched: 100, leftUntidy: 0, rightUntidy: 0, keys: 4, twice: 0, more: 0, most: 1, extra: 0, joined: 100, leftRepeated: 4, ...m });

describe('The first table', () => {
  it('is the one with the most rows, wherever it was dropped, and the first of two as large', () => {
    expect(startWith([branches, sales]).from).toBe('sales');
    expect(largest([branches, { ...sales, rows: 4 }]).id).toBe('branches');
  });
  it('is the one it is made of now, once it was combined', () => {
    expect(startWith([branches, sales], undefined, 'branches').from).toBe('branches');
  });
});

describe('A choice someone made', () => {
  const recipe = startWith([branches, sales]);
  it('stays when a source is cleaned or added, and lets go of one that was closed', () => {
    const mine = { ...recipe, grain: ['id'], uses: [{ ...recipe.uses[0], expect: 'one-to-one' } as Use] };
    const more = keepUp(mine, [branches, sales, open('notes', 9, { id: 'BIGINT', note: 'VARCHAR' })]);
    expect(more.uses).toMatchObject([{ source: 'branches', expect: 'one-to-one' }, { source: 'notes', how: 'columns', on: [{ left: 'id', right: 'id' }] }]);
    expect(more.grain).toEqual(['id']);
    expect(keepUp(more, [branches, sales]).uses).toEqual(mine.uses);
    expect(keepUp(mine, [branches, open('other', 2, { a: 'DATE' })]).from).toBe('branches');
  });
  it('asks again for a column that is gone', () => {
    const renamed = { ...branches, steps: [{ id: 's', by: 'user' as const, reason: '', op: 'rename' as const, column: 'branch', to: 'code' }] };
    expect(keepUp(recipe, [renamed, sales]).uses[0]).toMatchObject({ on: [{ left: 'branch', right: '' }] });
  });
});

describe('Looking into a pipeline', () => {
  const recipe = startWith([branches, sales]);
  it('reads the steps a table needs, and no other', () => {
    const at = lookupStage([branches, { ...sales, steps: [{ id: 's', by: 'user', reason: '', op: 'dropColumn', column: 'amount' }] }], recipe, recipe.uses[0])!;
    expect(stepSql(at.stages, 'slv_sales_1', { src_sales: 'raw' })).toMatch(/^WITH "src_sales" AS \(SELECT \* FROM "raw"\),\n"slv_sales_1" AS/);
    expect(stepSql(at.stages, 'src_branches')).toBe('SELECT * FROM "src_branches"');
    expect(troubleSql(at.stages, at.lookup, 'repeated')).not.toContain('sales');
  });
  it('waits for a key', () => {
    expect(lookupStage([branches, sales], recipe, { source: 'branches', how: 'columns', on: [{ left: '', right: 'branch' }], expect: 'many-to-one' })).toBeNull();
  });
});

describe('What a match comes to', () => {
  it('works the rows out from the ones that were tried', () => {
    expect(verdictOf(match({ total: 1000, rows: 100, matched: 80, joined: 120, twice: 1, more: 1 }))).toMatchObject({ pct: 80, sampled: true, repeated: 2, unmatched: 20, after: 1200 });
    expect([0, 0.2, 50.4, 99.6, 100].map(percent)).toEqual(['0%', '0.2%', '50.4%', '99.6%', '100%']);
  });
  it('says the rows a repeated key would add, and the match as a rate of the rows tried', () => {
    const fan = match({ total: 200, rows: 200, matched: 200, joined: 214, twice: 3, extra: 3, keys: 10 });
    expect(verdictOf(fan)).toMatchObject({ added: 14, after: 214, repeated: 3 });
    expect(addedWords(fan)).toBe('+14 rows → 214');
    expect(matchedWords(match({ total: 200, rows: 200, matched: 176, joined: 176 }))).toBe('88.0% · 176/200 matched');
  });
  it('offers a step for what is wrong, on the side that needs it, and only once', () => {
    const recipe = startWith([branches, sales]), use = recipe.uses[0], given = (m: Partial<Match>, list = [branches, sales]) => fixesFor(list, recipe, use, match(m));
    expect(given({})).toEqual([]);
    expect(given({ matched: 60 , tidyMatched: 60 })).toEqual([]);
    const [tidy] = given({ matched: 60, tidyMatched: 100, rightUntidy: 1 });
    expect(tidy).toMatchObject({ label: 'Trim & uppercase', steps: [{ source: 'branches', step: { op: 'sql' } }] });
    expect(given({ matched: 60, tidyMatched: 100, rightUntidy: 1 }, [{ ...branches, steps: [{ ...tidy.steps[0].step, id: 'x', by: 'user', reason: '' } as never] }, sales])).toEqual([]);
    expect(given({ matched: 60, tidyMatched: 100, leftUntidy: 3, rightUntidy: 1 })[0].steps.map((s) => s.source)).toEqual(['sales', 'branches']);
    // The latest by a date, when there is one.
    expect(given({ twice: 1, extra: 1 })).toMatchObject([{ label: 'Keep 1 row per key', steps: [{ source: 'branches', step: { op: 'dedupe', key: ['branch'], keepLatestBy: 'opened' } }] }]);
  });
});
