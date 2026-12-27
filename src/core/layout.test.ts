import { describe, expect, it } from 'vitest';
import { emptyBrief } from './brief';
import { withHistory, type DocHistory } from './edit';
import { emptyLayout, reduceLayout, resolveTiles, type Layout, type Tile } from './layout';

const ids = (tiles: Tile[]) => tiles.map((t) => t.id);
const sqlTile = (id: string): Tile => ({ id, source: { kind: 'sql', sql: 'SELECT 1' }, patch: {} });

describe('Settled presets', () => {
  const kept = [{ name: 'North 2025', filters: [{ column: 'region', keep: ['North'] }, { column: 'day', min: '2025-01-01' }] }];
  it('are kept in the Layout, change nothing when they are the same, and go when nothing is settled', () => {
    const on = reduceLayout(emptyLayout(), { type: 'presets', presets: { kept, removed: [] } }, []);
    expect(on.presets?.kept).toEqual(kept);
    expect(reduceLayout(on, { type: 'presets', presets: { kept, removed: [] } }, [])).toBe(on);
    expect(reduceLayout(on, { type: 'presets', presets: { kept: [], removed: [] } }, [])).toEqual(emptyLayout());
  });
  it('are one step to undo each', () => {
    const start = { past: [], present: { brief: emptyBrief(), layout: emptyLayout() } } as DocHistory;
    const op = (presets: { kept: typeof kept; removed: { id: string; name: string }[] }) => ({ on: 'layout' as const, op: { type: 'presets' as const, presets } });
    const one = withHistory(start, [op({ kept, removed: [] })], () => []), two = withHistory(one, [op({ kept: [], removed: [{ id: 'x', name: 'X' }] })], () => []);
    expect(two.present.layout.presets?.kept).toEqual([]);
    expect(withHistory(two, 'undo', () => []).present.layout.presets?.kept).toEqual(kept);
  });
});

