import { describe, expect, it } from 'vitest';
import { rangeOf, axis, logTicks, powerTicks } from './axes';
import { tick } from '../core/number';

describe('Axes', () => {
  it('puts log ticks at powers of ten, from zero to the first power at or above the maximum', () => {
    expect(logTicks(1100, 400)).toEqual({ domain: [0, 10000], ticks: [0, 1, 10, 100, 1000, 10000] });
  });

  it('reaches below zero on a log axis when the values do', () => {
    expect(logTicks(8, 220, -4)).toEqual({ domain: [-10, 10], ticks: [-10, -1, 0, 1, 10] });
    expect(logTicks(101, 600, -29)).toEqual({ domain: [-100, 1000], ticks: [-100, -10, -1, 0, 1, 10, 100, 1000] });
    const short = logTicks(5e8, 200, -5e8).ticks;
    expect(short).toContain(0);
    expect(short.length).toBeLessThanOrEqual(Math.floor(200 / 28));
  });

  it('thins log ticks evenly on a short axis, keeping zero and the top', () => {
    const { ticks } = logTicks(5e8, 120);
    expect(ticks[0]).toBe(0);
    expect(ticks.at(-1)).toBe(1e9);
    expect(ticks.length).toBeLessThanOrEqual(Math.floor(120 / 28));
  });

  it('never gives a log axis ticks it cannot place', () => {
    const o = axis('y', { kind: 'count', scale: { type: 'log' }, max: 1100, length: 300 });
    const [, top] = o.yDomain as number[];
    expect((o.yTicks as number[]).every((t) => t <= top)).toBe(true);
    expect(o).toMatchObject({ yScale: 'symlog' });
    expect(o.yTickFormat).toBeUndefined();
  });

  it('gives values a few round ticks, leaves dates to Plot, and shortens big numbers', () => {
    expect(axis('x', { kind: 'quantity', max: 2.5e6, length: 600 })).toEqual({ xTickFormat: '~s', xTicks: 6 });
    expect(axis('x', { kind: 'quantity', max: 180000, length: 600 })).toEqual({ xTicks: 6 });
    expect(axis('x', { kind: 'quantity', max: 500, length: 600 })).toEqual({ xTicks: 6 });
    expect(axis('x', { kind: 'time', length: 600 })).toEqual({});
  });

  it('names no SI prefix nobody knows, and starts a log axis near huge values', () => {
    expect(axis('x', { kind: 'quantity', max: 5e26, length: 340 })).toEqual({ xTickFormat: '~e', xTicks: 4 });
    const o = axis('x', { kind: 'quantity', scale: { type: 'log' }, max: 5e26, low: 6e23, length: 340 });
    expect(o).toMatchObject({ xScale: 'symlog', xConstant: 1e23, xDomain: [0, 1e27], xTickFormat: '~e' });
    expect(o.xTicks).toEqual([0, 1e23, 1e24, 1e25, 1e26, 1e27]);
    // A value near 1 keeps the axis counting from 1.
    expect(axis('y', { kind: 'quantity', scale: { type: 'log' }, max: 5e26, low: 40, length: 340 }).yConstant).toBeUndefined();
  });

  it('gives a true log axis whole powers around its values', () => {
    expect(powerTicks(40, 50000, 480)).toEqual({ domain: [10, 100000], ticks: [10, 100, 1000, 10000, 100000] });
  });

  it('gives small counts whole-number ticks', () => {
    expect(axis('y', { kind: 'count', max: 4, length: 200 })).toEqual({ yTicks: 4 });
  });

  it('draws category axes with names only', () => {
    expect(axis('y', { kind: 'category', length: 400, label: null })).toEqual({ yLabel: null, yTickSize: 0, yTickPadding: 6 });
    expect(axis('x', { kind: 'category', length: 400, hide: true })).toEqual({ xAxis: null });
  });
});

describe('An axis whose values are all the same', () => {
  // Plot can't spread [0, 0]: it writes "0.000000" halfway up, draws a line there, and a bar of zero fills the plot.
  it('puts zero at the bottom, with one tick, when every value is zero', () => {
    for (const kind of ['quantity', 'count'] as const) {
      expect(axis('y', { kind, min: 0, max: 0, length: 200 })).toMatchObject({ yDomain: [0, 1], yTicks: [0], yTickFormat: '~s' });
    }
    // The format dressAxes gives '~s' writes the one tick plainly.
    expect(tick(0)).toBe('0');
    expect(axis('x', { kind: 'quantity', min: 0, max: 0, fits: true, length: 300 })).toMatchObject({ xDomain: [0, 1], xTicks: [0] });
  });
  it('centres one value that isn\'t zero on an axis that fits the data', () => {
    expect(axis('x', { kind: 'quantity', min: 4, max: 4, fits: true, length: 300 })).toMatchObject({ xDomain: [2, 6], xTicks: [4] });
    expect(axis('x', { kind: 'quantity', min: -4, max: -4, fits: true, length: 300 })).toMatchObject({ xDomain: [-6, -2], xTicks: [-4] });
  });
  it('leaves an axis that reaches zero alone: bars of one length are fine', () => {
    expect(axis('y', { kind: 'quantity', min: 4, max: 4, length: 200 }).yDomain).toBeUndefined();
  });
  it('leaves an end chosen by hand alone', () => {
    expect(axis('y', { kind: 'quantity', min: 0, max: 0, scale: { max: 10 }, length: 200 }).yDomain).toEqual([0, 10]);
  });
  it('gives a log axis of zeros the same flat floor', () => {
    expect(axis('y', { kind: 'quantity', min: 0, max: 0, scale: { type: 'log' }, length: 200 })).toMatchObject({ yDomain: [0, 1], yTicks: [0] });
  });
});

describe('A range chosen by hand', () => {
  it('keeps the end you chose and rounds the one from the data outwards', () => {
    expect(rangeOf({ scale: { max: 20 }, min: 3, max: 13 })).toEqual([0, 20]);
    expect(rangeOf({ scale: { min: 2 }, fits: true, min: 3, max: 13.4 })).toEqual([2, 15]);
    expect(rangeOf({ scale: { max: 20 }, fits: true, min: 3.2, max: 13 })).toEqual([0, 20]);
    expect(rangeOf({ scale: { min: -3, max: 7 } })).toEqual([-3, 7]);
    expect(rangeOf({ scale: { type: 'log' }, min: 1, max: 2 })).toBeUndefined();
  });
  it('is still a range when the data lies past it', () => {
    for (const scale of [{ min: 50 }, { max: -50 }]) { const [a, b] = rangeOf({ scale, min: 3, max: 13 })!; expect(a).toBeLessThan(b); }
  });
  it('makes a true log axis where zero is not on it, marked at powers of ten inside it', () => {
    expect(axis('y', { kind: 'quantity', scale: { type: 'log', min: 5, max: 5000 }, max: 900, length: 300 })).toMatchObject({ yScale: 'log', yDomain: [5, 5000], yTicks: [10, 100, 1000] });
    expect(axis('x', { kind: 'quantity', scale: { type: 'sqrt' }, max: 900, length: 300 })).toMatchObject({ xScale: 'sqrt' });
  });
});
