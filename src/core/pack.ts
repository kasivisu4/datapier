// The contract between the domain-neutral core and a Domain pack.
// Everything field-specific (names, Definitions, metrics, charts, prompts, sample data)
// lives behind this interface. The core, engine and UI never name a domain.
import type { Brief, BriefField, CheckResult, DatasetProfile } from './types';
import type { ChartSpec, TimeUnit } from './chartSpec';

/** @guide sql 10 What to query
 * `raw` is the file as it was opened. Beside it is a view that follows the [Brief](brief): its definitions are applied, and rows the Brief leaves out are gone. Use the view to get the same numbers as the charts.
 */

/** The table every loaded file becomes. Never changed after loading. */
export const RAW_TABLE = 'raw';

/** The view of the cleaning query, when there is one. The definitions then read it, and not the file. */
export const SILVER_VIEW = 'silver';
/** What a pack's SQL reads: the file, or what the cleaning query makes of it. */
export const sourceOf = (brief: Pick<Brief, 'silver'>) => (brief.silver ? SILVER_VIEW : RAW_TABLE);

/** The rows one step has that the next leaves out. Copies count: a row kept once of two is left out once. */
export const leftOutSql = (view: string, columns: string[], from: string = RAW_TABLE) => {
  const list = columns.map(quoteIdent).join(', ');
  return `SELECT ${list}\nFROM ${from}\nEXCEPT ALL\nSELECT ${list}\nFROM ${quoteIdent(view)}`;
};

export type ColumnKind = 'date' | 'number' | 'text' | 'any';

export function kindOf(type: string): ColumnKind {
  const t = type.toUpperCase();
  if (/DATE|TIME/.test(t)) return 'date';
  if (/INT|DOUBLE|FLOAT|DECIMAL|REAL|NUMERIC|HUGEINT/.test(t)) return 'number';
  if (/VARCHAR|TEXT|STRING|ENUM/.test(t)) return 'text';
  return 'any';
}

export interface RoleSpec {
  id: string;
  label: string;
  kind: ColumnKind;
  /** Column-name patterns used for the rule-based draft. */
  patterns: RegExp[];
  affectsNumbers: boolean;
}

export interface DerivedColumn {
  name: string;
  type: string;
  /** The Brief fields that decide it. */
  from: string[];
  meaning: string;
  /** For a date cut to the start of a period: which. */
  grain?: TimeUnit;
}

/** @guide checks 0
 * Checks look for problems in the data each time the dashboard is built. They are fixed queries, not an AI's opinion. The result is at the top of the dashboard, and [[Review]], in Build, has the details.
 *
 * On any data, DataPier looks for rows that are there twice, and for a few negative values in a column that is normally zero or more by its name, such as a price, a count or a duration. It also looks for an ID that is on one row nearly every time, such as a `ticket_id` with a few repeats. Those are only **worth a look**: a refund can be right. A column where many values are negative is left alone.
 *
 * Under a result that needs a look are a few of its rows. [[Open in SQL]] shows them all. These examples are only shared with a model or agent that may see values.
 *
 * A check that passes is no proof that a number is right: it only means that this problem wasn't found.
 */

export interface CheckSpec {
  id: string;
  label: string;
  /** Returns one row. */
  sql: string;
  evaluate: (row: Record<string, unknown>) => Omit<CheckResult, 'id' | 'label' | 'examples'>;
  /** The rows that don't pass: every one, for the SQL tab, and how the first few are written beside the result. */
  rows?: { sql: string; /** What the examples are read from, when it isn't the rows themselves. */ few?: string; say: (rows: Record<string, unknown>[]) => string };
  /** The column whose negative values it already looks at. */
  looksBelowZero?: string;
  /** The ID column whose repeats it already looks at. */
  looksForRepeats?: string;
}

/**
 * A governed number the pack publishes: the semantic layer. Charts, answers and the model refer to it
 * by id instead of rewriting its formula.
 */
export interface Measure {
  id: string;
  /** Its name, e.g. "Conversion rate". */
  label: string;
  /** The axis title, if it should differ from the name, e.g. "Conversion rate (%)". */
  axis?: string;
  /** An aggregate SQL expression over the view. */
  sql: string;
  unit: '%' | 'count' | 'number';
  /** What goes around its value when it is written on a chart, e.g. "$" and "M" for millions of dollars. */
  written?: { before?: string; after?: string };
  /**
   * A sum or count: its value over every row is the total of the categories, not something they spread
   * around. "vs average" compares these with the average per category instead.
   */
  additive?: boolean;
  /**
   * A share of rows that something happens to as time passes, so newer months show too little of it. A forecast then
   * goes by age instead of continuing the months. `base` and `hits` are aggregates over the view; `asOf` is the day
   * the data was made, an aggregate over a table.
   */
  matures?: {
    base: string; hits: string; asOf: { of: string; from: string };
    /** Months before it can happen at all. Until then a month says nothing, and its line is dashed. */
    after: number;
    /** What its age is counted from, e.g. "months since the order was placed". */
    since: string;
    /** Said under a chart of it over time, so that a fall in recent months isn't read as an improvement. Left out while there is no such fall (core/maturing.ts). */
    note: string;
  };
  /** Brief fields it rests on, for trust labels. */
  uses: string[];
}