describe('Layout', () => {
  it('shows every pack chart in pack order when nothing is stored', () => {
    expect(ids(resolveTiles(emptyLayout(), ['a', 'b', 'c']))).toEqual(['a', 'b', 'c']);
  });

  it('shows a pack chart that was left out only once it is stored', () => {
    expect(ids(resolveTiles(emptyLayout(), ['a', 'b', 'c'], new Set(['b'])))).toEqual(['a', 'c']);
    const stored: Layout = { ...emptyLayout(), tiles: [{ id: 'b', source: { kind: 'brief', chartId: 'b' }, patch: {} }] };
    expect(ids(resolveTiles(stored, ['b', 'c'], new Set(['b', 'c'])))).toEqual(['b']);
  });

  it('stores what you change and keeps the rest in place', () => {
    const tiles = resolveTiles(emptyLayout(), ['a', 'b', 'c']);
    const l = reduceLayout(emptyLayout(), { type: 'spec', tile: 'b', patch: { scales: { value: { type: 'log' } } } }, tiles);
    const next = resolveTiles(l, ['a', 'b', 'c']);
    expect(ids(next)).toEqual(['a', 'b', 'c']);
    expect(next[1].patch).toEqual({ scales: { value: { type: 'log' } } });
  });

  it('arranges the shown tiles in one step, leaving hidden ones where they are', () => {
    const now = resolveTiles(emptyLayout(), ['a', 'b', 'c', 'd']);
    const box = (x: number, y: number, w = 6) => ({ x, y, w, h: 9 });
    const placed = [{ id: 'd', at: box(0, 0, 12) }, { id: 'a', at: box(0, 9) }, { id: 'c', at: box(6, 9) }];
    const l = reduceLayout(emptyLayout(), { type: 'arrange', tiles: placed }, now);
    expect(l.tiles.map((t) => t.id)).toEqual(['d', 'b', 'a', 'c']);
    expect(l.tiles[0].patch).toEqual({ look: { at: box(0, 0, 12) } });
    expect(reduceLayout(l, { type: 'arrange', tiles: placed }, l.tiles)).toBe(l);
    // A hidden Tile's old place may be taken by now, so it is let go.
    const next = reduceLayout(l, { type: 'arrange', tiles: placed.slice(1) }, l.tiles);
    expect(next.tiles.find((t) => t.id === 'd')!.patch).toEqual({});
  });
  it('resets a chart without moving it', () => {
    const at = { x: 0, y: 0, w: 6, h: 9 };
    const l: Layout = { tiles: [{ id: 'a', source: { kind: 'brief', chartId: 'a' }, patch: { title: 'Mine', look: { at } } }] };
    const back = reduceLayout(l, { type: 'reset', tile: 'a' }, l.tiles);
    expect(back.tiles[0].patch).toEqual({ look: { at } });
    expect(reduceLayout(back, { type: 'reset', tile: 'a' }, back.tiles)).toBe(back);
  });
  it('moves, adds and removes tiles', () => {
    let l: Layout = emptyLayout();
    const charts = ['a', 'b', 'c'];
    l = reduceLayout(l, { type: 'move', tile: 'c', to: 0 }, resolveTiles(l, charts));
    expect(ids(resolveTiles(l, charts))).toEqual(['c', 'a', 'b']);
    l = reduceLayout(l, { type: 'add', tile: sqlTile('s1') }, resolveTiles(l, charts));
    expect(ids(resolveTiles(l, charts))).toEqual(['c', 'a', 'b', 's1']);
    l = reduceLayout(l, { type: 'remove', tile: 's1' }, resolveTiles(l, charts));
    expect(ids(resolveTiles(l, charts))).toEqual(['c', 'a', 'b']);
  });

  it('puts a new pack chart after the chart that comes before it', () => {
    const l = reduceLayout(emptyLayout(), { type: 'move', tile: 'b', to: 0 }, resolveTiles(emptyLayout(), ['a', 'b']));
    expect(ids(resolveTiles(l, ['a', 'x', 'b']))).toEqual(['b', 'a', 'x']);
  });

  it('keeps settings of a chart the Brief stops building, and brings them back with it', () => {
    const l = reduceLayout(emptyLayout(), { type: 'spec', tile: 'b', patch: { title: 'Ten' } }, resolveTiles(emptyLayout(), ['a', 'b']));
    expect(ids(resolveTiles(l, ['a']))).toEqual(['a']);
    expect(resolveTiles(l, ['a', 'b'])[1].patch).toEqual({ title: 'Ten' });
  });

  it('treats a setting back at its default as no change', () => {
    const tiles = resolveTiles(emptyLayout(), ['a']);
    const l = emptyLayout();
    expect(reduceLayout(l, { type: 'spec', tile: 'a', patch: { scales: { value: { type: 'linear', min: null } }, look: { labels: 'auto' } } }, tiles)).toBe(l);
    expect(reduceLayout(l, { type: 'spec', tile: 'missing', patch: { scales: { value: { type: 'log' } } } }, tiles)).toBe(l);
  });

  it('hides a pack chart instead of removing it', () => {
    const l = emptyLayout();
    expect(reduceLayout(l, { type: 'remove', tile: 'a' }, resolveTiles(l, ['a']))).toBe(l);
  });
});

describe('One history for the Brief and the Layout', () => {
  it('undoes a Layout change and a batch of edits as one step each', () => {
    const charts = ['a', 'b'];
    let h: DocHistory = { present: { brief: emptyBrief(), layout: emptyLayout() }, past: [] };
    const resolve = (d: DocHistory['present']) => resolveTiles(d.layout, charts);
    const tiles = () => resolve(h.present);
    h = withHistory(h, [{ on: 'layout', op: { type: 'spec', tile: 'a', patch: { scales: { value: { type: 'log' } } } } }], resolve);
    h = withHistory(h, [
      { on: 'layout', op: { type: 'spec', tile: 'b', patch: { title: 'Five' } } },
      { on: 'layout', op: { type: 'move', tile: 'b', to: 0 } },
    ], resolve);
    expect(ids(tiles())).toEqual(['b', 'a']);
    expect(tiles()[0].patch).toEqual({ title: 'Five' });
    h = withHistory(h, 'undo', resolve);
    expect(ids(tiles())).toEqual(['a', 'b']);
    expect(tiles()[0].patch).toEqual({ scales: { value: { type: 'log' } } });
    h = withHistory(h, 'undo', resolve);
    expect(tiles()[0].patch).toEqual({});
  });

  it('adds no undo step when nothing changed', () => {
    const h: DocHistory = { present: { brief: emptyBrief(), layout: emptyLayout() }, past: [] };
    expect(withHistory(h, [{ on: 'layout', op: { type: 'remove', tile: 'nope' } }], () => [])).toBe(h);
  });
});

