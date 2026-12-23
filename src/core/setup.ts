// Setting up a model: what can be predicted, from which columns, and what each choice means. Pure; the app runs the SQL.
import { valueOf } from './brief';
import { textSql } from './dialect';
import { kindOf, quoteIdent as q, type DomainPack, type PredictTarget } from './pack';
import { ROW, snapshotSql, type SnapshotColumn, type TrainResult, type TrainSettings } from './training';
import type { Brief, ColumnProfile, DatasetProfile } from './types';

export interface SetupContext { brief: Brief; pack: DomainPack; profile: DatasetProfile }

/** What a person or an AI chose. Everything else about it is worked out from the data and the Brief. */
export interface Setup {
  /** A pack's target, or a column. */
  target: string;
  /** For a column of categories: the one that counts as yes. */
  yes?: string;
  inputs: string[];
  algorithm: TrainSettings['algorithm'];
  /** For an outcome that builds up with age: predict it at this many months. */
  months?: number;
  by: 'user' | 'model';
}

/** A target, ready to be trained on. */
export interface Goal extends PredictTarget {
  task: TrainSettings['task'];
  /** The categories to choose a yes from. */
  values?: string[];
  yes?: string;
}

const MOST_CATEGORIES = 20;
const isIdName = (name: string) => /(^|[_ ])(id|uuid|key)$/i.test(name) || /[a-z]Id$/.test(name);
/** Different on almost every row, so there is nothing to learn from it. */
const isId = (c: ColumnProfile, rows: number) => c.distinct > rows / 2 && (isIdName(c.name) || kindOf(c.type) === 'text');
/** What a model can read: a list, a time of day or a span isn't a number, a date or a category. */
const typeOf = (c: ColumnProfile): SnapshotColumn['type'] | null => {
  if (/^BOOL/i.test(c.type)) return 'yes_no';
  if (/\[|^(STRUCT|MAP|LIST|INTERVAL|TIME$|TIME )/i.test(c.type)) return null;
  const kind = kindOf(c.type);
  return kind === 'any' ? null : kind;
};

/** The Brief's date column, to test on the newest rows: how a model does on rows still to come. */
function newestBy({ brief, profile }: SetupContext): string | undefined {
  const dated = brief.order.map((id) => brief.fields[id]).filter((f) => f.kind === 'role').map((f) => profile.columns.find((c) => c.name === valueOf(brief, f.id)));
  return dated.find((c) => c && typeOf(c) === 'date' && c.distinct >= 5)?.name;
}

/** Columns that can be predicted: a yes/no, a few categories (one of them against the rest), or a number. */
const canPredict = (c: ColumnProfile, rows: number) => {
  const type = typeOf(c);
  if (type === 'yes_no') return true;
  if (type === 'text') return c.distinct >= 2 && c.distinct <= MOST_CATEGORIES && !!c.top?.length;
  return type === 'number' && c.distinct >= 2 && !isId(c, rows) && !isIdName(c.name);
};

/** Everything that can be predicted: the pack's own targets first. */
export function goalsOf(ctx: SetupContext): { id: string; label: string }[] {
  const own = (ctx.pack.targets?.(ctx.brief, ctx.profile) ?? []).map(({ id, label }) => ({ id, label }));
  return [...own, ...ctx.profile.columns.filter((c) => canPredict(c, ctx.profile.rows) && !own.some((o) => o.id === c.name)).map((c) => ({ id: c.name, label: c.name }))];
}

export function goalOf(ctx: SetupContext, id: string, yes?: string, months?: number): Goal | null {
  const own = ctx.pack.targets?.(ctx.brief, ctx.profile, months).find((t) => t.id === id);
  if (own) return { ...own, task: 'yes_no' };
  const c = ctx.profile.columns.find((x) => x.name === id);
  if (!c || !canPredict(c, ctx.profile.rows)) return null;
  const base = { id, uses: [], notInputs: [], doubts: [], extra: [], time: newestBy(ctx) };
  if (typeOf(c) === 'yes_no') return { ...base, task: 'yes_no', label: `which rows have ${id}`, outcome: `${id}: yes`, means: `Rows where ${id} is yes.`, sql: q(id) };
  if (typeOf(c) === 'number' && c.distinct > 2) return { ...base, task: 'number', label: id, outcome: id, means: `The value of ${id} for each row.`, sql: q(id) };
  // Two numbers, or categories: the rarer of two is usually the one worth finding.
  const values = typeOf(c) === 'number' ? [c.max!, c.min!] : [...c.top!].sort((a, b) => a.n - b.n).map((t) => t.value);
  const chosen = yes != null && values.includes(yes) ? yes : typeOf(c) === 'number' || c.distinct === 2 ? values[0] : values.at(-1)!;
  return {
    ...base, task: 'yes_no', values, yes: chosen, label: `which rows have ${id} = ${chosen}`, outcome: `${id} = ${chosen}`, means: `Rows where ${id} is ${chosen}, against every other row.`,
    sql: typeOf(c) === 'number' ? `${q(id)} = ${Number(chosen)}` : `CAST(${q(id)} AS VARCHAR) = ${textSql(chosen)}`,
  };
}

export interface InputChoice { /** Can't be left out. */ always?: boolean; name: string; label?: string; type: SnapshotColumn['type']; sql?: string; /** Why it is left out unless a person ticks it. */ doubt?: string }

/** The columns to choose inputs from. `leaks` are those that almost give the outcome away (`leakSql`). */
export function inputsFor(goal: Goal, { profile }: SetupContext, leaks: string[] = []): InputChoice[] {
  const never = new Set([goal.id, goal.time, ...goal.notInputs.map((x) => x.column)]);
  const columns = profile.columns.flatMap((c): InputChoice[] => {
    const type = typeOf(c);
    if (!type || never.has(c.name)) return [];
    const doubt = leaks.includes(c.name) ? 'Almost gives the answer away. Tick it only if it is known beforehand.'
      : goal.doubts.some((d) => d.column === c.name) ? goal.doubts.find((d) => d.column === c.name)!.why
      : isId(c, profile.rows) ? 'Different on almost every row.'
        : c.distinct < 2 ? 'The same in every row.'
          : type === 'date' ? 'A date. Later rows would fall outside what the model saw.' : undefined;
    return [{ name: c.name, type, ...(doubt ? { doubt } : {}) }];
  });
  return [...columns, ...goal.extra.map((x): InputChoice => ({ ...x, type: 'number', always: true }))];
}

/** Columns that are never inputs, and why. */
export const neverInputs = (goal: Goal): { column: string; why: string }[] => [
  ...goal.notInputs, ...(goal.time ? [{ column: goal.time, why: goal.horizon ? 'Gives each row its age, and the months to test on.' : 'Decides which rows are newest, to test on.' }] : []),
];

/** Names for the columns DataPier adds to the saved data, which must not hide one of the file's. */
function addedNames({ profile }: SetupContext) {
  const taken = new Set(profile.columns.map((c) => c.name.toLowerCase()));
  const free = (name: string): string => (taken.has(name) ? free(`${name}_`) : name);
  return { outcome: free('outcome'), oldEnough: free('old_enough'), newest: free('row_date') };
}

/** The columns to save and the settings to train with. */
export function trainingOf(setup: Setup, goal: Goal, ctx: SetupContext): { columns: SnapshotColumn[]; settings: TrainSettings } {
  const names = addedNames(ctx), offered = inputsFor(goal, ctx);
  const inputs = offered.filter((x) => x.always || setup.inputs.includes(x.name));
  return {
    columns: [
      ...inputs.map(({ name, type, sql }): SnapshotColumn => ({ name, type, ...(sql ? { sql } : {}) })),
      { name: names.outcome, type: goal.task === 'yes_no' ? 'yes_no' : 'number', sql: goal.sql },
      ...(goal.time ? [{ name: names.newest, type: 'date' as const, sql: q(goal.time) }] : []),
      ...(goal.enough ? [{ name: names.oldEnough, type: 'yes_no' as const, sql: goal.enough.sql }] : []),
    ],
    settings: {
      target: names.outcome, features: inputs.map((x) => x.name), task: goal.task, algorithm: setup.algorithm,
      ...(goal.time ? { timeColumn: names.newest } : {}), ...(goal.enough ? { trainOn: names.oldEnough } : {}),
      ...(goal.horizon ? { horizon: { input: goal.horizon.input, at: goal.horizon.at, low: goal.horizon.low, high: goal.horizon.high } } : {}),
    },
  };
}

/** Rows to judge a leak by: plenty, and quick for a wide file. */
const SAMPLE = 20_000;
/** An input alone this good is suspicious: 1 is perfect. */
const TOO_GOOD = 0.97;

/** One row: how many rows there are, can be learned from, and are a yes. */
export function countSql(select: string, goal: Goal, ctx: SetupContext): string {
  const { columns, settings } = trainingOf({ target: goal.id, inputs: [], algorithm: 'linear', by: 'user' }, goal, ctx);
  const use = [`${q(settings.target)} IS NOT NULL`, ...(settings.trainOn ? [q(settings.trainOn)] : []), ...(settings.timeColumn ? [`${q(settings.timeColumn)} IS NOT NULL`] : [])].join(' AND ');
  return [
    `SELECT count(*) AS "all", ${settings.trainOn ? `count(*) FILTER (WHERE NOT coalesce(${q(settings.trainOn)}, false))` : '0'} AS too_new, count(*) FILTER (WHERE ${use}) AS usable,`,
    `  ${goal.task === 'yes_no' ? `count(*) FILTER (WHERE ${use} AND ${q(settings.target)})` : 'NULL'} AS yes`,
    `FROM (${snapshotSql(select, columns)})`,
  ].join('\n');
}

/**
 * For each input, how well it alone gives the outcome, from 0 to 1. For a yes/no: how well its order (or its categories'
 * averages) puts every yes on one side. For a number: how closely the two move together. Null when no input can be judged.
 */
export function leakSql(select: string, goal: Goal, ctx: SetupContext): string | null {
  const offered = inputsFor(goal, ctx).filter((x) => !x.doubt && !goal.extra.some((e) => e.name === x.name));
  // Categories with few rows each fit by luck, so they prove nothing.
  const judged = offered.filter((x) => x.type !== 'text' || ctx.profile.columns.find((c) => c.name === x.name)!.distinct <= Math.min(SAMPLE, ctx.profile.rows) / 50);
  if (!judged.length) return null;
  const { columns, settings } = trainingOf({ target: goal.id, inputs: judged.map((x) => x.name), algorithm: 'linear', by: 'user' }, goal, ctx);
  const y = `CAST(${q(settings.target)} AS DOUBLE)`, every = Math.max(1, Math.ceil(ctx.profile.rows / SAMPLE));
  const parts = judged.map(({ name, type }) => {
    // A missing value can give the answer away too, so it counts as a value of its own.
    const x = type === 'text' ? `avg(${y}) OVER (PARTITION BY ${q(name)})` : `CAST(${q(name)} AS DOUBLE)`;
    if (goal.task === 'number') return `SELECT ${textSql(name)} AS name, abs(corr(x, y)) AS score FROM (SELECT ${x} AS x, ${y} AS y FROM sampled)`;
    return `SELECT ${textSql(name)} AS name, 0.5 + abs((sum(r * y) - sum(y) * (sum(y) + 1) / 2) / nullif(sum(y) * (count(*) - sum(y)), 0) - 0.5) AS score`
      + ` FROM (SELECT y, rank() OVER (ORDER BY x NULLS FIRST) + (count(*) OVER (PARTITION BY x) - 1) / 2.0 AS r FROM (SELECT ${x} AS x, ${y} AS y FROM sampled))`;
  });
  return `WITH sampled AS MATERIALIZED (SELECT * FROM (${snapshotSql(select, columns)}) WHERE ${ROW} % ${every} = 0 AND ${q(settings.target)} IS NOT NULL)\n${parts.join('\nUNION ALL ')}`;
}

export const leaksIn = (rows: Record<string, unknown>[]): string[] => rows.filter((r) => r.score != null && Number(r.score) >= TOO_GOOD).map((r) => String(r.name));

const percent = (v: number) => `${(v * 100).toFixed(1)}%`;
const plain = (v: number) => v.toLocaleString('en-US', { maximumSignificantDigits: 4 });

/** AutoGluon's names, in words. */
const KINDS: [RegExp, string][] = [[/^Linear/, 'simple model'], [/^(LightGBM|XGBoost|CatBoost)/, 'boosted trees'], [/^(RandomForest|ExtraTrees)/, 'random forests']];

/** What an automatic model is made of, in words: its shares add up to 100%. */
function mixOf(tried: NonNullable<TrainResult['tried']>): string {
  const share = new Map<string, number>();
  for (const t of tried) if (t.share > 0) { const kind = KINDS.find(([k]) => k.test(t.name))?.[1] ?? t.name; share.set(kind, (share.get(kind) ?? 0) + t.share); }
  const parts = [...share].sort((a, b) => b[1] - a[1]).map(([kind, s]) => ({ kind, p: Math.round(s * 100) }));
  if (parts.length) parts[0].p += 100 - parts.reduce((t, x) => t + x.p, 0);
  return parts.map(({ kind, p }) => `${p}% ${kind}`).join(', ');
}

/** What a finished training is about, kept beside its result. */
export type Trained = Pick<Goal, 'task' | 'outcome' | 'label' | 'assumes'> & { what?: string; months?: number };

/** What a finished training says, in words: first whether the model is worth using, then how it did on rows it never saw. */
export function verdict(r: TrainResult, goal: Trained): { headline: string; details: string[] } {
  const { model, single, average } = r, what = goal.what ?? 'rows', alone = `${single.input} alone`;
  const number = goal.task === 'number';
  const headline = !average.beaten ? (goal.months ? 'No better than going by age only.' : 'No better than giving every row the average.')
    : !single.beaten ? `No better than ${alone}.` : !number && model.ranking! - single.ranking! < 0.03 ? `Barely better than ${alone}.` : `Better than ${alone}.`;
  const mixed = !r.tried ? [] : [r.chosen === 'auto'
    ? `AutoGluon trained ${r.tried.length} models. Its mix (${mixOf(r.tried)}) was clearly better than the simple model, so it is used.`
    : `AutoGluon trained ${r.tried.length} models, but its mix was not clearly better than the simple model. The simple one is used: it is easier to explain.`];
  if (number) {
    return { headline, details: [`On ${r.rows.tested.toLocaleString('en-US')} ${r.split.by === 'time' ? 'newer rows' : 'rows'} it never saw, it was off by ${plain(model.loss)} on average. ${alone} was off by ${plain(single.loss)}, and the average for every row by ${plain(average.loss)}.`, ...mixed] };
  }
  const test = r.near ?? { rows: r.rows.tested, yes: r.yes ?? Math.round(r.actual * r.rows.tested), predicted: model.predicted, actual: r.actual };
  const off = test.predicted / test.actual, times = (v: number) => Math.round(v * 100);
  const which = r.near ? `${what} about ${goal.months} months old, from months it never saw` : `${r.split.by === 'time' ? 'newer ' : ''}${what} it never saw`;
  return {
    headline,
    details: [
      `On ${test.rows.toLocaleString('en-US')} ${which}, it predicted ${percent(test.predicted)}. ${percent(test.actual)} were ${goal.outcome} (${test.yes.toLocaleString('en-US')}).${off > 1.25 ? ' Its percentages are too high.' : off < 0.8 ? ' Its percentages are too low.' : ''}`,
      `Shown two ${what}${r.near ? ' of the same age' : ''}, one ${goal.outcome} and one not, it gives the first a higher chance ${times(model.ranking!)} times in 100. ${alone[0].toUpperCase()}${alone.slice(1)}: ${times(single.ranking!)}. A coin flip: 50.`,
      ...mixed, ...(goal.assumes ? [goal.assumes] : []),
    ],
  };
}
