import { describe, expect, it } from 'vitest';
import { axis, logTicks } from './axes';

describe('Axes', () => {
  it('puts log ticks at powers of ten, from zero to the first power at or above the maximum', () => {
    expect(logTicks(1100, 400)).toEqual({ domain: [0, 10000], ticks: [0, 1, 10, 100, 1000, 10000] });
  });

  it('thins log ticks evenly on a short axis, keeping zero and the top', () => {
    const { ticks } = logTicks(5e8, 120);
    expect(ticks[0]).toBe(0);
    expect(ticks.at(-1)).toBe(1e9);
    expect(ticks.length).toBeLessThanOrEqual(Math.floor(120 / 28));
  });

  it('never gives a log axis ticks it cannot place', () => {
    const o = axis('y', { kind: 'count', log: true, max: 1100, length: 300 });
    const [, top] = o.yDomain as number[];
    expect((o.yTicks as number[]).every((t) => t <= top)).toBe(true);
    expect(o).toMatchObject({ yScale: 'symlog' });
    expect(o.yTickFormat).toBeUndefined();
  });

  it('leaves linear and time ticks to Plot, but shortens big numbers', () => {
    expect(axis('x', { kind: 'quantity', max: 2.5e6, length: 600 })).toEqual({ xTickFormat: '~s' });
    expect(axis('x', { kind: 'quantity', max: 180000, length: 600 })).toEqual({});
    expect(axis('x', { kind: 'quantity', max: 500, length: 600 })).toEqual({});
    expect(axis('x', { kind: 'time', length: 600 })).toEqual({});
  });

  it('gives small counts whole-number ticks', () => {
    expect(axis('y', { kind: 'count', max: 4, length: 200 })).toEqual({ yTicks: 4 });
  });

  it('draws category axes with names only', () => {
    expect(axis('y', { kind: 'category', length: 400, label: null })).toEqual({ yLabel: null, yTickSize: 0, yTickPadding: 6 });
    expect(axis('x', { kind: 'category', length: 400, hide: true })).toEqual({ xAxis: null });
  });
});