/** Something worth predicting for each row, and what the pack knows about doing that honestly. */
export interface PredictTarget {
  id: string;
  /** Completes "Predict …", e.g. "which orders are returned". */
  label: string;
  /** Completes "4% were …", e.g. "returned". */
  outcome: string;
  /** Exactly what the prediction means, for a person to agree with before training. */
  means: string;
  /** A yes/no expression over the view. */
  sql: string;
  /** Brief fields it rests on. */
  uses: string[];
  /** Columns the outcome is made from, or that are only known after it: never inputs. */
  notInputs: { column: string; why: string }[];
  /** Columns left out until a person ticks them, and why. */
  doubts: { column: string; why: string }[];
  /** Inputs that aren't columns of the file, worked out over the view. Always used. */
  extra: { name: string; label: string; sql: string }[];
  /** The date column that says which rows are newest. */
  time?: string;
  /** For an outcome that builds up as a row gets older: it is predicted by an age. `input` is the extra that holds the age; `at`, `low` and `high` are in its unit. */
  horizon?: { months: number; choices: number[]; /** What the months are counted from: "after being placed". */ after: string; input: string; at: number; low: number; high: number };
  /** Keeps rows old enough to show the outcome at all. */
  enough?: { sql: string; what: string; why: string };
  /** What a test on this data can't show, for a person to judge. */
  assumes?: string;
}

/** A chart a pack builds from the Brief, as a Chart spec. Charts name roles and measures, so they follow the Brief. */
export interface PackChart {
  id: string;
  title: string;
  /** Brief fields this chart depends on, for its trust label. */
  uses: string[];
  spec: ChartSpec;
}

export interface Kpi {
  id: string;
  label: string;
  /** An aggregate SQL expression over the view. */
  sql: string;
  format: 'int' | 'money' | 'pct' | 'number';
  /** The rest is for its help: what it says in one sentence, and how it is worked out, in words. */
  means: string;
  formula: string;
  /** What one row is: "One order". */
  grain: string;
  /** Brief fields it rests on, for its status. */
  uses: string[];
}

export interface ImpactMetric {
  metric: string;
  unit: '%' | 'count';
  /** One row with a column `v`, read from the view. */
  sql: string;
}

/**
 * A definition of the Brief as a Filter: the rows it means, ready to put in a preset. `reads` are the columns it is worked
 * out from, and `takes` says whether it already settles what a value in them means.
 */
export interface DefinitionSlice {
  /** The Brief field it stands for. */
  field: string;
  /** The rows, in words: "Late orders". */
  name: string;
  filter: { column: string; keep?: string[]; min?: string; max?: string; label?: string };
  reads: string[];
  /** A pattern, as text: the values in those columns whose meaning it settles. */
  takes: string;
}

/**
 * Values that belong together under a name people use. This is data about a field, so it is written in a Domain pack, never
 * in the code that reads it (core/groupings.ts).
 */
export interface Group {
  /** "North". */
  name: string;
  /** The rows in it, in words, if the name alone doesn't say it: "Late orders". */
  rows?: string;
  /** The values, each as it can be written. Capitals don't count. */
  values?: string[];
  /** Or a pattern the values fit, as text. */
  match?: string;
  /** Rows someone should look into, so they go well with a high amount. */
  watch?: true;
}

/** A column's values put in groups, the most useful group first. */
export interface Grouping {
  /** The Brief's role, or the column. */
  on: { role: string } | { column: string };
  /** What the groups are: "Region". */
  name: string;
  groups: Group[];
  /** Values it knows that are in no group. */
  rest?: string[];
  /** The share of the column's values it has to know (0 to 1), so that it isn't used on values that only look alike. */
  covers?: number;
}

export interface DomainPack {
  id: string;
  /** Raised when a change alters the SQL it writes: its view, definitions or measures (spec/versions.ts). */
  version: number;
  label: string;
  /** Name of the view compiled from the Brief, e.g. what one row is. */
  viewName: string;
  /** 0..1: how well this pack fits the profiled data. */
  fit(profile: DatasetProfile): number;
  roles: RoleSpec[];
  draftFields(profile: DatasetProfile): BriefField[];
  /** Definitions depend on which roles are mapped. */
  definitionFields(roles: Record<string, string | null>, profile: DatasetProfile): BriefField[];
  /** The SELECT behind the view. Every chart, Check and question reads the view. */
  compileSelect(brief: Brief): string;
  derivedColumns: DerivedColumn[];
  /** Brief fields that decide which rows are in the view at all. */
  viewFilters: string[];
  impactMetric(fieldId: string): ImpactMetric;
  checks(brief: Brief): CheckSpec[];
  /** The governed numbers, for the current Brief. */
  measures(brief: Brief): Measure[];
  charts(brief: Brief): PackChart[];
  /** What a model can be trained to predict for each row, besides any plain column. */
  targets?(brief: Brief, profile: DatasetProfile, months?: number): PredictTarget[];
  kpis(brief: Brief): Kpi[];
  /** Definitions that say which rows are of a kind. */
  slices?(brief: Brief): DefinitionSlice[];
  /** Named groups of a column's values. Suggested filters are made from these. */
  groupings?: readonly Grouping[];
  /** A pattern, as text: number columns, by name, that say where or when and not how much. "High" means nothing for them. */
  notAmounts?: string;
  suggestedQuestions(brief: Brief): string[];
  sqlExamples(brief: Brief): { label: string; sql: string }[];
  /** Extra guidance for the model, e.g. which formula to use for a rate. */
  promptNotes: string;
  /** `url` is a path inside public/, without a leading slash. */
  samples: { label: string; description: string; fileName: string; url: string }[];
}

export const quoteIdent = (col: string) => `"${col.replaceAll('"', '""')}"`;
