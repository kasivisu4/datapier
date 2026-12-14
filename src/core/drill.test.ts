import { describe, expect, it } from 'vitest';
import { applyPatch, drawnSpec, type ChartSpec } from './chartSpec';
import { drillWhere, endsZoom, partName, zoomable, zoomsOf, zoomStep } from './drill';
import { andWhere } from './filter';
import { nextOf, periodLabels, periodName, startOf } from './period';
import type { EditContext } from './chartEdit';

const ctx: EditContext = {
  brief: { pack: 'generic', order: ['date'], fields: { date: { id: 'date', kind: 'role', value: 'Day' } } } as never,
  measures: [],
  fields: { Day: { name: 'Day', type: 'time' }, Price: { name: 'Price', type: 'number' }, Shop: { name: 'Shop', type: 'category' } } as never,
};
const bars = (time?: 'year' | 'month' | 'day'): ChartSpec => ({ mark: 'bar', x: { role: 'date', ...(time ? { time } : {}), sort: 'label' }, y: { field: 'Price', aggregate: 'sum' } });
const at = (s: string) => new Date(`${s}T00:00:00Z`);

describe('zooming in', () => {
  it('goes from a year to months to days, and stops there', () => {
    const year = zoomStep(bars('year'), { min: '2014-01-01', max: '2015-01-01' }, ctx)!;
    expect(year.channel).toMatchObject({ role: 'date', time: 'month' });
    const one = applyPatch(bars('year'), { drill: [year] });
    const month = zoomStep(one, { min: '2014-06-01', max: '2014-07-01' }, ctx)!;
    expect(month.channel).toMatchObject({ time: 'day' });
    const two = applyPatch(one, { drill: [year, month] });
    expect(drillWhere(two, ctx)).toBe(`"Day" >= DATE '2014-06-01' AND "Day" < DATE '2014-07-01'`);
    expect(zoomStep(two, { min: '2014-06-02', max: '2014-06-03' }, ctx)).toBeNull();
    // Some days of the month are still a closer look.
    expect(zoomStep(two, { min: '2014-06-02', max: '2014-06-09' }, ctx)?.channel.time).toBe('day');
  });
  it('never draws more bars than fit', () => {
    expect(zoomStep(bars('month'), { min: '2014-01-01', max: '2015-01-01' }, ctx)?.channel.time).toBe('week');
    expect(zoomStep({ ...bars('month'), mark: 'line' }, { min: '2014-01-01', max: '2015-01-01' }, ctx)?.channel.time).toBe('day');
    expect(zoomStep(bars('month'), { min: '2014-01-01', max: '2020-01-01' }, ctx)?.channel.time).toBe('month');
  });
  it('cuts a range of a histogram finer, and leaves other charts alone', () => {
    const h: ChartSpec = { mark: 'histogram', x: { field: 'Price', bin: 50 } };
    const step = zoomStep(h, { min: 70, max: 80 }, ctx)!;
    expect(drillWhere(applyPatch(h, { drill: [step] }), ctx)).toBe('"Price" >= 70 AND "Price" < 80');
    expect(zoomStep(h, { min: 80, max: 80 }, ctx)).toBeNull();
    expect(zoomable({ mark: 'bar', x: { field: 'Shop' }, y: { field: 'Price', aggregate: 'sum' } }, ctx)).toBeNull();
    expect(zoomable({ ...bars('month'), mark: 'table' }, ctx)).toBeNull();
  });
  it('keeps the order, hides notes made for the whole chart, and brings both back', () => {
    const spec: ChartSpec = { ...bars('month'), notes: [{ kind: 'line', value: 900, label: 'Goal' }, { kind: 'line', value: 'overall', label: 'Usual' }, { kind: 'highlight', top: 3 }, { kind: 'callout', category: '2014-06-01', text: 'Sale' }] };
    const zoomed = applyPatch(spec, { drill: [zoomStep(spec, { min: '2014-06-01', max: '2014-07-01' }, ctx)!] });
    expect(drawnSpec(zoomed).x).toEqual({ role: 'date', time: 'day', sort: 'label' });
    expect(drawnSpec(zoomed).notes?.map((n) => n.kind)).toEqual(['line', 'highlight']);
    expect(drawnSpec(applyPatch(zoomed, { drill: null }))).toEqual(applyPatch(spec, {}));
  });
  it('ends when the chart is about something else, not when only its look changes', () => {
    const spec = applyPatch(bars('month'), { drill: [zoomStep(bars('month'), { min: '2014-06-01', max: '2014-07-01' }, ctx)!] });
    expect(endsZoom(spec, { mark: 'line' })).toBe(false);
    expect(endsZoom(spec, { x: { ...spec.x!, sort: 'value' } })).toBe(false);
    expect(endsZoom(spec, { y: { field: 'Price', aggregate: 'mean' } })).toBe(false);
    expect(endsZoom(spec, { x: { ...spec.x!, time: 'year' } })).toBe(true);
    expect(endsZoom(spec, { mark: 'table' })).toBe(true);
    expect(endsZoom(spec, { x: { field: 'Shop' } })).toBe(true);
  });
});

