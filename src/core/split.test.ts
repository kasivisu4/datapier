import { describe, expect, it } from 'vitest';
import { clampShare, DEFAULT_SPLIT, readSplit, sideFor, TWO_COLUMNS } from './split';

describe('Split', () => {
  it('starts with the larger part for the dashboard', () => {
    expect(readSplit(null)).toEqual(DEFAULT_SPLIT);
    expect(DEFAULT_SPLIT.right).toBeLessThan(0.5);
  });
  it('comes back with the sizes it was left at', () => {
    expect(readSplit(JSON.stringify({ right: 0.5, bottom: 0.3 }))).toEqual({ right: 0.5, bottom: 0.3 });
  });
  it('lets go of a side kept by an older version, and keeps its sizes', () => {
    const kept = readSplit(JSON.stringify({ side: 'bottom', right: 0.5, bottom: 0.3 }));
    expect(kept).toEqual({ right: 0.5, bottom: 0.3 });
    expect(sideFor(2000)).toBe('right');
  });
  it('starts over from anything it cannot read, and keeps sizes in reach', () => {
    for (const bad of ['', '{', 'null', '[]', '{"side":"top","right":"wide","bottom":null}']) expect(readSplit(bad)).toEqual(DEFAULT_SPLIT);
    expect(readSplit('{"right":9,"bottom":-1}')).toEqual({ right: clampShare('right', 1), bottom: clampShare('bottom', 0) });
  });
  it('is beside the dashboard when two columns fit, and below only on a narrow screen', () => {
    expect(sideFor(TWO_COLUMNS - 1)).toBe('bottom');
    expect(sideFor(TWO_COLUMNS)).toBe('right');
    expect(sideFor(2000)).toBe('right');
  });
});
