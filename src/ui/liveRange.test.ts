import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { liveRange } from './liveRange';

describe('A range filter dragged by hand', () => {
  let previews: ([number, number] | null)[], commits: [number, number][];
  const make = (commit = (v: [number, number]) => { commits.push(v); }) =>
    liveRange<[number, number]>({ preview: (v) => previews.push(v), commit, every: 100, now: () => Date.now() });
  beforeEach(() => { vi.useFakeTimers(); previews = []; commits = []; });
  afterEach(() => vi.useRealTimers());

  it('narrows the dashboard at once, then at most every 100 ms, always ending on the latest place', () => {
    const r = make();
    r.move([0, 10]);
    expect(previews).toEqual([[0, 10]]);
    r.move([0, 11]); r.move([0, 12]); r.move([0, 13]);
    expect(previews).toHaveLength(1);
    vi.advanceTimersByTime(100);
    expect(previews).toEqual([[0, 10], [0, 13]]);
    vi.advanceTimersByTime(500);
    expect(previews).toHaveLength(2);
    r.move([0, 20]);
    expect(previews.at(-1)).toEqual([0, 20]);
  });

  it('sets the filter once, where the hand let go, and only then stops narrowing', async () => {
    let done!: () => void;
    const r = make((v) => { commits.push(v); return new Promise<void>((ok) => { done = ok; }); });
    r.move([0, 10]); r.move([0, 30]);
    const over = r.release();
    expect(commits).toEqual([[0, 30]]);
    // The passing selection stays until the filter is in, so nothing flashes back.
    expect(previews.at(-1)).toEqual([0, 10]);
    done();
    await over;
    expect(previews.at(-1)).toBeNull();
    await r.release();
    expect(commits).toHaveLength(1);
  });

  it('narrows nothing more after letting go, however late a move or a timer comes', async () => {
    const r = make();
    r.move([0, 10]); r.move([0, 15]);
    await r.release();
    const seen = previews.length;
    vi.advanceTimersByTime(1000);
    r.move([0, 99]);
    expect(previews).toHaveLength(seen);
    expect(commits).toEqual([[0, 15]]);
  });

  it('sets nothing when the hand let go without moving', async () => {
    const r = make();
    await r.release();
    expect(commits).toEqual([]);
    expect(previews).toEqual([]);
  });
});
