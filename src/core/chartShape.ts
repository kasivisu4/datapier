// A resolved chart: a Chart spec after roles, fields and measures are turned into columns and SQL.
// The compiler produces it; drawing and Tile facts read it. Pure.

import type { Period } from './period';

/** A column name, or a SQL expression such as a date truncated to a month. */
export type Dim = string | { sql: string };

/** Groups within a chart, drawn in the categorical palette with a legend. */
export interface ColorGroup {
  color?: Dim;
  colorLabel?: string;
  /** Colored by a number instead: one value for each mark, as SQL. */
  shade?: string;
}

export type ChartShape = (
  /** A value over time. */
  | { type: 'line-over-time'; x: Dim; y: string; yLabel: string }
  /** Upright bars: categories along the bottom. */
  | { type: 'bar-by-category'; x: Dim; y: string; yLabel: string }
  /** Sideways bars: categories down the left. `count` when the value is a count of rows. */
  | { type: 'ranked-bars'; y: Dim; x: string; xLabel: string; count?: boolean }
  /** How one number's values spread. */
  | { type: 'histogram'; x: string; xLabel: string; bins?: number }
  /** A dot per category, categories down the left, on an axis zoomed to the data. */
  | { type: 'dot-plot'; y: Dim; x: string; xLabel: string }
) & ColorGroup & {
  /** Its categories are dates, grouped so: they keep their order and are named as dates. */
  period?: Period;
  /** What its categories or dates are, for a tooltip: its axis has no title. */
  named?: string;
} & { notes?: ShapeNotes; overall?: Overall };

/**
 * What a chart's values are compared with: the value's plain aggregate (`avg(rate)`) over the quoted view.
 * Drawn as the chart's average line, or as the zero line when `relative` (the chart shows differences from
 * it). A sum or count compares with its average per category instead of the total: then `view` is a subquery
 * with one row per category, and `per` names the category.
 */
export interface Overall {
  sql: string;
  view: string;
  relative?: boolean;
  per?: string;
  /** Set when the value is a percentage, so its label says so. */
  percent?: true;
  /** What goes around the value when it is written. */
  written?: { before?: string; after?: string };
}

/** Notes, resolved: which categories to emphasize, what to write where, and where lines sit (as SQL).
 * `average` renames the chart's average line, and asks for it where it isn't drawn by default. */
export interface ShapeNotes {
  highlight?: { top?: number; bottom?: number; categories?: string[] };
  callouts: { category: string; text: string }[];
  lines: { sql: string; label: string }[];
  average?: string;
}

export type ShapeType = ChartShape['type'];

/** The column a Dim reads, when it is a plain column. */
export const dimColumn = (d: Dim): string | null => (typeof d === 'string' ? d : null);
