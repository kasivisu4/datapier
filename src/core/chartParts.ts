// The parts of a drawn chart someone can select by clicking them, and where each is changed. Pure: it knows the names
// Observable Plot gives the groups it draws, not the drawing.
import type { EDITOR_TABS } from './chartEdit';

export type InspectorTab = (typeof EDITOR_TABS)[number]['id'];

/** @guide charts 3 Click any part of a chart
 * Click a chart's title, an axis, its average line, a note or its color legend to select it. Its name shows at the top of the card, and [[Edit]] beside it opens the right options. Tab and Enter do the same.
 *
 * A bar, a dot, a point on a line or a row of a list works like that too, and narrows every other chart to it. Click it again to let go.
 */
export const CHART_PARTS = [
  { id: 'title', label: 'Title', tab: 'style' },
  { id: 'x', label: 'X axis', tab: 'style' },
  { id: 'y', label: 'Y axis', tab: 'style' },
  { id: 'legend', label: 'Color legend', tab: 'style' },
  { id: 'line', label: 'Reference line', tab: 'mark' },
  { id: 'note', label: 'Note', tab: 'mark' },
  { id: 'marks', label: 'Marks', tab: 'mark' },
] as const satisfies readonly { id: string; label: string; tab: InspectorTab }[];
export type PartId = (typeof CHART_PARTS)[number]['id'];

/** What is selected on the dashboard: a part of one chart. `name`: which of its marks, such as "B" or "Jun 2024". */
export interface SelectedPart { tile: string; part: PartId; name?: string; /** Selecting it narrows nothing: a row of a table, or a number. */ still?: boolean }

export const partInfo = (id: PartId) => CHART_PARTS.find((p) => p.id === id)!;
/** "Y axis", or the name of the mark itself. */
export const partWords = (p: Pick<SelectedPart, 'part' | 'name'>) => p.name ?? partInfo(p.part).label;

/** How the label of a line the data is compared with starts, on the chart. */
const LINE_LABEL = /^\s*[┄─-]/;
const MARKS = new Set(['bar', 'rect', 'dot', 'line', 'area', 'cell', 'interval-x', 'interval-y']);

/** The part a drawn group belongs to, by its label and, for text, what it says. Null for the grid, tooltips and anything else. */
export function partOfGroup(label: string, text = ''): PartId | null {
  if (label.startsWith('x-axis')) return 'x';
  if (label.startsWith('y-axis')) return 'y';
  if (label === 'rule') return 'line';
  if (label === 'text') return LINE_LABEL.test(text) ? 'line' : 'note';
  return MARKS.has(label) ? 'marks' : null;
}
