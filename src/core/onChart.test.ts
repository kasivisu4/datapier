// Words placed on a chart: what may be written, and when they show.
import { describe, expect, it } from 'vitest';
import { compile } from '../spec/compile';
import { emptyBrief } from './brief';
import { notesThatFit } from './chartEdit';
import { besideOthers, emptyCorner } from './onChart';
import { drawnSpec, type ChartSpec, type Note } from './chartSpec';

const words = (text: string): Note => ({ kind: 'text', text, x: 100, y: 0 });
const ctx = { brief: emptyBrief(), measures: [{ id: 'rows', label: 'Rows', sql: 'count(*)', unit: 'count' as const, additive: true, uses: [] }], fields: {}, view: 'data' };
const bars: ChartSpec = { mark: 'bar', x: { field: 'region' }, y: { measure: 'rows' } };
const line: ChartSpec = { mark: 'line', x: { field: 'day' }, y: { measure: 'rows' } };
const bins: ChartSpec = { mark: 'histogram', x: { field: 'price' } };

describe('Words on a chart', () => {
  it('go on every chart with a plot, and change nothing it asks the data', () => {
    for (const spec of [bars, line, bins]) {
      const plain = compile(spec, ctx), out = compile({ ...spec, notes: [words('Prices rose here')] }, ctx);
      expect(out).toMatchObject({ ok: true, shape: { notes: { callouts: [], lines: [] } } });
      if (plain.ok && out.ok) { const { notes: _, ...shape } = out.shape; expect(shape).toEqual(plain.shape); }
    }
  });
  it('hold no numbers, and are short', () => {
    expect(compile({ ...bars, notes: [words('Up 20%')] }, ctx)).toMatchObject({ ok: false, error: expect.stringContaining("can't contain numbers") });
    expect(compile({ ...bars, notes: [words('a'.repeat(121))] }, ctx)).toMatchObject({ ok: false, error: expect.stringContaining('at most 120') });
  });
  it('stay when the kind of chart changes, but not where there is no plot', () => {
    const notes = [words('Prices rose here')];
    for (const spec of [bars, line, bins]) expect(notesThatFit({ ...spec, notes })).toEqual(notes);
    expect(notesThatFit({ mark: 'number', y: { measure: 'rows' }, notes })).toEqual([]);
  });
  it('wait while the chart is zoomed in: they were written about all of it', () => {
    const zoomed: ChartSpec = { ...line, notes: [words('Prices rose here')], drill: [{ at: 'x', channel: { field: 'day', time: 'month' }, min: '2024-01-01', max: '2025-01-01' }] };
    expect(drawnSpec(zoomed).notes).toBeUndefined();
  });
  it('start in the corner with the least drawn in it, and not on each other', () => {
    expect(emptyCorner(true)).toEqual({ x: 100, y: 100 });
    expect(emptyCorner(false, [1, 2, null, 9])).toEqual({ x: 0, y: 0 });
    expect(emptyCorner(false, [9, 2, 1])).toEqual({ x: 100, y: 0 });
    expect(emptyCorner(false)).toEqual({ x: 100, y: 0 });
    expect(besideOthers({ x: 100, y: 0 }, [{ x: 100, y: 0 }, { x: 100, y: 20 }])).toEqual({ x: 100, y: 40 });
    expect(besideOthers({ x: 100, y: 100 }, [{ x: 100, y: 100 }])).toEqual({ x: 100, y: 80 });
  });
});
