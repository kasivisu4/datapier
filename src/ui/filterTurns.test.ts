import { describe, expect, it } from 'vitest';
import { filterTurns, type FilterChange } from './filterTurns';

/** Filters whose every change takes a moment, like the look-up in the data does. */
const slow = () => {
  const now = new Map<string, FilterChange>(), seen: string[] = [];
  const turns = filterTurns(async (column, to) => { await new Promise((ok) => setTimeout(ok, 2)); seen.push(`${column} ${to?.keep?.join('') ?? 'off'}`); if (to) now.set(column, to); else now.delete(column); });
  return { now, seen, turns };
};

describe('Filters clicked faster than they are saved', () => {
  it('keep every value clicked, though the page still shows none', async () => {
    const { now, turns } = slow();
    void turns.toggle('grade', [], 'A');
    void turns.toggle('grade', [], 'B');
    await turns.toggle('grade', [], 'C');
    expect(now.get('grade')).toEqual({ keep: ['A', 'B', 'C'] });
  });
  it('end off when a value is clicked on and off again', async () => {
    const { now, turns } = slow();
    void turns.toggle('grade', [], 'A');
    await turns.toggle('grade', [], 'A');
    expect(now.has('grade')).toBe(false);
  });
  it('leave other columns alone, and start from the filter in force once all are saved', async () => {
    const { now, turns } = slow();
    void turns.toggle('grade', [], 'A');
    await turns.toggle('state', ['TX'], 'CA');
    await turns.toggle('grade', ['A'], 'B');
    expect([...now]).toEqual([['grade', { keep: ['A', 'B'] }], ['state', { keep: ['TX', 'CA'] }]]);
  });
  it('wait for a group set together, and are waited for by it', async () => {
    const { now, seen, turns } = slow();
    void turns.toggle('grade', [], 'A');
    void turns.together(async () => { seen.push(`group after ${[...now.keys()].join()}`); });
    await turns.toggle('state', [], 'CA');
    expect(seen).toEqual(['grade A', 'group after grade', 'state CA']);
  });
  it('drop what is still waiting when everything is cleared, and go on after a refusal', async () => {
    const { now, seen, turns } = slow();
    void turns.toggle('grade', [], 'A');
    await turns.clear(() => now.clear());
    expect([seen, now.size]).toEqual([[], 0]);
    let calls = 0;
    const refusing = filterTurns(async () => { calls += 1; throw new Error('no such value'); });
    await refusing.toggle('grade', [], 'Z');
    await refusing.toggle('grade', [], 'A');
    expect(calls).toBe(2);
  });
});
