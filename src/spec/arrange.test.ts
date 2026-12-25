import { describe, expect, it } from 'vitest';
import { acrossPage, arrange, boxOf, COLUMNS, endOf, fillHole, fromRows, gridFor, gridOnScreen, holesIn, nest, percentOf, rowsForWords, placesOf, pullBottom, pullSide, put, remove, setColumns, settle, sharesEdge, toIndex, type Grid, type Slot } from './arrange';

const t = (id: string, x: number, y: number, w: number, h: number) => ({ id, x, y, w, h });
/** Each Tile as "id x,y wxh". */
const said = (g: Grid) => g.map((b) => `${b.id} ${b.x},${b.y} ${b.w}x${b.h}`);
const slots = (ids: string, extra: Record<string, Partial<Slot>> = {}): Slot[] => [...ids].map((id) => ({ id, ...extra[id] }));
const stored = (g: Grid, extra: Record<string, Partial<Slot>> = {}): Slot[] => placesOf(g).map((p) => ({ ...p, ...extra[p.id] }));
/** No Tile on another, none outside the page, and none that could still rise. */
const sound = (g: Grid) => {
  for (const a of g) {
    expect(a.x >= 0 && a.x + a.w <= COLUMNS && a.w > 0 && a.h > 0).toBe(true);
    for (const b of g) if (a !== b) expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h, `${a.id} on ${b.id}`).toBe(false);
    expect(a.y === 0 || g.some((b) => b.y + b.h === a.y && a.x < b.x + b.w && b.x < a.x + a.w), `${a.id} floats`).toBe(true);
  }
};
// Two to a row: A B / C D / E over the whole width.
const FIVE: Grid = [t('a', 0, 0, 6, 9), t('b', 6, 0, 6, 9), t('c', 0, 9, 6, 9), t('d', 6, 9, 6, 9), t('e', 0, 18, 12, 9)];

describe('shorter charts in Explore', () => {
  const height = (s: Partial<Slot>) => arrange([{ id: 'a', chrome: 136, ...s }], 1200)[0].box.h;
  it('fits more on the page, and leaves a height someone chose alone', () => {
    expect(height({ dense: true })).toBeLessThan(height({}));
    expect(height({ dense: true, bars: 21 })).toBeLessThan(height({ bars: 21 }));
    expect(height({ dense: true, height: 300 })).toBe(height({ height: 300 }));
    expect(height({ dense: true, at: { x: 0, y: 0, w: 6, h: 12 } })).toBe(12);
  });
});

describe('growing one chart', () => {
  it('changes that chart alone: what is under it moves down, what is beside it stays', () => {
    const g = pullBottom(FIVE, 'a', 14);
    sound(g);
    expect(said(g)).toEqual(['a 0,0 6x14', 'b 6,0 6x9', 'd 6,9 6x9', 'c 0,14 6x9', 'e 0,23 12x9']);
    for (const x of FIVE) if (x.id !== 'a') expect([boxOf(g, x.id)!.w, boxOf(g, x.id)!.h]).toEqual([x.w, x.h]);
  });
  it('makes three charts in two columns with one pull', () => {
    const g = pullBottom(FIVE, 'a', 18);
    expect([boxOf(g, 'a'), boxOf(g, 'b'), boxOf(g, 'd')].map((b) => [b!.x, b!.y, b!.h])).toEqual([[0, 0, 18], [6, 0, 9], [6, 9, 9]]);
  });
  it('leaves a space that another chart can fill exactly', () => {
    const g = pullBottom([t('a', 0, 0, 6, 9), t('b', 6, 0, 6, 9), t('c', 0, 9, 12, 9)], 'a', 18);
    expect(holesIn(g)).toEqual([{ x: 6, y: 9, w: 6, h: 9, open: false }]);
    const full = fillHole(g, 'c', holesIn(g)[0]);
    sound(full);
    expect(said(full)).toEqual(['a 0,0 6x18', 'b 6,0 6x9', 'c 6,9 6x9']);
    expect(holesIn(full)).toEqual([]);
  });
  it('lets what is under it rise again when it shrinks, and never gets too short to read', () => {
    expect(said(pullBottom(pullBottom(FIVE, 'a', 14), 'a', 9))).toEqual(said(FIVE));
    expect(boxOf(pullBottom(FIVE, 'a', 1), 'a')!.h).toBe(6);
  });
});

