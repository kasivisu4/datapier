// A resolved chart: a Chart spec after roles, fields and measures are turned into columns and SQL.
// The compiler produces it; drawing and Tile facts read it. Pure.

/** A column name, or a SQL expression such as a date truncated to a month. */
export type Dim = string | { sql: string };

/** Groups within a chart, drawn in the categorical palette with a legend. */
export interface ColorGroup {
  color?: Dim;
  colorLabel?: string;
}

export type ChartShape = (
  /** A value over time. */
  | { type: 'line-over-time'; x: Dim; y: string; yLabel: string }
  /** Upright bars: categories along the bottom. */
  | { type: 'bar-by-category'; x: Dim; y: string; yLabel: string }
  /** Sideways bars: categories down the left. `count` when the value is a count of rows. */
  | { type: 'ranked-bars'; y: Dim; x: string; xLabel: string; count?: boolean }
  /** How one number's values spread. */
  | { type: 'histogram'; x: string; xLabel: string }
  /** A dot per category, categories down the left, on an axis zoomed to the data. */
  | { type: 'dot-plot'; y: Dim; x: string; xLabel: string }
) & ColorGroup & Reference & { notes?: ShapeNotes; overall?: Overall };

/**
 * The value's plain aggregate (`avg(rate)`) and the quoted view it runs over: the overall value, printed
 * in the legend. `relative` when the chart shows differences from it, so it sits at zero.
 */
export interface Overall {
  sql: string;
  view: string;
  relative?: boolean;
}

/** Notes, resolved: which categories to emphasize, what to write where, and where lines sit (as SQL). */
export interface ShapeNotes {
  highlight?: { top?: number; bottom?: number; categories?: string[] };
  callouts: { category: string; text: string }[];
  lines: { sql: string; label: string }[];
}

/** A line across the value axis: the overall value (SQL over the whole view), or zero for differences. */
export interface Reference {
  reference?: { sql: string; label: string } | { zero: true };
}

export type ShapeType = ChartShape['type'];

/** The column a Dim reads, when it is a plain column. */
export const dimColumn = (d: Dim): string | null => (typeof d === 'string' ? d : null);
