import { describe, expect, it } from 'vitest';
import { chooseOne, detailOf, stepDetail, tooNew, trendFacts, trendOf } from './kpis';

describe('how much a headline number says', () => {
  it('is what a person chose for it, then for all, then the model, then Standard', () => {
    const model = { a: 'detailed' as const };
    expect(detailOf('a', { all: 'compact', each: [{ kpi: 'a', as: 'standard' }] }, model)).toEqual({ as: 'standard', by: 'person' });
    expect(detailOf('b', { all: 'compact', each: [{ kpi: 'a', as: 'standard' }] }, model)).toEqual({ as: 'compact', by: 'all' });
    expect(detailOf('a', undefined, model)).toEqual({ as: 'detailed', by: 'model' });
    expect(detailOf('b', undefined, model)).toEqual({ as: 'standard', by: 'default' });
  });

  it('goes a step up or down and stops at the ends', () => {
    expect([stepDetail('compact', 1), stepDetail('standard', 1), stepDetail('detailed', 1), stepDetail('compact', -1)]).toEqual(['standard', 'detailed', null, null]);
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
