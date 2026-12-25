import { describe, expect, it } from 'vitest';
import type { ChartSpec } from './chartSpec';
import type { Measure } from './pack';
import { semanticTypes } from './semantic';
import { columnsNamed, heldFilters, rankFilters, shownFilters, SUGGESTED, suggestedFilters, type SuggestionContext } from './suggestedFilters';
import type { Brief, ColumnProfile, DatasetProfile } from './types';

const col = (name: string, type: string, distinct: number, nullPct = 0): ColumnProfile => ({ name, type, distinct, nullPct });
const columns = [
  col('order_id', 'VARCHAR', 1000), col('customer_id', 'INTEGER', 400), col('note', 'VARCHAR', 700), col('same', 'VARCHAR', 1),
  col('price', 'DOUBLE', 600), col('discount', 'DOUBLE', 80), col('weight', 'DOUBLE', 500),
  col('plan', 'VARCHAR', 4), col('region', 'VARCHAR', 12), col('warehouse', 'VARCHAR', 9), col('gift', 'BOOLEAN', 2),
  col('ordered_on', 'DATE', 300), col('shipped_on', 'DATE', 300),
];
const profile = { rows: 1000, columns } as DatasetProfile;
const brief = {
  order: ['when', 'group', 'by'],
  fields: { when: { kind: 'role', label: 'Date', value: 'ordered_on' }, group: { kind: 'role', label: 'Territory', value: 'region' }, by: { kind: 'setting', label: 'Months by', value: 'when' } },
} as unknown as Brief;
const derived = [{ name: 'order_month', type: 'DATE', from: ['by'], meaning: '', grain: 'month' as const }];
const measures = [{ id: 'sales', label: 'Total price', sql: 'sum("price")', unit: 'number', uses: [] }] as unknown as Measure[];
const base: SuggestionContext = { brief, columns, rows: 1000, derived, measures, fields: semanticTypes(profile, derived, brief) };
const names = (more: Partial<SuggestionContext> = {}) => suggestedFilters({ ...base, ...more }).map((c) => c.column);
const points = (column: string, more: Partial<SuggestionContext> = {}) => rankFilters({ ...base, ...more }).find((s) => s.column === column)?.points ?? 0;
const chart = (spec: Partial<ChartSpec>) => ({ mark: 'bar', ...spec }) as ChartSpec;

describe('with only the data to go by', () => {
  it('suggests dates and groups people work with, each with its control', () => {
    expect(suggestedFilters(base)).toEqual([
      { column: 'ordered_on', as: 'dates' }, { column: 'region', as: 'picker' }, { column: 'plan', as: 'chips' }, { column: 'warehouse', as: 'picker' }, { column: 'gift', as: 'toggle' },
    ]);
  });
  it('never suggests an id, free text or a column with one value', () => {
    const ranked = rankFilters(base).map((s) => s.column);
    for (const c of ['order_id', 'customer_id', 'note', 'same']) expect(ranked).not.toContain(c);
  });
  it('thinks less of a column that is mostly empty', () => {
    const sparse = columns.map((c) => (c.name === 'plan' ? { ...c, nullPct: 90 } : c));
    expect(names({ columns: sparse })).not.toContain('plan');
  });
  it('gives the same list every time, and none for no data', () => {
    expect(names()).toEqual(names());
    expect(suggestedFilters({ ...base, columns: [], rows: 0, fields: {} })).toEqual([]);
  });
});

describe('with charts on the dashboard', () => {
  it('raises the column on an axis or in the color', () => {
    expect(names()[0]).not.toBe('warehouse');
    expect(names({ charts: [chart({ x: { field: 'warehouse' }, y: { field: 'weight', aggregate: 'mean' } })] })[0]).toBe('warehouse');
    expect(points('gift', { charts: [chart({ color: { field: 'gift' } })] })).toBeGreaterThan(points('gift'));
  });
  it('reads a role, a measure, a column the pack adds and a chart’s own filter', () => {
    const more = { charts: [chart({ x: { field: 'order_month' }, y: { measure: 'sales' }, color: { role: 'group' }, filter: [{ field: 'plan', keep: ['a'] }] })] };
    for (const c of ['ordered_on', 'price', 'region', 'plan']) expect(points(c, more), c).toBeGreaterThan(points(c));
    expect(points('weight', more)).toBe(points('weight'));
    // The axis says more than what a number is made of.
    expect(points('region', more) - points('region')).toBeGreaterThan(points('price', more) - points('price'));
  });
  it('counts the headline numbers and SQL written by hand', () => {
    expect(points('price', { kpis: [{ sql: 'sum("price")', uses: [] }] })).toBeGreaterThan(points('price'));
    expect(points('shipped_on', { queries: ['select shipped_on, count(*) from orders group by 1'] })).toBeGreaterThan(points('shipped_on'));
  });
  it('has no end to how much one column can take from many charts', () => {
    const many = Array.from({ length: 30 }, () => chart({ x: { field: 'gift' } }));
    expect(points('gift', { charts: many }) - points('gift')).toBeLessThanOrEqual(32);
  });
});

