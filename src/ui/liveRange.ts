// A range filter that follows the hand while it drags. The charts and numbers are narrowed at once, a few times a
// second at most, by a passing selection on the dashboard; the filter itself is set once, when the hand lets go,
// so Undo takes the whole drag back in one step.

/** How often, at most, a drag narrows the dashboard: often enough to feel live, seldom enough not to pile up queries. */
export const LIVE_EVERY = 100;

export interface LiveRange<T> {
  /** The hand moved here. */
  move(v: T): void;
  /** The hand let go: set the filter once, to where it ended. Resolves when that is done. */
  release(): Promise<void>;
}

/**
 * `preview(v)` narrows the dashboard for now, `preview(null)` stops; `commit(v)` sets the filter. Previews come at most
 * once every `every` ms, always with the latest place, and the last place is always shown. Nothing previews after release.
 * The passing selection stays until the filter is set, so nothing flashes in between.
 */
export function liveRange<T>({ preview, commit, every = LIVE_EVERY, now = () => performance.now() }: {
  preview: (v: T | null) => void; commit: (v: T) => unknown; every?: number; now?: () => number;
}): LiveRange<T> {
  let latest: { v: T } | null = null, shown: T | undefined, last = -Infinity, done = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const show = () => {
    timer = undefined;
    if (done || !latest || latest.v === shown) return;
    shown = latest.v;
    last = now();
    preview(latest.v);
  };
  return {
    move(v) {
      if (done) return;
      latest = { v };
      if (timer !== undefined) return;
      const wait = last + every - now();
      if (wait <= 0) show(); else timer = setTimeout(show, wait);
    },
    async release() {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (!latest) return;
      try { await commit(latest.v); } finally { if (shown !== undefined) preview(null); }
    },
  };
}
