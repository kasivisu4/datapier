import { describe, expect, it } from 'vitest';
import { controlsFor, dateSpans, defaultControls, rangeAt, rangeEnds, rangeScale, spanOf, toggleValues, usable } from './filterControls';
import { describeFilter, filterCondition, FilterError } from './filter';
import type { FieldInfo } from './semantic';
import type { Brief } from './types';

const f = (name: string, type: FieldInfo['type'], distinct?: number): FieldInfo => ({ name, type, distinct });
const fields: Record<string, FieldInfo> = {
  paid: f('paid', 'flag', 2), grade: f('grade', 'category', 7), state: f('state', 'category', 50), rate: f('rate', 'number', 400),
  issued: f('issued', 'time', 36), note: f('note', 'id', 900), same: f('same', 'category', 1),
};
const role = (value: string | null) => ({ kind: 'role', value });
const brief = { order: ['a', 'b', 'c', 'd'], fields: { a: role('issued'), b: role('note'), c: role(null), d: role('grade') } } as unknown as Brief;

describe('the control a column gets', () => {
  it('follows its type and how many values it has', () => {
    expect(Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, controlsFor(v)[0] ?? null])))
      .toEqual({ paid: 'toggle', grade: 'chips', state: 'picker', rate: 'range', issued: 'dates', note: 'search', same: null });
    expect(controlsFor(f('city', 'category', 9000))).toEqual(['search']);
    expect(controlsFor(f('term', 'number', 3))).toEqual(['range', 'chips']);
  });

  it('keeps a choice that works on the column and replaces one that cannot', () => {
    expect(usable([{ column: 'state', as: 'search' }, { column: 'rate', as: 'toggle' }, { column: 'gone' }, { column: 'same' }, { column: 'state' }], fields))
      .toEqual([{ column: 'state', as: 'search' }, { column: 'rate', as: 'range' }]);
  });

  it('falls back to the columns the Brief uses, without text to search', () => {
    expect(defaultControls(brief, fields)).toEqual([{ column: 'issued', as: 'dates' }, { column: 'grade', as: 'chips' }]);
  });
});

describe('date spans', () => {
  it('end where the data ends', () => {
    expect(dateSpans('2012-01-01', '2015-03-31').map((s) => [s.label, s.min, s.max])).toEqual([
      ['Last month', '2015-03-01', undefined], ['Last 3 months', '2015-01-01', undefined], ['Last 12 months', '2014-04-01', undefined], ['2014', '2014-01-01', '2014-12-31'],
    ]);
  });

  it('count a monthly date as its whole month', () => {
    expect(dateSpans('2012-01-01', '2015-03-01', true).map((s) => s.min)).toEqual(['2015-03-01', '2015-01-01', '2014-04-01', '2014-01-01']);
  });

  it('leave out the ones that would keep everything', () => {
    expect(dateSpans('2015-01-01', '2015-02-28').map((s) => s.label)).toEqual(['Last month']);
    expect(dateSpans('2015-01-01', '2015-01-01')).toEqual([]);
  });

  it('are recognised in a filter', () => {
    const spans = dateSpans('2012-01-01', '2015-06-30');
    expect(spanOf({ field: 'issued', min: '2014-01-01', max: '2014-12-31' }, spans)?.label).toBe('2014');
    expect(spanOf({ field: 'issued', min: '2014-02-01' }, spans)).toBeUndefined();
  });
});

describe('ranges', () => {
  it('leave the far tail to the open ends', () => {
    const r = rangeScale({ min: 0, max: 9_000_000, low: 12_000, high: 250_000 }, true)!;
    expect(r).toEqual({ lo: 10_000, hi: 250_000, step: 5000 });
    expect(rangeEnds([r.lo, r.hi], r)).toBeNull();
    expect(rangeEnds([50_000, r.hi], r)).toEqual({ min: '50000' });
    expect(rangeAt({ field: 'income', min: 1, max: 100_000 }, r)).toEqual([10_000, 100_000]);
  });

  it('step in whole numbers for whole numbers, and need two values', () => {
    expect(rangeScale({ min: 0, max: 5, low: 0, high: 5 }, true)).toEqual({ lo: 0, hi: 5, step: 1 });
    expect(rangeScale({ min: 5.3, max: 26.1, low: 5.3, high: 26.1 }, false)).toEqual({ lo: 5, hi: 26.5, step: 0.5 });
    expect(rangeScale({ min: 3, max: 3, low: 3, high: 3 }, true)).toBeNull();
  });
});

describe('text and times in a filter', () => {
  const ctx = { brief, fields: { ...fields, at: { name: 'at', type: 'time' as const, clock: true as const } } };

  it('finds text whatever its capitals, with quotes kept as text', () => {
    expect(filterCondition({ field: 'note', contains: "O'Neil" }, ctx)).toBe(`contains(lower(CAST("note" AS VARCHAR)), lower('O''Neil'))`);
    expect(describeFilter({ field: 'note', contains: 'debt' }, 'Note')).toBe('Note: contains “debt”');
    expect(() => filterCondition({ field: 'rate', contains: '5' }, ctx)).toThrow(FilterError);
  });

  it('keeps the whole of the last day of a date with a clock', () => {
    expect(filterCondition({ field: 'at', max: '2014-12-31' }, ctx)).toBe(`CAST("at" AS DATE) <= CAST('2014-12-31' AS DATE)`);
  });
});

it('names yes and no however they are written', () => {
  expect(toggleValues(['0', '1'])).toEqual([{ value: '1', label: 'Yes' }, { value: '0', label: 'No' }]);
  expect(toggleValues(['60 months', '36 months']).map((v) => v.label)).toEqual(['36 months', '60 months']);
});