describe('with questions asked', () => {
  it('raises the column a question names, the latest the most', () => {
    expect(names()).not.toContain('discount');
    expect(names({ asked: [{ text: 'Do bigger discounts sell more?' }] })).toContain('discount');
    const both = { asked: [{ text: 'by warehouse?' }, { text: 'by plan?' }] };
    expect(points('warehouse', both) - points('warehouse')).toBeGreaterThan(points('plan', both) - points('plan'));
  });
  it('counts what the answer used, for less', () => {
    const used = points('weight', { asked: [{ text: 'Which is heaviest?', uses: ['weight'] }] }), named = points('weight', { asked: [{ text: 'What weight?' }] });
    expect(used).toBeGreaterThan(points('weight'));
    expect(named).toBeGreaterThan(used);
    expect(points('region', { asked: [{ text: 'Where?', uses: ['group'] }] })).toBeGreaterThan(points('region'));
  });
  it('offers text to search only when it is asked about', () => {
    expect(names({ asked: [{ text: 'what do the notes say' }] })).toContain('note');
    expect(names({ asked: [{ text: 'how many?', uses: ['note'] }] })).not.toContain('note');
  });
  it('knows a column by its name, the Brief’s word or its last word, and not a measure’s name', () => {
    const all = ['customer_segment', 'unit_price', 'region', 'net_total', 'gross_total'];
    expect(columnsNamed('Sales by customer segment', all, brief)).toEqual(['customer_segment']);
    expect(columnsNamed('which segments and territories?', all, brief)).toEqual(['customer_segment', 'region']);
    expect(columnsNamed('the total', all, brief)).toEqual([]);
    expect(columnsNamed('is the total price up?', all, brief, measures)).toEqual([]);
    expect(columnsNamed('regional managers', all, brief)).toEqual([]);
  });
});

describe('what stays in the list', () => {
  it('has at most five, and one more kind of date or range only when it matters', () => {
    expect(names()).toHaveLength(SUGGESTED);
    expect(names()).not.toContain('shipped_on');
    expect(names({ charts: [chart({ x: { field: 'shipped_on' } })], asked: [{ text: 'when was it shipped on' }] })).toContain('shipped_on');
  });
  it('keeps every column with a filter, by role or by name, in place of one without', () => {
    const list = names({ filters: [{ field: 'weight', min: 3 }, { role: 'group', keep: ['x'] }] });
    expect(list).toHaveLength(SUGGESTED);
    expect(list).toEqual(expect.arrayContaining(['weight', 'region']));
    const six = ['price', 'discount', 'weight', 'plan', 'warehouse', 'gift'];
    expect(names({ filters: six.map((field) => ({ field, missing: 'drop' as const })) }).sort()).toEqual([...six].sort());
  });
  it('does not move a column because it has a filter now', () => {
    expect(names({ filters: [{ field: 'plan', keep: ['a'] }] })).toEqual(names());
  });
  it('lets a model add to the ranking and name a control, not replace the charts', () => {
    const model = [{ column: 'price', as: 'range' as const }, { column: 'plan', as: 'picker' as const }];
    expect(points('price', { model })).toBeGreaterThan(points('price'));
    const list = suggestedFilters({ ...base, model, charts: [chart({ x: { field: 'warehouse' } })] });
    const at = (c: string) => list.findIndex((x) => x.column === c);
    expect(at('warehouse')).toBeGreaterThanOrEqual(0);
    expect(at('warehouse')).toBeLessThan(at('price'));
    expect(list.find((c) => c.column === 'plan')?.as).toBe('picker');
  });
  it('is what a person chose, whatever the charts and questions say', () => {
    const ctx = { ...base, charts: [chart({ x: { field: 'warehouse' } })], asked: [{ text: 'region?' }], filters: [{ field: 'plan', keep: ['a'] }] };
    expect(shownFilters({ rail: ['gift', 'note'], controls: [{ column: 'gift', as: 'chips' }] }, ctx)).toEqual([{ column: 'gift', as: 'chips' }, { column: 'note', as: 'picker' }]);
    expect(shownFilters({ rail: [] }, ctx)).toEqual([]);
    expect(shownFilters({}, ctx)).toEqual(suggestedFilters(ctx));
  });
  it('holds still while it is in use, adding only a new column with a filter', () => {
    const was = suggestedFilters(base), now = suggestedFilters({ ...base, charts: [chart({ x: { field: 'warehouse' } })] });
    expect(now).not.toEqual(was);
    expect(heldFilters(was, now, base)).toEqual(was);
    expect(heldFilters(was, now, { ...base, filters: [{ field: 'weight', min: 1 }] })).toEqual([...was, { column: 'weight', as: 'range' }]);
  });
});
