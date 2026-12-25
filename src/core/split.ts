// How a page is shared between the dashboard and the panel beside it (below it on a narrow screen). Pure: the drawing is in ui/split.tsx.
// The panel is beside the dashboard whenever two columns fit; only a narrow screen puts it below, as a sheet.

export type Side = 'right' | 'bottom';
/** The share of the page the panel takes on each side, from 0 to 1. Where it goes is the screen's to say, not a choice. */
export interface Split { right: number; bottom: number }

export const DEFAULT_SPLIT: Split = { right: 0.38, bottom: 0.45 };
const LIMITS: Record<Side, [number, number]> = { right: [0.26, 0.6], bottom: [0.25, 0.75] };
/** Narrower than this, two columns can't both be read, so the panel goes below. */
export const TWO_COLUMNS = 860;

export const clampShare = (side: Side, share: number) => Math.min(LIMITS[side][1], Math.max(LIMITS[side][0], share));
export const sideFor = (width: number): Side => (width < TWO_COLUMNS ? 'bottom' : 'right');

/** What was kept, or the default for anything that isn't there or can't be right. A side kept by an older version is let go. */
export function readSplit(kept: string | null): Split {
  let was: Partial<Record<Side, unknown>> = {};
  try { was = (JSON.parse(kept ?? '{}') as Partial<Record<Side, unknown>> | null) ?? {}; } catch { /* Not ours: start over. */ }
  const share = (side: Side) => { const v = was[side]; return typeof v === 'number' && Number.isFinite(v) ? clampShare(side, v) : DEFAULT_SPLIT[side]; };
  return { right: share('right'), bottom: share('bottom') };
}
