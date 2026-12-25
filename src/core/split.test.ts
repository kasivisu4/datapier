import { describe, expect, it } from 'vitest';
import { clampShare, DEFAULT_SPLIT, readSplit, sideFor, TWO_COLUMNS } from './split';

describe('Split', () => {
  it('starts beside the dashboard, and keeps the larger part for it', () => {
    expect(readSplit(null)).toEqual(DEFAULT_SPLIT);
    expect(DEFAULT_SPLIT.side).toBe('right');
    expect(DEFAULT_SPLIT.right).toBeLessThan(0.5);
  });
  it('comes back as it was left', () => {
    const left = { side: 'bottom' as const, right: 0.5, bottom: 0.3 };
    expect(readSplit(JSON.stringify(left))).toEqual(left);
  });
  it('starts over from anything it cannot read, and keeps sizes in reach', () => {
    for (const bad of ['', '{', 'null', '[]', '{"side":"top","right":"wide","bottom":null}']) expect(readSplit(bad)).toEqual(DEFAULT_SPLIT);
    expect(readSplit('{"right":9,"bottom":-1}')).toEqual({ side: 'right', right: clampShare('right', 1), bottom: clampShare('bottom', 0) });
  });
  it('goes below when there is no room for two columns, without forgetting the choice', () => {
    expect(sideFor(DEFAULT_SPLIT, TWO_COLUMNS - 1)).toBe('bottom');
    expect(sideFor(DEFAULT_SPLIT, TWO_COLUMNS)).toBe('right');
    expect(sideFor({ ...DEFAULT_SPLIT, side: 'bottom' }, 2000)).toBe('bottom');
  });
});
