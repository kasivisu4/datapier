import { describe, expect, it, vi } from 'vitest';
vi.mock('./Charts', () => ({ dashboardFilter: { clauses: [] } }));
import { between, numberMarks, rangeOf, steadyRange } from './smooth';

describe('an axis while a selection filters a chart', () => {
  it('stays put while the values fit and fill enough of it', () => {
    expect(steadyRange([0, 100], [0, 90])).toEqual([0, 100]);
    expect(steadyRange([0, 100], [0, 40])).toEqual([0, 100]);
  });
  it('rescales with room to spare when they outgrow it or become hard to see', () => {
    expect(steadyRange([0, 100], [0, 120])).toEqual([0, 150]);
    expect(steadyRange([0, 100], [0, 20])).toEqual([0, 25]);
    expect(steadyRange([-10, 100], [-20, 40])).toEqual([-25, 50]);
  });
  it('keeps the axis when nothing is left to show', () => {
    expect(steadyRange([0, 100], [0, 0])).toEqual([0, 100]);
  });
});

describe('the range of what is drawn', () => {
  const ch = (channel: string, as: string) => ({ channel, as, field: as });
  it('adds up the colors stacked on a bar', () => {
    const bars = { type: 'barY', channels: [ch('x', 'c'), ch('y', 'v'), ch('fill', 'g')], data: { columns: { c: ['a', 'a', 'b'], v: [3, 4, 5], g: ['m', 'n', 'm'] } } };
    expect(rangeOf([bars], 'y', true)).toEqual([0, 7]);
    expect(rangeOf([{ ...bars, channels: bars.channels.slice(0, 2) }], 'y', true)).toEqual([0, 5]);
  });
  it('includes the average line and leaves out missing values', () => {
    const line = { type: 'lineY', channels: [ch('x', 'd'), ch('y', 'v')], data: { columns: { d: [1, 2], v: [3, null] } } };
    const rule = { type: 'ruleY', channels: [ch('y', 'v')], data: { columns: { v: [9] } } };
    expect(rangeOf([line, rule], 'y', false)).toEqual([3, 9]);
    expect(rangeOf([{ type: 'lineY', channels: [] }], 'y', false)).toBeNull();
  });
});

describe('moving curves and areas', () => {
  it('walks between two shapes built alike, and only those', () => {
    const at = between('M0,10C1,10 2,8.5 3,-4L3,20Z', 'M0,20C1,0 2,8.5 3,6L3,20Z')!;
    expect(at(0)).toBe('M0,10C1,10 2,8.5 3,-4L3,20Z');
    expect(at(0.5)).toBe('M0,15C1,5 2,8.5 3,1L3,20Z');
    expect(between('M0,1L1,2Z', 'M0,1L1,2L2,3Z')).toBeNull();
  });
});
