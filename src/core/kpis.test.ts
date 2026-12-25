import { describe, expect, it } from 'vitest';
import { chooseOne, detailOf, settledKpis, stepDetail, tooNew, trendFacts, trendOf } from './kpis';

describe('how much a headline number says', () => {
  it('is what a person chose for it, then for all, then the model, then Compact', () => {
    const model = { a: 'detailed' as const };
    expect(detailOf('a', { all: 'detailed', each: [{ kpi: 'a', as: 'compact' }] }, model)).toEqual({ as: 'compact', by: 'person' });
    expect(detailOf('b', { all: 'detailed', each: [{ kpi: 'a', as: 'compact' }] }, model)).toEqual({ as: 'detailed', by: 'all' });
    expect(detailOf('a', undefined, model)).toEqual({ as: 'detailed', by: 'model' });
    expect(detailOf('b', undefined, model)).toEqual({ as: 'compact', by: 'default' });
  });

  it('reads the old Standard, in a saved dashboard, as Compact', () => {
    const saved = JSON.parse('{"all":"standard","each":[{"kpi":"a","as":"standard"}]}');
    expect(detailOf('a', saved, null)).toEqual({ as: 'compact', by: 'person' });
    expect(detailOf('b', saved, null)).toEqual({ as: 'compact', by: 'all' });
  });

  it('goes a step up or down and stops at the ends', () => {
    expect([stepDetail('compact', 1), stepDetail('detailed', -1), stepDetail('detailed', 1), stepDetail('compact', -1)]).toEqual(['detailed', 'compact', null, null]);
  });

  it('is handed back without a trace', () => {
    const one = chooseOne(undefined, 'a', 'compact');
    expect(one).toEqual({ each: [{ kpi: 'a', as: 'compact' }] });
    expect(chooseOne(chooseOne(one, 'a', 'detailed'), 'a', null)).toEqual({});
    expect(chooseOne({ all: 'compact', ...one }, 'a', null)).toEqual({ all: 'compact' });
  });
});

describe('months too new to judge', () => {
  it('are those whose last rows have not had the time', () => {
    // Rows of May 31 have had four months by Oct 1; rows of June 30 have not by Oct 12.
    expect(['2025-04', '2025-05', '2025-06', '2025-09'].map((m) => tooNew(m, '2025-10-12', 4))).toEqual([false, false, true, true]);
    expect(tooNew('2025-05', '2025-09-30', 4)).toBe(true);
    expect(tooNew('2024-10', '2025-02-01', 3)).toBe(false);
  });

  it('are left out of the highest and lowest', () => {
    const rows = [['2025-03', 5], ['2025-04', 6], ['2025-05', 4], ['2025-06', 1], ['2025-07', null]].map(([month, value]) => ({ month: String(month), value }));
    const points = trendOf(rows, '2025-10-12', 4);
    expect(points.map((p) => p.open)).toEqual([false, false, false, true]);
    expect(trendFacts(points)).toMatchObject({ high: { value: 6 }, low: { value: 4 }, last: { month: '2025-05' } });
    expect(trendFacts(trendOf(rows.slice(0, 2), null))).toBeNull();
    // Something that doesn't take time has no open months.
    expect(trendOf(rows, '2025-10-12').some((p) => p.open)).toBe(false);
  });

  it('include one that is not over yet, whatever the number', () => {
    const rows = [{ month: '2025-09', value: 9 }, { month: '2025-10', value: 3 }];
    expect(trendOf(rows, '2025-10-12').map((p) => p.open)).toEqual([false, true]);
    expect(trendOf(rows, '2025-10-31').map((p) => p.open)).toEqual([false, false]);
    expect(trendOf(rows, '2025-10-31 08:00:00').map((p) => p.open)).toEqual([false, false]);
  });
});

describe('headline numbers while a filter changes', () => {
  const all = 'v', key = 'k';
  const unfiltered = { view: all, key, row: { n: 100 }, says: [] };
  const only2024 = { view: 'v_f1', key, row: { n: 30 }, says: ['Date: 2024-01-01 to 2024-12-31'] };

  it('keep the old numbers with their old words until the new ones come, never new words over old numbers', () => {
    expect(settledKpis(unfiltered, { view: 'v_f1', key }, all)).toEqual({ row: { n: 100 }, says: [], filtered: false, pending: true });
    expect(settledKpis(only2024, { view: 'v_f1', key }, all)).toEqual({ row: { n: 30 }, says: only2024.says, filtered: true, pending: false });
  });

  it('keep the filtered numbers and their words after Clear all, until every row is read', () => {
    expect(settledKpis(only2024, { view: all, key }, all)).toEqual({ row: { n: 30 }, says: only2024.says, filtered: true, pending: true });
    expect(settledKpis(unfiltered, { view: all, key }, all)).toEqual({ row: { n: 100 }, says: [], filtered: false, pending: false });
  });

  it('show nothing from a reading of other numbers', () => {
    expect(settledKpis({ ...unfiltered, key: 'other' }, { view: all, key }, all)).toMatchObject({ row: null, pending: true });
    expect(settledKpis(null, { view: all, key }, all)).toMatchObject({ row: null, says: [], pending: true });
  });
});
