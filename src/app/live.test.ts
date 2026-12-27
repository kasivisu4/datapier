import { afterEach, describe, expect, it, vi } from 'vitest';
import { cloudLive, localLive, viewers, type LiveClient, type Viewer } from './live';

/** Enough of a Realtime client to see what is joined, listened to and tracked. */
function fake() {
  const channels: { name: string; options: unknown; on: Record<string, () => void>; status?: (s: string) => void; tracked: unknown[]; removed: boolean; state: Record<string, unknown[]> }[] = [];
  const client = {
    realtime: { setAuth: async () => {} },
    channel(name: string, options: unknown) {
      const held = { name, options, on: {} as Record<string, () => void>, tracked: [] as unknown[], removed: false, state: {} as Record<string, unknown[]>, status: undefined as ((s: string) => void) | undefined };
      channels.push(held);
      const c = {
        held,
        on(type: string, filter: { table?: string; event: string }, run: () => void) { held.on[filter.table ?? type] = run; return c; },
        subscribe(status?: (s: string) => void) { held.status = status; return c; },
        track: async (x: unknown) => { held.tracked.push(x); },
        presenceState: () => held.state,
      };
      return c;
    },
    removeChannel: async (c: { held: { removed: boolean } }) => { c.held.removed = true; },
  };
  return { channels, client: async () => client as unknown as LiveClient };
}
const settled = () => new Promise((r) => setTimeout(r, 0));
afterEach(() => vi.useRealTimers());

describe('presence', () => {
  it('counts a person once, and away only when every tab of theirs is', () => {
    expect(viewers({ a: [{ userId: 'a', name: 'Bo', away: true }, { userId: 'a', name: 'Bo', away: false }], b: [{ userId: 'b', name: 'Ana', away: true }], c: [{ junk: 1 }] }))
      .toEqual([{ userId: 'b', name: 'Ana', away: true }, { userId: 'a', name: 'Bo', away: false }]);
  });

  it('joins a private topic, says who is there, and leaves', async () => {
    const { channels, client } = fake(), seen: Viewer[][] = [];
    const joined = cloudLive(client).presence('presence:p1', { userId: 'a', name: 'Bo' }, (p) => seen.push(p));
    await settled();
    const [c] = channels;
    expect([c.name, c.options]).toEqual(['presence:p1', { config: { private: true, presence: { key: 'a' } } }]);
    c.status!('SUBSCRIBED');
    joined.away(true);
    expect(c.tracked).toEqual([{ userId: 'a', name: 'Bo', away: false }, { userId: 'a', name: 'Bo', away: true }]);
    c.state = { z: [{ userId: 'z', name: 'Zed', away: false }] };
    c.on.presence();
    expect(seen.at(-1)).toEqual([{ userId: 'z', name: 'Zed', away: false }]);
    joined.leave();
    expect(c.removed).toBe(true);
  });

  it('joins nothing when it was left before the library arrived', async () => {
    const { channels, client } = fake();
    cloudLive(client).presence('online:w', { userId: 'a', name: 'Bo' }, () => {}).leave();
    await settled();
    expect(channels).toEqual([]);
  });

  it('in one browser is only ever oneself', () => {
    const seen: Viewer[][] = [];
    localLive(() => () => {}).presence('presence:p1', { userId: 'a', name: 'Bo' }, (p) => seen.push(p)).away(true);
    expect(seen.at(-1)).toEqual([{ userId: 'a', name: 'Bo', away: true }]);
  });
});

describe('watching', () => {
  it('looks again on a change and every so often, until stopped', async () => {
    vi.useFakeTimers();
    const { channels, client } = fake(), changed = vi.fn();
    const stop = cloudLive(client, 1000).watch(changed);
    await vi.advanceTimersByTimeAsync(0);
    channels[0].on.comments();
    channels[0].on.notifications();
    await vi.advanceTimersByTimeAsync(1000);
    expect(changed).toHaveBeenCalledTimes(3);
    stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(changed).toHaveBeenCalledTimes(3);
    expect(channels[0].removed).toBe(true);
  });
});