describe('what a zoom narrows the dashboard to', () => {
  const june = applyPatch(bars('month'), { drill: [zoomStep(bars('month'), { min: '2014-06-01', max: '2014-07-01' }, ctx)!] });
  const h: ChartSpec = { mark: 'histogram', x: { field: 'Price', bin: 50 } };
  const seventies = applyPatch(h, { drill: [zoomStep(h, { min: 70, max: 80 }, ctx)!] });
  it('is the part of every zoomed chart, in words that stand alone', () => {
    expect(zoomsOf([{ id: 'a', spec: june }, { id: 'b', spec: bars('month') }, { id: 'c', spec: seventies }], ctx)).toEqual([
      { tile: 'a', name: 'Jun 2014', where: drillWhere(june, ctx) },
      { tile: 'c', name: 'Price 70 to 80', where: '"Price" >= 70 AND "Price" < 80' },
    ]);
  });
  it('leaves out a chart no one can see, and one whose column is gone', () => {
    expect(zoomsOf([{ id: 'a', spec: applyPatch(june, { look: { hidden: true } }) }], ctx)).toEqual([]);
    expect(zoomsOf([{ id: 'a', spec: june }], { ...ctx, fields: {} })).toEqual([]);
  });
  it('adds to a WHERE clause without changing what either part means', () => {
    expect(andWhere('', 'a OR b')).toBe('WHERE (a OR b)');
    expect(andWhere('WHERE (c)', 'a OR b')).toBe('WHERE (c) AND (a OR b)');
    expect(andWhere('WHERE (c)', '')).toBe('WHERE (c)');
  });
});

describe('periods', () => {
  it('names parts', () => {
    expect(partName({ min: '2014-01-01', max: '2015-01-01' })).toBe('2014');
    expect(partName({ min: '2014-06-01', max: '2014-07-01' })).toBe('Jun 2014');
    expect(partName({ min: '2014-03-01', max: '2014-08-01' })).toBe('Mar 2014 to Jul 2014');
    expect(partName({ min: '2014-06-02', max: '2014-06-09' })).toBe('Week of Jun 2, 2014');
    expect(partName({ min: '2014-06-03', max: '2014-06-06' })).toBe('Jun 3, 2014 to Jun 5, 2014');
    expect(partName({ min: 70, max: 80 })).toBe('70 to 80');
  });
  it('starts and ends in UTC, weeks on Monday', () => {
    expect(startOf(at('2014-06-08'), 'week')).toEqual(at('2014-06-02'));
    expect(nextOf(at('2014-10-01'), 'quarter')).toEqual(at('2015-01-01'));
    expect(nextOf(at('2014-12-01'), 'month')).toEqual(at('2015-01-01'));
    expect(periodName(at('2014-01-01'), 'month')).toBe('Jan 2014');
  });
  it('writes the year only where it changes', () => {
    const months = ['2013-11-01', '2013-12-01', '2014-01-01', '2014-02-01'].map(at);
    expect(periodLabels(months, 'month', 1)).toEqual(['Nov\n2013', 'Dec', 'Jan\n2014', 'Feb']);
    expect(periodLabels(months, 'month', 2)).toEqual(['Nov\n2013', '', 'Jan\n2014', '']);
  });
});