describe('moving a chart', () => {
  it('goes above or below another, in its column', () => {
    const g = put(FIVE, 'e', 'b', 'below');
    sound(g);
    expect(said(g)).toEqual(['a 0,0 6x9', 'b 6,0 6x9', 'c 0,9 6x9', 'e 6,9 6x9', 'd 6,18 6x9']);
    expect(said(put(FIVE, 'e', 'b', 'above')).slice(0, 2)).toEqual(['a 0,0 6x9', 'e 6,0 6x9']);
  });
  it('goes beside another and shares its width, at its height', () => {
    const g = put(FIVE, 'a', 'e', 'left');
    sound(g);
    expect(boxOf(g, 'a')).toMatchObject({ x: 0, w: 6 });
    expect(boxOf(g, 'e')).toMatchObject({ x: 6, w: 6, y: boxOf(g, 'a')!.y, h: boxOf(g, 'a')!.h });
  });
  it('trades places, sizes included', () => {
    const g = put(FIVE, 'a', 'e', 'swap');
    expect(boxOf(g, 'e')).toMatchObject({ x: 0, y: 0, w: 6 });
    expect(boxOf(g, 'a')).toMatchObject({ x: 0, y: 18, w: 12 });
  });
  it('gives its width to its neighbour when nothing is under it', () => {
    const g = remove([t('a', 0, 0, 6, 9), t('b', 6, 0, 6, 9), t('c', 0, 9, 12, 9)], 'a');
    expect(said(g)).toEqual(['b 0,0 12x9', 'c 0,9 12x9']);
    // A tall one beside two: both of them widen.
    expect(said(remove([t('a', 0, 0, 6, 18), t('b', 6, 0, 6, 9), t('c', 6, 9, 6, 9)], 'a'))).toEqual(['b 0,0 12x9', 'c 0,9 12x9']);
  });
  it('goes to a position in reading order', () => {
    expect(toIndex(FIVE, 'e', 0)[0].id).toBe('e');
    expect(toIndex(FIVE, 'a', 4).at(-1)!.id).toBe('a');
  });
  it('is sound from every place to every other', () => {
    const start = pullBottom(FIVE, 'b', 13);
    for (const a of FIVE) for (const b of FIVE) if (a.id !== b.id) for (const side of ['above', 'below', 'left', 'right', 'swap'] as const) {
      const g = put(start, a.id, b.id, side);
      sound(g);
      expect(g.map((x) => x.id).sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
    }
  });
});

describe('pulling a side', () => {
  it('shares the width with what touches it, and with nothing else', () => {
    const g = pullSide(FIVE, 'a', 8);
    expect(said(g)).toEqual(['a 0,0 8x9', 'b 8,0 4x9', 'c 0,9 6x9', 'd 6,9 6x9', 'e 0,18 12x9']);
    // Beside a stack, the whole line moves.
    expect(said(pullSide([t('a', 0, 0, 6, 18), t('b', 6, 0, 6, 9), t('c', 6, 9, 6, 9)], 'a', 4))).toEqual(['a 0,0 4x18', 'b 4,0 8x9', 'c 4,9 8x9']);
  });
  it('makes room beside a full-width chart', () => {
    const g = pullSide(FIVE, 'e', 6);
    expect(boxOf(g, 'e')!.w).toBe(6);
    expect(holesIn(g)).toEqual([{ x: 6, y: 18, w: 6, h: 9, open: true }]);
    expect(sharesEdge(FIVE, 'a')).toBe(true);
    expect(sharesEdge(FIVE, 'e')).toBe(false);
  });
  it('sends the neighbour below when pulled past it', () => {
    const g = pullSide(FIVE, 'a', 12);
    sound(g);
    expect(boxOf(g, 'a')).toMatchObject({ x: 0, w: 12 });
    expect(boxOf(g, 'b')!.y).toBe(9);
  });
  it('gives a chart a width from either side', () => {
    expect(boxOf(setColumns(FIVE, 'b', 8), 'b')).toMatchObject({ x: 4, w: 8 });
    expect(boxOf(setColumns(FIVE, 'b', 8), 'a')!.w).toBe(4);
    expect(boxOf(setColumns(FIVE, 'b', 12), 'b')).toMatchObject({ x: 0, w: 12 });
    for (const id of 'abcde') for (let w = 3; w <= 12; w++) sound(setColumns(FIVE, id, w));
  });
});

describe('where charts go before anyone moves them', () => {
  it('puts two to a row, fills every row, and makes neighbours equally tall', () => {
    const g = gridFor(slots('abc', { b: { bars: 25 } }), 1000);
    sound(g);
    expect(g.map((x) => [x.x, x.w])).toEqual([[0, 6], [6, 6], [0, 12]]);
    expect(g[0].h).toBe(g[1].h);
    expect(holesIn(g)).toEqual([]);
  });
  it('reads the widths and heights of links shared before there was a grid', () => {
    const g = gridFor(slots('abcd', { a: { width: 100, height: 400 }, b: { width: 33 }, c: { width: 67 } }), 1000);
    expect(g.map((x) => [x.id, x.w])).toEqual([['a', 12], ['b', 4], ['c', 8], ['d', 12]]);
    expect(g[0].h).toBeGreaterThan(g[1].h);
  });
  it('comes back as it was stored', () => {
    const g = pullBottom(FIVE, 'a', 18);
    expect(said(gridFor(stored(g), 1000))).toEqual(said(g));
  });
  it('puts a new chart into the first space that holds it, and else at the end', () => {
    const g = pullBottom([t('a', 0, 0, 6, 9), t('b', 6, 0, 6, 9), t('c', 0, 9, 12, 9)], 'a', 18);
    expect(boxOf(gridFor([...stored(g), { id: 'n' }], 1000), 'n')).toMatchObject({ x: 6, y: 9, w: 6, h: 9 });
    expect(boxOf(gridFor([...stored(FIVE), { id: 'n' }], 1000), 'n')!.y).toBe(endOf(FIVE));
  });
  it('gives a hidden chart its place back', () => {
    const all = stored(FIVE), without = gridFor(all.map((s) => (s.id === 'a' ? { ...s, gone: true } : s)), 1000);
    expect(boxOf(without, 'a')).toBeUndefined();
    sound(without);
    expect(said(gridFor(all, 1000))).toEqual(said(FIVE));
  });
  it('never draws more bars than fit, whatever height was chosen', () => {
    const [cell] = arrange([{ id: 'a', at: { x: 0, y: 0, w: 6, h: 6 }, bars: 25 }], 1000);
    expect(cell.frame.height - cell.frame.marginTop - cell.frame.marginBottom).toBeGreaterThanOrEqual(25 * 11);
  });
});

describe('charts on the page', () => {
  it('are one column in a narrow window, in reading order', () => {
    const g = gridOnScreen(stored(pullBottom(FIVE, 'a', 18)), 500);
    sound(g);
    expect(g.map((x) => [x.id, x.x, x.w])).toEqual([['a', 0, 12], ['b', 0, 12], ['d', 0, 12], ['c', 0, 12], ['e', 0, 12]]);
  });
  it('are as many side by side as a small window holds', () => {
    const four = fromRows([{ columns: [...'abcd'].map((id) => ({ tiles: [id] })) }]);
    expect(gridFor(stored(four), 1200).map((x) => x.y)).toEqual([0, 0, 0, 0]);
    const g = gridFor(stored(four), 640);
    sound(g);
    expect(new Set(g.map((x) => x.y)).size).toBe(2);
  });
  it('have level plots when they are side by side, whatever words are under them', () => {
    const cells = arrange(stored(FIVE, { a: { chrome: 66 }, b: { chrome: 110 } }), 1000);
    expect(cells[0].frame).toEqual(cells[1].frame);
    // Beside a taller chart too: the tall one gets all the height it was pulled to.
    const uneven = arrange(stored(pullBottom(FIVE, 'a', 18), { a: { chrome: 110 }, b: { chrome: 66 } }), 1000);
    expect(uneven[0].frame.height).toBeGreaterThan(2 * uneven[1].frame.height - 40);
  });
});

describe('a chart beside one that is resized', () => {
  // A color legend and a two-line title on one, neither on the other.
  const with_ = { a: { chrome: 170, head: 66 }, b: { chrome: 84, head: 42, bars: 20 } };
  const at = (h: number) => arrange(stored(pullBottom(FIVE, 'a', h), with_), 1000);
  const of = (cells: ReturnType<typeof arrange>, id: string) => cells.find((c) => c.id === id)!;
  it('is drawn the same, however tall or short the other is pulled', () => {
    const first = of(at(9), 'b');
    for (const h of [6, 8, 10, 14, 20, 30]) expect(of(at(h), 'b')).toEqual(first);
  });
  it('starts level with it, under the taller of the two headers', () => {
    expect(at(14).filter((c) => c.box.y === 0).map((c) => c.head)).toEqual([66, 66]);
  });
  it('has room for the tallest header and the most words, when they are on different cards', () => {
    const cells = arrange(stored(FIVE, { a: { chrome: 100, head: 66 }, b: { chrome: 150, head: 42 } }), 1000);
    const { box, frame } = of(cells, 'b');
    expect(66 + (150 - 42) + frame.height).toBeLessThanOrEqual(box.h * 40 - 16);
  });
  it('never holds more than its card does, even at its shortest', () => {
    for (const h of [1, 6, 9, 14]) {
      const { box, frame } = of(at(h), 'a');
      expect(170 + frame.height).toBeLessThanOrEqual(box.h * 40 - 16);
    }
  });
  it('stays level when that costs its lines only a pixel each', () => {
    // Heights kept from before the words came: 252px for 20 names, where 260 is the least it asks for.
    const kept = pullBottom(pullBottom(FIVE, 'a', 13), 'b', 13);
    const cells = arrange(stored(kept, { a: { chrome: 188, head: 100 }, b: { chrome: 140, head: 100, bars: 20 } }), 1000);
    expect(of(cells, 'b').frame).toEqual(of(cells, 'a').frame);
  });
  it('keeps a line of its own for each name down its side', () => {
    const cells = arrange(stored(pullBottom(FIVE, 'b', 1), with_), 1000), { frame } = of(cells, 'b');
    expect((frame.height - frame.marginTop - frame.marginBottom) / 20).toBeGreaterThanOrEqual(13);
  });
});

describe('rows from a Tool call', () => {
  it('makes one tall chart beside two', () => {
    const g = fromRows([{ columns: [{ tiles: ['a'] }, { tiles: ['b', 'c'] }] }, { columns: [{ tiles: ['d'] }] }]);
    sound(g);
    expect(holesIn(g)).toEqual([]);
    expect(boxOf(g, 'a')!.h).toBe(boxOf(g, 'b')!.h + boxOf(g, 'c')!.h);
    expect(g.map((x) => percentOf(x.w))).toEqual([50, 50, 50, 100]);
  });
  it('scales any widths to fill the row', () => {
    expect(fromRows([{ columns: [{ tiles: ['a'], width: 20 }, { tiles: ['b'], width: 40 }] }]).map((x) => x.w)).toEqual([4, 8]);
  });
});

describe('the dashboard as one spec', () => {
  const cells = (g: Grid) => g.map((x) => ({ id: x.id, box: x }));
  it('nests rows and columns', () => {
    expect(nest(cells(FIVE))).toEqual([{ row: ['a', 'b'] }, { row: ['c', 'd'] }, { row: ['e'] }]);
    expect(nest(cells([t('a', 0, 0, 6, 18), t('b', 6, 0, 6, 9), t('c', 6, 9, 6, 9)]))).toEqual([{ row: ['a', { column: ['b', 'c'] }] }]);
  });
  it('keeps every chart, however they are placed', () => {
    const ids = (n: unknown): string[] => (typeof n === 'string' ? [n] : Object.values(n as object).flat().flatMap(ids));
    for (const g of [settle(FIVE), pullBottom(FIVE, 'a', 14), pullSide(pullBottom(FIVE, 'a', 14), 'c', 9), settle([t('a', 0, 0, 8, 5), t('b', 8, 0, 4, 10), t('c', 0, 5, 4, 10), t('d', 4, 10, 8, 5), t('e', 4, 5, 4, 5)])]) {
      expect(nest(cells(g)).flatMap(ids).sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
    }
  });
});

describe('words between charts', () => {
  it('are as tall as they need and no taller', () => {
    expect(rowsForWords(24)).toBe(1);
    expect(rowsForWords(25)).toBe(2);
    expect(rowsForWords(64)).toBe(2);
  });
  it('start a section across the page: what is under it moves down, what is over it stays', () => {
    const g = acrossPage([...FIVE, t('h', 0, 27, 12, 1)], 'h', 'c');
    sound(g);
    expect(said(g).filter((x) => /^[ahcd] /.test(x))).toEqual(['a 0,0 6x9', 'h 0,9 12x1', 'c 0,10 6x9', 'd 6,10 6x9']);
  });
});
