import { describe, expect, it } from 'vitest';
import { follow, silverColumns, startFrom, startWith, taken, takenBy, takenWords, type Recipe } from './combine';
import type { OpenSource } from './pipeline';

const open = (id: string, columns: Record<string, string>): OpenSource => ({ id, name: `${id}.csv`, rows: 3, steps: [], pulled: { from: 'file', at: '2026-12-28T10:00:00.000Z' }, columns: Object.entries(columns).map(([name, type]) => ({ name, type })) });
const y2023 = open('y2023', { id: 'BIGINT', region: 'VARCHAR', amount: 'DOUBLE' }), y2024 = open('y2024', { id: 'BIGINT', region: 'VARCHAR', amount: 'BIGINT', note: 'VARCHAR' });
const regions = open('regions', { Region: 'VARCHAR', manager: 'VARCHAR', note: 'VARCHAR' });
const all = [y2023, y2024, regions];

describe('Saying how sources go together', () => {
  it('starts with rows where the columns are the same, and else with a column both have', () => {
    expect(startWith(all)).toEqual({ from: 'y2023', grain: [], uses: [{ source: 'y2024', how: 'rows' }, { source: 'regions', how: 'columns', on: [{ left: 'region', right: 'Region' }], expect: 'many-to-one', both: 'leaveOut' }] });
    // Nothing in common: the person says which.
    expect(startWith([y2023, open('other', { a: 'BIGINT' })]).uses[0]).toMatchObject({ how: 'columns', on: [{ left: '', right: '' }] });
  });
  it('adds rows before it looks anything up, and starts again from what was combined', () => {
    const recipe: Recipe = { ...startWith(all), tag: 'year', grain: ['id'] }, { pipeline, sources } = follow(all, recipe);
    expect(pipeline.gold.steps.map((s) => s.op)).toEqual(['union', 'lookup']);
    expect(pipeline.gold.columns.map((c) => c.name)).toEqual(['id', 'region', 'amount', 'note', 'year', 'manager']);
    const again = startWith(sources, pipeline);
    expect(again).toEqual({ ...recipe, uses: [recipe.uses[0], { source: 'regions', how: 'columns', on: [{ left: 'region', right: 'Region' }], expect: 'many-to-one' }] });
    expect(follow(sources, again).pipeline).toEqual(pipeline);
  });
  it('leaves out or renames a column whose name is taken, as a step of its source', () => {
    const recipe = startWith(all), look = recipe.uses[1];
    expect(taken(all, recipe, look)).toEqual(['note']);
    expect(follow(all, recipe).sources[2].steps).toMatchObject([{ op: 'dropColumn', column: 'note' }]);
    const renamed = follow(all, { ...recipe, uses: [recipe.uses[0], { ...look, both: 'rename' } as never] });
    expect(silverColumns(renamed.sources[2]).map((c) => c.name)).toEqual(['Region', 'manager', 'note_regions']);
    expect(() => follow(all, { ...recipe, uses: [recipe.uses[0], { ...look, both: undefined } as never] })).toThrow('"note" is there already, from y2024.csv');
  });
  it('says Both have only when the table started with has the column too', () => {
    const recipe = startWith(all), look = recipe.uses[1];
    expect(takenWords(all, recipe.from, takenBy(all, recipe, look))).toEqual(['note is there already, from y2024.csv']);
    const extra = open('extra', { region: 'VARCHAR', amount: 'DOUBLE', manager: 'VARCHAR' }), both = startWith([y2023, extra]);
    expect(takenWords([y2023, extra], both.from, takenBy([y2023, extra], both, both.uses[0]))).toEqual(['Both have amount']);
  });
  it('keeps a source that was left out when another is started with', () => {
    const recipe: Recipe = { ...startWith(all), uses: [{ source: 'y2024', how: 'rows' }, { source: 'regions', how: 'leave' }] };
    expect(startFrom(all, recipe, 'y2024').uses.find((u) => u.source === 'regions')).toEqual({ source: 'regions', how: 'leave' });
    expect(startFrom(all, recipe, 'y2024').from).toBe('y2024');
  });
  it('asks for something to do, and leaves out what is left', () => {
    expect(() => follow(all, { from: 'y2023', grain: [], uses: [{ source: 'y2024', how: 'leave' }] })).toThrow('Say what to do with another source');
    const one = follow(all, { from: 'y2023', grain: [], uses: [{ source: 'y2024', how: 'rows' }, { source: 'regions', how: 'leave' }] });
    expect(one.pipeline.sources.map((s) => s.id)).toEqual(['y2023', 'y2024']);
    expect(one.sources).toEqual(all);
  });
});
