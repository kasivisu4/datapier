import { describe, expect, it } from 'vitest';
import { agesOn, csvOf, evenSeries, limitsOf, pointLines } from './forecast';

const month = (m: string, value: number | null, day = '28') => ({ month: `${m}-01`, value, last: `${m}-${day}` });

describe('The past, as an even series', () => {
  it('leaves out a last month that stops early, and says so', () => {
    const s = evenSeries([month('2025-01', 1), month('2025-02', 2), month('2025-03', 3), month('2025-04', 1, '09')], true);
    expect(s.values).toEqual([1, 2, 3]);
    expect(s.leftOut).toBe('2025-04');
    expect([s.next(1), s.next(9)]).toEqual(['2025-04', '2025-12']);
  });
  it('keeps the last month when every date is a month\'s first day', () => {
    const s = evenSeries(['2025-01', '2025-02', '2025-03', '2025-04'].map((m) => month(m, 1, '01')), true);
    expect(s.values).toHaveLength(4);
    expect(s.leftOut).toBeUndefined();
  });
  it('reads quarters and years from the gaps between months', () => {
    const q = evenSeries(['2024-01', '2024-04', '2024-07', '2024-10'].map((m) => month(m, 1, '01')), false);
    expect([q.step, q.season, q.next(1)]).toEqual([3, 4, '2025-01']);
    const y = evenSeries(['2021-01', '2022-01', '2024-01'].map((m) => month(m, 1, '01')), true);
    expect([y.step, y.season, y.next(1)]).toEqual([12, 1, '2025-01']);
  });
  it('fills a month without rows with 0 for a sum, and leaves it unknown for an average', () => {
    const rows = [month('2025-01', 5), month('2025-02', 6), month('2025-04', 7)];
    expect(evenSeries(rows, true).values).toEqual([5, 6, 0, 7]);
    expect(evenSeries(rows, false).values).toEqual([5, 6, null, 7]);
  });
  it('has nothing to say about nothing', () => expect(evenSeries([], true).values).toEqual([]));
});

it('ages are counted in months from the middle of each month', () => {
  const [old, fresh] = agesOn('2025-10-15', ['2024-10-01', '2025-10-01']);
  expect(old).toBeCloseTo(12, 1);
  expect(fresh).toBe(0);
});

it('a forecast can\'t go where the past never could', () => {
  expect(limitsOf([1, 2], false)).toEqual({ lower: 0 });
  expect(limitsOf([1, 2], true)).toEqual({ lower: 0, upper: 100 });
  expect(limitsOf([-1, 2], false)).toEqual({});
});

it('sends numbers only, and gives back each prediction with its range', () => {
  expect(csvOf([[1.5, 2], [null, 3]])).toBe('1.5,2\n\\N,3\n');
  expect(pointLines([{ x: '2025-01', actual: 1 }, { x: '2025-02', predicted: 4.2, low: 4, high: 4.4 }], true)).toEqual(['2025-02: 4.2% (4.0% to 4.4%)']);
});
