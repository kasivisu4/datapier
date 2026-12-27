// What arrives by itself: word that a thread or a notification changed, and who else is viewing a Data Product. On
// Supabase it is Realtime, which sends each person only what they may select; in memory the store tells us itself.
// Only "look again" is taken from a message: what is shown is always asked of the store.
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';

export interface Viewer { userId: string; name: string; /** Their tab is hidden. */ away: boolean }
export interface Presence { away(away: boolean): void; leave(): void }
export interface Live {
  watch(changed: () => void): () => void;
  /** Who else is on a topic: `presence:<product>` or `online:<workspace>`. Not recorded anywhere: it is known only while the tab is open. */
  presence(topic: string, me: { userId: string; name: string }, on: (people: Viewer[]) => void): Presence;
}

export type LiveClient = Pick<SupabaseClient, 'channel' | 'removeChannel' | 'realtime'>;

/** In case Realtime can't be reached, or is switched off for the project. */
export const POLL_MS = 30_000;

/** One person for each, however many tabs they have open. Away only when every one is. */
export function viewers(state: Record<string, unknown[]>): Viewer[] {
  const out = new Map<string, Viewer>();
  for (const x of Object.values(state).flat() as Partial<Viewer>[]) {
    if (typeof x.userId !== 'string' || typeof x.name !== 'string') continue;
    out.set(x.userId, { userId: x.userId, name: x.name.slice(0, 200), away: (out.get(x.userId)?.away ?? true) && x.away === true });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function cloudLive(client: () => Promise<LiveClient>, every = POLL_MS): Live {
  let made = 0;
  /** A channel once the library is here, or nothing when it was given up meanwhile. */
  function channel(name: string, options: Parameters<LiveClient['channel']>[1], set: (c: RealtimeChannel) => void) {
    let gone = false, held: RealtimeChannel | null = null, from: LiveClient | null = null;
    void client().then(async (c) => {
      // Private topics are joined as the person signed in.
      await c.realtime.setAuth();
      if (gone) return;
      from = c;
      held = c.channel(name, options);
      set(held);
    }).catch(() => {});
    return () => { gone = true; if (held) void from!.removeChannel(held); };
  }
  return {
    watch(changed) {
      const stop = channel(`discussion:${Date.now()}:${++made}`, undefined, (c) => {
        for (const table of ['comments', 'notifications']) c.on('postgres_changes', { event: '*', schema: 'public', table }, () => changed());
        c.subscribe();
      });
      const timer = setInterval(() => { if (typeof document === 'undefined' || document.visibilityState === 'visible') changed(); }, every);
      return () => { clearInterval(timer); stop(); };
    },
    presence(topic, me, on) {
      let away = false, joined: RealtimeChannel | null = null;
      const say = () => void joined?.track({ ...me, away });
      on([{ ...me, away }]);
      const stop = channel(topic, { config: { private: true, presence: { key: me.userId } } }, (c) => {
        c.on('presence', { event: 'sync' }, () => { const there = viewers(c.presenceState()); on(there.length ? there : [{ ...me, away }]); });
        c.subscribe((status) => { if (status === 'SUBSCRIBED') { joined = c; say(); } });
      });
      return { away: (x) => { if (x !== away) { away = x; say(); } }, leave: () => { joined = null; stop(); } };
    },
  };
}

/** One account, in one tab: it is the only viewer there is. */
export const localLive = (watch: (changed: () => void) => () => void): Live => ({
  watch,
  presence(_topic, me, on) {
    on([{ ...me, away: false }]);
    return { away: (away) => on([{ ...me, away }]), leave: () => {} };
  },
});
