// Training a model by reference: what is saved for the model runner, and what comes back. Pure.
import { quoteIdent, RAW_TABLE, SILVER_VIEW } from './pack';

/** Stands for a snapshot saved beside the runner. `kind` leaves room for one on another machine. */
export interface DataRef { kind: 'local'; id: string; hash: string; rows: number }

/** A column of a snapshot. `sql` works it out from the Brief's view; without it, the view's column of that name. */
export interface SnapshotColumn { name: string; type: 'number' | 'whole' | 'text' | 'date' | 'yes_no'; sql?: string }

export interface TrainSettings {
  target: string;
  features: string[];
  task: 'yes_no' | 'number';
  /** `auto`: AutoGluon trains several models and mixes them. `linear`: one simple model. */
  algorithm: 'auto' | 'linear';
  /** Test on the newest rows by this date, instead of random ones. */
  timeColumn?: string;
  /** A yes/no column: only its yes rows are learned from and tested on. */
  trainOn?: string;
  /** Learn from rows of every age, and predict with the age `input` set to `at`; tested on rows aged `low` to `high`. */
  horizon?: { input: string; at: number; low: number; high: number };
}

/** Rows from the lowest predictions to the highest: what was predicted, and what happened. `total`: for a yes/no, how many were a yes. */
export interface Group { rows: number; total: number; predicted: number; actual: number }

interface Measured { loss: number; predicted: number; /** 0.5 is a coin flip, 1 puts every yes above every no. With a horizon, only rows of one month are compared. */ ranking?: number }
export interface TrainResult {
  rows: { all: number; left_out: number; unknown: number; trained: number; tested: number };
  split: { by: 'time' | 'random' | 'months'; trained_to?: string; tested_from?: string; tested_to?: string; months?: number; of?: number };
  inputs: string[];
  /** Inputs with one value in every row. */
  ignored: string[];
  actual: number;
  model: Measured;
  /** Simple guesses to beat, on the same rows: the average for everyone, and the best single input alone. */
  average: Measured & { beaten: boolean };
  single: Measured & { beaten: boolean; input: string };
  /** For `auto`: the mix is kept only when it is clearly better than the simple model on the same rows. */
  chosen?: 'auto' | 'linear';
  simple?: Measured;
  mixture?: Measured;
  /** What AutoGluon trained, with each one's share of the mix. */
  tried?: { name: string; loss: number; share: number }[];
  groups: Group[];
  /** How many tested rows were a yes. */
  yes?: number;
  /** With a horizon: the tested rows about that old, which is what the prediction is about. */
  near?: { rows: number; yes: number; predicted: number; actual: number; groups: Group[] };
  drivers: { input: string; effect: number }[];
}

export type Job = { id: string } & (
  | { state: 'working'; step: string; n: number; of: number; /** The runner doesn't answer just now. */ lost?: boolean }
  | { state: 'completed'; model_id: string; result: TrainResult }
  | { state: 'failed'; error: string }
  | { state: 'cancelled' }
);

/** Each row's place in the file, to put its prediction back: an ID can be there twice, a place can't. */
export const ROW = '_row';
const PLACE = '__datapier_place';
const TYPES: Record<SnapshotColumn['type'], string> = { number: 'DOUBLE', whole: 'BIGINT', text: 'VARCHAR', date: 'DATE', yes_no: 'BOOLEAN' };

/** The rows of the Brief's view with only these columns, and each row's place in the file. `select` is what the view is made from. */
export function snapshotSql(select: string, columns: SnapshotColumn[]): string {
  if (columns.some((c) => c.name === ROW)) throw new Error(`A column can't be called ${ROW}: DataPier uses that name for the row's place.`);
  // With a cleaning query the definitions read what it gives, whose rows have places of their own.
  const from = new RegExp(`\\bFROM ${SILVER_VIEW}\\b`).test(select) ? SILVER_VIEW : RAW_TABLE;
  return [
    `WITH ${from} AS (SELECT rowid AS ${PLACE}, * FROM main.${from}), brief AS (${select})`,
    `SELECT ${[`${PLACE} AS ${ROW}`, ...columns.map((c) => `CAST(${c.sql ?? quoteIdent(c.name)} AS ${TYPES[c.type]}) AS ${quoteIdent(c.name)}`)].join(', ')} FROM brief`,
  ].join('\n');
}
