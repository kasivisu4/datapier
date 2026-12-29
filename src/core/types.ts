// Pure domain types. No DOM, no I/O: this folder can be lifted into any runtime.
import type { UsedMeasure } from './sharedMeasures';

export type FieldStatus = 'open' | 'assumed' | 'confirmed';

/** Who set a value. Only `user` can make a field confirmed. */
export type Source = 'user' | 'model' | 'rule';

export interface FieldOption {
  id: string;
  label: string;
  detail?: string;
  /** For a date column with one date per quarter. */
  grain?: 'quarter' | 'year';
}

/** What changes in the headline number under each option. */
export interface Impact {
  metric: string;
  unit: '%' | 'count' | '$';
  values: Record<string, number>;
  /** max - min across options, in the metric's unit */
  spread: number;
}

export interface BriefField {
  id: string;
  label: string;
  /** `role` maps a column; `definition` is a named meaning; `setting` is a choice. */
  kind: 'role' | 'definition' | 'setting';
  value: string | null;
  options: FieldOption[];
  status: FieldStatus;
  source?: Source;
  reason?: string;
  affectsNumbers: boolean;
  /** The label says nothing about the data ("Main measure"), so titles use the column's name. */
  anyColumn?: true;
  impact?: Impact;
  /** Fingerprint of the data the user saw when confirming. */
  confirmedOn?: string;
  /** Shown next to the field, e.g. after the data changed. */
  note?: string;
}

/** A column's values put in named groups, by a person who knows the data. The values are the data's own. */
export interface SavedGrouping { column: string; name: string; groups: { name: string; values: string[] }[] }

export interface Brief {
  fields: Record<string, BriefField>;
  order: string[];
  version: number;
  /** Groupings someone saved, beside the Domain pack's (core/groupings.ts). Left out: none. */
  groupings?: SavedGrouping[];
  /** The cleaning query: SQL that runs on the file before the definitions (core/silver.ts). Left out: none. */
  silver?: string;
  /** The shared measures of the workspace it uses, each as it was when it was taken (core/sharedMeasures.ts). Left out: none. */
  measures?: UsedMeasure[];
}

export type QuestionMode = 'hybrid' | 'auto' | 'grill';

/** `warning`: it may be right, and a person should look. */
export type CheckStatus = 'unchecked' | 'passed' | 'warning' | 'failed';

export interface CheckResult {
  id: string;
  label: string;
  status: CheckStatus;
  detail?: string;
  /** A few of the rows that didn't pass, by name and value. Kept apart from `detail`: not every model may see values. */
  examples?: string;
}

export interface ColumnProfile {
  name: string;
  type: string;
  nullPct: number;
  distinct: number;
  /** `distinct` is an estimate: the table is too large to count them all (core/distinct.ts). */
  approx?: true;
  min?: string;
  max?: string;
  avg?: number;
  top?: { value: string; n: number }[];
  /** The finest period the column knows: a date column with one date per quarter, or whole numbers that are years. */
  grain?: 'quarter' | 'year';
  /** It is made of a column that may say who someone is, whatever it is called now. */
  personal?: true;
}

export interface DatasetProfile {
  table: string;
  fileName: string;
  rows: number;
  /** How many rows the data has where it came from, when only the first `rows` were loaded. */
  totalRows?: number;
  columns: ColumnProfile[];
  /** Changes whenever the loaded data changes. */
  fingerprint: string;
  /** The rows stay in ClickHouse and every query runs there (a Live dataset); otherwise they are in this browser. */
  live?: boolean;
}
