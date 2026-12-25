import { describe, expect, it } from 'vitest';
import { presetKey, proposalKey, remembers } from './presetCache';
import type { Brief } from './types';

const field = (more: object = {}) => ({ id: 'd', kind: 'definition', label: 'What counts as late', value: 'a', status: 'assumed', options: [], ...more });
const brief = (more: object = {}, version = 1) => ({ order: ['d'], fields: { d: field(more) }, version }) as unknown as Brief;
const north = { column: 'city', name: 'Area', groups: [{ name: 'North', values: ['Oslo'] }] };
const pack = { id: 'p', groupings: [{ on: { role: 'city' }, name: 'Area', groups: [{ name: 'North', values: ['Oslo'] }] }] };
const base = { data: 'f1', pack, brief: brief(), asked: [{ text: 'Which plan sells?' }] };
const key = (more: Partial<typeof base> = {}) => presetKey({ ...base, ...more });

describe('when presets are made again', () => {
  it('is when the data, the Brief or the questions change', () => {
    const changed = [key({ data: 'f2' }), key({ brief: brief({ value: 'b' }) }), key({ brief: brief({ status: 'confirmed' }) }), key({ brief: brief({ label: 'Late' }) }), key({ asked: [{ text: 'And by region?' }, ...base.asked] })];
    expect(new Set([key(), ...changed]).size).toBe(6);
  });
  it('is when the spec groups something else, in the pack or in the Brief', () => {
    const saved = { ...brief(), groupings: [north] } as Brief;
    expect(new Set([key(), key({ pack: { id: 'q', groupings: pack.groupings } }), key({ pack: { id: 'p', groupings: [] } }), key({ brief: saved }), key({ brief: { ...saved, groupings: [{ ...north, name: 'Region' }] } })]).size).toBe(5);
  });
  it('is not for evidence in the Brief, old questions, or anything else on the page', () => {
    expect(key({ brief: brief({ impact: { spread: 2 }, reason: 'x', note: 'y' }, 9) })).toBe(key());
    expect(key({ asked: [{ text: 'which plan sells' }] })).toBe(key());
    const five = Array.from({ length: 5 }, (_, i) => ({ text: `q${i}` }));
    expect(key({ asked: five })).toBe(key({ asked: [...five, { text: 'long ago' }] }));
    expect(presetKey({ ...base, filters: [{ field: 'plan', keep: ['a'] }], charts: [] } as never)).toBe(key());
  });
});

describe('a model is asked', () => {
  const llm = { baseUrl: 'http://x/v1', model: 'm', shareValues: false };
  it('once per dataset and spec, however often the presets are looked at', async () => {
    let calls = 0;
    const get = remembers<{ presets: unknown[]; groupings: unknown[] }>(), ask = (more: Partial<typeof base> = {}, by = llm) => get(proposalKey(by, { ...base, ...more }), async () => { calls++; return { presets: [], groupings: [north] }; });
    const first = await ask();
    expect(await ask()).toBe(first);
    await ask({ brief: brief({ impact: { spread: 1 } }, 7) });
    expect(calls).toBe(1);
    await ask({ data: 'f2' }); await ask({ pack: { id: 'p', groupings: [] } }); await ask({ brief: { ...brief(), groupings: [north] } as Brief }); await ask({ asked: [{ text: 'Why?' }] }); await ask({}, { ...llm, model: 'n' }); await ask({}, { ...llm, shareValues: true });
    expect(calls).toBe(7);
    await ask();
    expect(calls).toBe(7);
  });
});

describe('what was made is remembered', () => {
  it('once per key, also while it is being made', async () => {
    let calls = 0;
    const get = remembers<number>();
    const make = async () => ++calls;
    expect(await Promise.all([get('a', make), get('a', make)])).toEqual([1, 1]);
    expect([await get('a', make), await get('b', make)]).toEqual([1, 2]);
  });
  it('but not a failure, nor more than the last few', async () => {
    const get = remembers<number>(2);
    await expect(get('a', async () => { throw new Error('offline'); })).rejects.toThrow('offline');
    expect(await get('a', async () => 1)).toBe(1);
    await get('b', async () => 2); await get('c', async () => 3);
    expect(await get('a', async () => 4)).toBe(4);
  });
});
