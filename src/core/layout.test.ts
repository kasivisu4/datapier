import { describe, expect, it } from 'vitest';
import { emptyBrief } from './brief';
import { withHistory, type DocHistory } from './edit';
import { emptyLayout, reduceLayout, resolveTiles, type Layout, type Tile } from './layout';

const ids = (tiles: Tile[]) => tiles.map((t) => t.id);
const sqlTile = (id: string): Tile => ({ id, source: { kind: 'sql', sql: 'SELECT 1' }, view: {} });

describe('Layout', () => {
  it('shows every pack chart in pack order when nothing is stored', () => {
    expect(ids(resolveTiles(emptyLayout(), ['a', 'b', 'c']))).toEqual(['a', 'b', 'c']);
  });

  it('stores what you change and keeps the rest in place', () => {
    const tiles = resolveTiles(emptyLayout(), ['a', 'b', 'c']);
    const l = reduceLayout(emptyLayout(), { type: 'view', tile: 'b', patch: { scale: 'log' } }, tiles);
    const next = resolveTiles(l, ['a', 'b', 'c']);
    expect(ids(next)).toEqual(['a', 'b', 'c']);
    expect(next[1].view).toEqual({ scale: 'log' });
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
    const l = reduceLayout(emptyLayout(), { type: 'view', tile: 'b', patch: { topN: 10 } }, resolveTiles(emptyLayout(), ['a', 'b']));
    expect(ids(resolveTiles(l, ['a']))).toEqual(['a']);
    expect(resolveTiles(l, ['a', 'b'])[1].view).toEqual({ topN: 10 });
  });

  it('treats a setting back at its default as no change', () => {
    const tiles = resolveTiles(emptyLayout(), ['a']);
    const l = emptyLayout();
    expect(reduceLayout(l, { type: 'view', tile: 'a', patch: { scale: 'linear', labels: 'auto' } }, tiles)).toBe(l);
    expect(reduceLayout(l, { type: 'view', tile: 'missing', patch: { scale: 'log' } }, tiles)).toBe(l);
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
    h = withHistory(h, [{ on: 'layout', op: { type: 'view', tile: 'a', patch: { scale: 'log' } } }], resolve);
    h = withHistory(h, [
      { on: 'layout', op: { type: 'view', tile: 'b', patch: { topN: 5 } } },
      { on: 'layout', op: { type: 'move', tile: 'b', to: 0 } },
    ], resolve);
    expect(ids(tiles())).toEqual(['b', 'a']);
    expect(tiles()[0].view).toEqual({ topN: 5 });
    h = withHistory(h, 'undo', resolve);
    expect(ids(tiles())).toEqual(['a', 'b']);
    expect(tiles()[0].view).toEqual({ scale: 'log' });
    h = withHistory(h, 'undo', resolve);
    expect(tiles()[0].view).toEqual({});
  });

  it('adds no undo step when nothing changed', () => {
    const h: DocHistory = { present: { brief: emptyBrief(), layout: emptyLayout() }, past: [] };
    expect(withHistory(h, [{ on: 'layout', op: { type: 'remove', tile: 'nope' } }], () => [])).toBe(h);
  });
});