describe('Resetting a chart', () => {
  it('drops every change to its spec, and is no change when there was none', () => {
    const ids = ['a'];
    let l = reduceLayout(emptyLayout(), { type: 'spec', tile: 'a', patch: { title: 'Mine', scales: { value: { type: 'log' } } } }, resolveTiles(emptyLayout(), ids));
    l = reduceLayout(l, { type: 'reset', tile: 'a' }, resolveTiles(l, ids));
    expect(resolveTiles(l, ids)[0].patch).toEqual({});
    expect(reduceLayout(l, { type: 'reset', tile: 'a' }, resolveTiles(l, ids))).toBe(l);
  });
});

describe('Dashboard filters in the Layout', () => {
  it('sets and clears the dashboard filters, keeping the tiles', () => {
    const base: Layout = { tiles: [{ id: 'a', source: { kind: 'chart' }, patch: {} }] };
    const set = reduceLayout(base, { type: 'filters', filters: [{ field: 'x', drop: ['1'] }] }, base.tiles);
    expect(set).toEqual({ ...base, filters: [{ field: 'x', drop: ['1'] }] });
    expect(reduceLayout(set, { type: 'filters', filters: [{ field: 'x', drop: ['1'] }] }, base.tiles)).toBe(set);
    expect(reduceLayout(set, { type: 'filters', filters: [] }, base.tiles)).toEqual(base);
    expect(reduceLayout(set, { type: 'move', tile: 'a', to: 0 }, base.tiles).filters).toEqual(set.filters);
  });
});

describe('Words between the charts', () => {
  const charts = ['a', 'b'];
  const heading = (id: string, text: string): Tile => ({ id, source: { kind: 'heading', text }, patch: { look: { width: 100 } } });
  const apply = (l: Layout, op: Parameters<typeof reduceLayout>[1]) => reduceLayout(l, op, resolveTiles(l, charts));

  it('goes in front of a chart, or last', () => {
    const l = apply(emptyLayout(), { type: 'add', tile: heading('h', 'Where'), before: 'b' });
    expect(ids(resolveTiles(l, charts))).toEqual(['a', 'h', 'b']);
    expect(ids(resolveTiles(apply(emptyLayout(), { type: 'add', tile: heading('h', 'Where') }), charts)).at(-1)).toBe('h');
  });

  it('changes its words and keeps its place', () => {
    const l = apply(emptyLayout(), { type: 'add', tile: heading('h', 'Where'), before: 'a' });
    const next = resolveTiles(apply(l, { type: 'block', tile: 'h', source: { kind: 'heading', text: 'Who' } }), charts);
    expect(ids(next)).toEqual(['h', 'a', 'b']);
    expect(next[0].source).toEqual({ kind: 'heading', text: 'Who' });
  });

  it('puts a takeaway on a chart and takes it off again', () => {
    const l = apply(emptyLayout(), { type: 'takeaway', tile: 'a', takeaway: { text: 'Up', suggested: true } });
    expect(resolveTiles(l, charts)[0].takeaway).toEqual({ text: 'Up', suggested: true });
    expect(resolveTiles(apply(l, { type: 'takeaway', tile: 'a', takeaway: null }), charts)[0].takeaway).toBeUndefined();
  });

  it('names the dashboard', () => {
    expect(apply(emptyLayout(), { type: 'header', header: { title: 'Loans', takeaway: { text: 'Fewer' } } }).header).toEqual({ title: 'Loans', takeaway: { text: 'Fewer' } });
  });

  it('keeps the columns the full dashboard lists to filter by, once each, and an empty choice too', () => {
    const set = reduceLayout(emptyLayout(), { type: 'rail', columns: ['grade', 'state', 'grade'] }, []);
    expect(set.rail).toEqual(['grade', 'state']);
    expect(reduceLayout(set, { type: 'rail', columns: ['grade', 'state'] }, [])).toBe(set);
    expect(reduceLayout(set, { type: 'rail', columns: [] }, []).rail).toEqual([]);
  });
});
