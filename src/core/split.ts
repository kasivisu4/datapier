// How a page is shared between the dashboard and the panel beside or below it. Pure: the drawing is in ui/split.tsx.

export type Side = 'right' | 'bottom';
/** Where the panel goes, and the share of the page it takes on each side, from 0 to 1. */
export interface Split { side: Side; right: number; bottom: number }

export const DEFAULT_SPLIT: Split = { side: 'right', right: 0.38, bottom: 0.45 };
const LIMITS: Record<Side, [number, number]> = { right: [0.26, 0.6], bottom: [0.25, 0.75] };
/** Narrower than this, two columns can't both be read, so the panel goes below. */
export const TWO_COLUMNS = 860;

export const clampShare = (side: Side, share: number) => Math.min(LIMITS[side][1], Math.max(LIMITS[side][0], share));
export const sideFor = (split: Split, width: number): Side => (width < TWO_COLUMNS ? 'bottom' : split.side);

/** What was kept, or the default for anything that isn't there or can't be right. */
export function readSplit(kept: string | null): Split {
  let was: Partial<Split> = {};
  try { was = (JSON.parse(kept ?? '{}') as Partial<Split> | null) ?? {}; } catch { /* Not ours: start over. */ }
  const share = (side: Side) => (typeof was[side] === 'number' && Number.isFinite(was[side]) ? clampShare(side, was[side]) : DEFAULT_SPLIT[side]);
  return { side: was.side === 'bottom' ? 'bottom' : 'right', right: share('right'), bottom: share('bottom') };
}
