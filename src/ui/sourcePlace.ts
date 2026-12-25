// Where a selected chart's source floats: over the page on the right, so no chart moves or changes size, and clear of the
// chart it is about wherever there is room above or below it.

export const SOURCE_WIDTH = 340;
const EDGE = 16;
/** Under the workspace's first line, and over the prompt box. */
const TOP = 52, BOTTOM = 96;
/** Off the chart, with room for the buttons on its top edge. */
const GAP = 24;
/** Less than this shows too little to read. */
const LEAST = 160;
const MOST = 480;

export function sourcePlace(chart: { top: number; bottom: number; right: number } | null, view: { width: number; height: number }): { top: number; maxHeight: number } {
  const whole = { top: TOP, maxHeight: Math.min(MOST, Math.max(LEAST, view.height - TOP - BOTTOM)) };
  const beside = !chart || chart.right <= view.width - EDGE - SOURCE_WIDTH || chart.bottom <= TOP || chart.top >= view.height - BOTTOM;
  if (beside) return whole;
  const above = chart.top - GAP - TOP, below = view.height - BOTTOM - (chart.bottom + GAP);
  if (Math.max(above, below) < LEAST) return whole;
  return above >= below ? { top: TOP, maxHeight: Math.min(MOST, above) } : { top: chart.bottom + GAP, maxHeight: Math.min(MOST, below) };
}
