// Explore's filters beside the charts: open, or folded to a button just over that place. Never moved elsewhere on the page.

export const FILTERS_KEY = 'datapier.filters';

/** Open where there is room for both, until the person opens or closes them. Any saved word but 'open' is closed, as before. */
export const railStart = (kept: string | null, width: number) => (kept ? kept === 'open' : width >= 1280);

/** A chart's options take the room the filters had, unless the window has room for both. */
export const crowded = (inspecting: boolean, width: number) => inspecting && width < 1600;

export interface Rail {
  /** What the person chose, and what is saved. */
  open: boolean;
  /** Opened over a chart's options that had folded them away. Lasts while the options are open; never saved. */
  peek: boolean;
}

/** Whether the filters are open beside the charts, or folded to their tab. */
export const railShown = (r: Rail, crowd: boolean) => r.open && (!crowd || r.peek);

/**
 * The filters' toggle. Opening saves 'open', and over a chart's options shows them anyway. Folding saves 'closed', except
 * where the options folded them first: then it only ends the peek, and they open again when the options close.
 */
export function toggleRail(r: Rail, crowd: boolean): Rail & { save?: 'open' | 'closed' } {
  if (railShown(r, crowd)) return crowd ? { open: r.open, peek: false } : { open: false, peek: false, save: 'closed' };
  return { open: true, peek: crowd, ...(r.open ? {} : { save: 'open' as const }) };
}
