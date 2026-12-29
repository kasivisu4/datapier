// How several sources become the one table the dashboard reads: a list of steps, compiled to DuckDB SQL. Each source is
// cleaned on its own (Silver), then stacked or looked up into one table (Gold), which lands where a single file's rows
// do, so nothing after it knows the difference. The same pipeline always gives the same SQL. Pure: no DOM, no I/O.
import { and, cast, column, cond, desc, eq, from, isNotNull, isNull, join, literal, Query, row_number, sql, tryCast, verbatim, type ExprNode, type SelectQuery } from '@uwdata/mosaic-sql';
import { emptyBrief } from './brief';
import { filterCondition, FilterError, type Filter } from './filter';
import { PULLED_FROM, type Pulled } from './metadata';
import { s, type Schema } from './schema';
import type { FieldInfo } from './semantic';
import { columnType, filter, only, text } from './share';
import { changesByItself, MAX_SILVER } from './silver';

/** @guide data 17 Work with several sources
 * Open more than one file at a time, and make one table of them. In [[Explore]], [[Data sources]] lists what is open: [[Add files]] or a dataset of your workspace, then say what to do with each.
 *
 * - **Add its rows** stacks the source under the first one, such as one file for each year. Columns are matched by name.
 * - **Look up columns** adds the columns of a source to each row, such as the region of a branch. Rows are never dropped: one without a match has empty columns.
 *
 * A lookup says its match rate, how many rows found nothing, and how many rows a repeated key would add. [[Combine]] then says how many rows came in and went out. It refuses, and changes nothing, when a lookup key is repeated, since each repeat would count a row twice. It also refuses a source of which only the first rows were loaded.
 *
 * In [[Build]], under [[Pipeline & Sources]], each source can be cleaned before it is combined.
 */

/** Goes up when the same pipeline would give other SQL. */
export const PIPELINE_COMPILER = 1;
export const MAX_SOURCES = 12;
export const MAX_STEPS = 50;

/** Who wrote a step, and why. */
export interface Drafted { id: string; by: 'model' | 'rule' | 'user'; reason: string }

export const CAST_TYPES = ['DATE', 'DOUBLE', 'BIGINT', 'VARCHAR'] as const;
export type CleanStep = Drafted & (
  | { op: 'cast'; column: string; to: (typeof CAST_TYPES)[number] }
  | { op: 'rename'; column: string; to: string }
  | { op: 'keepRows'; filter: Filter }
  | { op: 'mapValues'; column: string; map: { from: string; to: string }[] }
  | { op: 'dedupe'; key: string[]; keepLatestBy: string }
  | { op: 'dropColumn'; column: string }
  /** One SELECT that reads `input`, the rows of the step before it, and gives back the same columns. Guarded like any typed SQL. */
  | { op: 'sql'; sql: string });

export const CARDINALITIES = ['many-to-one', 'one-to-one'] as const;
export type JoinStep = Drafted & (
  | { op: 'union'; with: string[]; /** A column that says which source each row came from. */ tag?: string }
  /** Always a LEFT JOIN, so no row is lost. `expect`: how often a key may be there on each side. */
  | { op: 'lookup'; to: string; on: { left: string; right: string }[]; expect: (typeof CARDINALITIES)[number] });
/** What is done to the combined table, on columns of any source. These come after every union and lookup. */
export type PostJoinStep = Drafted & (
  | { op: 'keepRows'; filter: Filter }
  /** `select`: the columns to keep, in this order; all when left out. `trimSpaces`: text columns that lose the white space at both ends. */
  | { op: 'trim'; select?: string[]; trimSpaces?: string[] });
export type GoldStep = JoinStep | PostJoinStep;
export const isPostJoin = (step: GoldStep): step is PostJoinStep => step.op === 'keepRows' || step.op === 'trim';

/** One table that was read. `personal`: the column may say who someone is. Never a password: `origin` is held to addresses. `datasetId`: its id in the workspace's registry, when these rows are that dataset. */
export interface Source { id: string; name: string; columns: { name: string; type: string; personal?: true }[]; pulled: Pulled; origin?: { address?: string; query?: string }; datasetId?: string }
/** `from`: the columns it was made of, however they were renamed, so that a personal one stays marked. */
export interface GoldColumn { name: string; type: string; personal?: true; from: { source: string; column: string }[] }

export interface Pipeline {
  v: 1;
  compiler: number;
  /** What was asked for, in the person's words. '' when they put it together by hand. */
  request: string;
  sources: Source[];
  silver: { id: string; source: string; steps: CleanStep[] }[];
  /** `grain`: the columns that together name one row. [] when nobody said. */
  gold: { grain: string[]; from: string; steps: GoldStep[]; columns: GoldColumn[] };
}

/** A source while it is open: how much of it is here, and what is done to it. */
export interface OpenSource extends Source { rows: number; steps: CleanStep[]; /** It was left out when the sources were last combined, and stays out until someone says otherwise. */ leftOut?: true }
/** The sources that go into one table, as the pipeline that makes it. Their columns come with it, marks included. */
export function pipelineOf(sources: readonly OpenSource[], gold: Pick<Pipeline['gold'], 'from' | 'steps' | 'grain'>): Pipeline {
  const used = new Set([gold.from, ...gold.steps.flatMap((x) => (x.op === 'union' ? x.with : x.op === 'lookup' ? [x.to] : []))]), here = sources.filter((x) => used.has(x.id));
  return withColumns({
    v: 1, compiler: PIPELINE_COMPILER, request: '',
    sources: here.map(({ id, name, columns, pulled, origin, datasetId }) => ({ id, name, columns, pulled, ...(origin ? { origin } : {}), ...(datasetId ? { datasetId } : {}) })),
    silver: here.filter((x) => x.steps.length).map((x) => ({ id: `silver_${x.id}`, source: x.id, steps: x.steps })),
    gold: { grain: gold.grain, from: gold.from, steps: gold.steps, columns: [] },
  });
}

/** Why a pipeline can't run, the step it is about, and what was counted up to it. */
export class PipelineError extends Error {
  constructor(message: string, readonly step?: string, readonly report?: BuildReport) { super(message); }
}

// ---------- Reading one ----------

const SOURCE_ID = /^[a-z][a-z0-9_]{0,39}$/;
const sourceName: Schema<string> = {
  json: { type: 'string', pattern: SOURCE_ID.source },
  parse: (v, path = '') => (typeof v === 'string' && SOURCE_ID.test(v) ? { ok: true, value: v } : { ok: false, error: `${path} isn't the id of a source.` }),
};
const DATASET_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** An id of the registry. Never the hash of a file. */
export const registryId: Schema<string> = {
  json: { type: 'string', pattern: DATASET_ID.source },
  parse: (v, path = '') => (typeof v === 'string' && DATASET_ID.test(v) ? { ok: true, value: v } : { ok: false, error: `${path} isn't the id of a dataset.` }),
};
const TIME = /^\d{4}-\d\d-\d\dT[\d:.]+Z$/;
const time: Schema<string> = { json: { type: 'string', pattern: TIME.source }, parse: (v, path = '') => (typeof v === 'string' && TIME.test(v) ? { ok: true, value: v } : { ok: false, error: `${path} isn't a time.` }) };
/** No `?`, `#` or `@` after the slashes: a key or a password could follow (core/metadata.ts). */
const ADDRESS = /^(?!.*[?#])(?!.*\/\/[^/]*@).*$/;
const address: Schema<string> = { json: { type: 'string', maxLength: 2000, pattern: ADDRESS.source }, parse: (v, path = '') => (typeof v === 'string' && v.length <= 2000 && ADDRESS.test(v) ? { ok: true, value: v } : { ok: false, error: `${path} may hold a password or a key.` }) };

/** Which of several shapes it is, by its `op`, so that what is wrong is said about that one. */
function byOp<T>(kinds: Record<string, Schema<unknown>>): Schema<T> {
  return {
    json: { anyOf: Object.values(kinds).map((k) => k.json) },
    parse: (v, path = '') => {
      const op = (v as { op?: unknown } | null)?.op;
      if (typeof op !== 'string' || !Object.hasOwn(kinds, op)) return { ok: false, error: `${path}.op must be one of: ${Object.keys(kinds).join(', ')}.` };
      return kinds[op].parse(v, path) as { ok: true; value: T } | { ok: false; error: string };
    },
  };
}
const name = s.string({ minLength: 1, maxLength: 1000 });
const drafted = { id: s.string({ minLength: 1, maxLength: 100 }), by: s.oneOf(['model', 'rule', 'user']), reason: text(1000) };
const cleanKinds = <T>(drafted: Record<string, Schema<unknown>>) => byOp<T>({
  cast: s.object({ ...drafted, op: only('cast'), column: name, to: s.oneOf(CAST_TYPES) }),
  rename: s.object({ ...drafted, op: only('rename'), column: name, to: name }),
  keepRows: s.object({ ...drafted, op: only('keepRows'), filter }),
  mapValues: s.object({ ...drafted, op: only('mapValues'), column: name, map: s.array(s.object({ from: text(1000), to: text(1000) }), { maxItems: 500 }) }),
  dedupe: s.object({ ...drafted, op: only('dedupe'), key: s.array(name, { maxItems: 20 }), keepLatestBy: name }),
  dropColumn: s.object({ ...drafted, op: only('dropColumn'), column: name }),
  sql: s.object({ ...drafted, op: only('sql'), sql: s.string({ minLength: 1, maxLength: MAX_SILVER }) }),
});
const cleanStep = cleanKinds<CleanStep>(drafted);
/** A step as someone writes it: what says who, when and why comes with it. */
export type NewStep = CleanStep extends infer S ? (S extends CleanStep ? Omit<S, 'id' | 'by' | 'reason'> : never) : never;
export const newStep = cleanKinds<NewStep>({});
export type NewPostJoinStep = PostJoinStep extends infer S ? (S extends PostJoinStep ? Omit<S, 'id' | 'by' | 'reason'> : never) : never;
/** The shapes of the steps after a join, with or without what says who, when and why. */
const postJoinKinds = (drafted: Record<string, Schema<unknown>>) => ({
  keepRows: s.object({ ...drafted, op: only('keepRows'), filter }),
  trim: s.object({ ...drafted, op: only('trim'), select: s.array(name, { maxItems: 5000 }), trimSpaces: s.array(name, { maxItems: 5000 }) }, ['select', 'trimSpaces']),
});
export const newPostJoinStep = byOp<NewPostJoinStep>(postJoinKinds({}));
const goldStep = byOp<GoldStep>({
  union: s.object({ ...drafted, op: only('union'), with: s.array(sourceName, { maxItems: MAX_SOURCES }), tag: name }, ['tag']),
  lookup: s.object({ ...drafted, op: only('lookup'), to: sourceName, on: s.array(s.object({ left: name, right: name }), { maxItems: 5 }), expect: s.oneOf(CARDINALITIES) }),
  ...postJoinKinds(drafted),
});
const sourceColumns = s.array(s.object({ name, type: columnType, personal: only(true) }, ['personal']), { maxItems: 5000 });
const pipeline = s.object({
  v: s.int({ min: 1, max: 1 }), compiler: s.int({ min: 1 }), request: text(4000),
  sources: s.array(s.object({
    id: sourceName, name: text(), columns: sourceColumns,
    pulled: s.object({ from: s.oneOf(PULLED_FROM), at: time, totalRows: s.int({ min: 1 }) }, ['totalRows']),
    origin: s.object({ address, query: s.string({ maxLength: 100_000 }) }, ['address', 'query']),
    datasetId: registryId,
  }, ['origin', 'datasetId']), { maxItems: MAX_SOURCES }),
  silver: s.array(s.object({ id: s.string({ minLength: 1, maxLength: 100 }), source: sourceName, steps: s.array(cleanStep, { maxItems: MAX_STEPS }) }), { maxItems: MAX_SOURCES }),
  gold: s.object({
    grain: s.array(name, { maxItems: 20 }), from: sourceName, steps: s.array(goldStep, { maxItems: MAX_STEPS }),
    columns: s.array(s.object({ name, type: columnType, personal: only(true), from: s.array(s.object({ source: sourceName, column: name }), { maxItems: 100 }) }, ['personal']), { maxItems: 5000 }),
  }),
});
export const PIPELINE_SCHEMA = pipeline.json;

/** A stored pipeline. Throws, saying what is wrong, on anything the schema doesn't list, or that can't be compiled as it says. */
export function readPipeline(json: unknown): Pipeline {
  const r = pipeline.parse(json);
  if (!r.ok) throw new PipelineError(`This pipeline can't be read: ${r.error}`);
  const p = r.value as unknown as Pipeline;
  compilePipeline(p);
  return p;
}

// ---------- The tables ----------

/** Where a source's rows are, beside the table the charts read. */
export const sourceTable = (id: string) => `src_${id}`;
/** What its steps make of it. */
export const silverTable = (id: string) => `slv_${id}`;

/** An id for a source from its file's name, that none of these has. */
export function sourceId(fileName: string, taken: readonly string[]): string {
  const words = fileName.replace(/\.[a-z0-9]{1,8}$/i, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const base = (/^[a-z]/.test(words) ? words : `d_${words}`).slice(0, 32).replace(/_+$/, '') || 'data';
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}_${n}`;
  return id;
}

// ---------- Compiling ----------

type Kind = 'number' | 'time' | 'flag' | 'text';
const kindOf = (type: string): Kind => (/INT|DOUBLE|FLOAT|DECIMAL/.test(type) ? 'number' : /^(DATE|TIMESTAMP)/.test(type) ? 'time' : type === 'BOOLEAN' ? 'flag' : 'text');
/** A type both values fit in without changing, or null. CSV files of the same thing often differ: a year with no cents reads as whole numbers. */
export function commonType(a: string, b: string): string | null {
  if (a === b) return a;
  const k = kindOf(a);
  if (k !== kindOf(b)) return null;
  if (k === 'number') return [a, b].every((t) => /^(TINYINT|SMALLINT|INTEGER|BIGINT|UTINYINT|USMALLINT|UINTEGER)$/.test(t)) ? 'BIGINT' : 'DOUBLE';
  return k === 'time' ? 'TIMESTAMP' : 'VARCHAR';
}
const info = (type: string): FieldInfo => {
  const k = kindOf(type);
  return { type: k === 'text' ? 'category' : k, ...(/^TIMESTAMP/.test(type) ? { clock: true } : {}) } as FieldInfo;
};

/** One statement the runner makes a view of, and what to count about it. */
export interface Stage {
  /** The step's id, or the source's for a Silver that only names its columns. */
  id: string;
  op: CleanStep['op'] | GoldStep['op'] | 'read';
  /** The source it is about; '' for Gold. */
  source: string;
  /** What the step does, in words, without a value from the data. */
  says: string;
  /** The view it makes, and the one or more it reads. */
  table: string;
  reads: string[];
  sql: string;
  columns: GoldColumn[];
  /** A lookup's keys. `right` is the table that is looked up. */
  lookup?: { left: string; right: string; on: { left: string; right: string }[]; expect: (typeof CARDINALITIES)[number] };
  /** A cast's column, whose values may not all convert. */
  cast?: { column: string; to: string };
  /** The typed SQL, to put through the guard before anything reads it. */
  typed?: string;
  /** For a union: columns one of the sources doesn't have. */
  gaps?: string[];
}
export interface Compiled {
  stages: Stage[];
  /** The view that holds Gold when every stage is made. */
  table: string;
  /** Gold as a SELECT over it, with its columns in order. */
  sql: string;
  columns: GoldColumn[];
}

const quoted = (names: readonly string[]) => names.slice(0, 5).map((n) => `"${n}"`).join(', ') + (names.length > 5 ? ` and ${names.length - 5} more` : '');
const mustBe = (columns: readonly GoldColumn[], n: string, step: string, where: string) => {
  const c = columns.find((x) => x.name === n);
  if (!c) throw new PipelineError(`${where} has no column "${n}".`, step);
  return c;
};
/** Names are compared as DuckDB does, whatever their capitals. */
const has = (columns: readonly GoldColumn[], n: string) => columns.some((c) => c.name.toLowerCase() === n.toLowerCase());
const personal = (from: readonly GoldColumn[]) => (from.some((c) => c.personal) ? { personal: true as const } : {});
const origins = (from: readonly GoldColumn[]) => [...new Map(from.flatMap((c) => c.from).map((f) => [`${f.source} ${f.column}`, f])).values()];
/** To compare by: a database gives the keys of an object back in an order of its own. */
const madeOf = (c: GoldColumn) => JSON.stringify(c.from.map((f) => [f.source, f.column]));
const picks = (columns: readonly GoldColumn[], change: Record<string, ExprNode> = {}): Record<string, ExprNode> => Object.fromEntries(columns.map((c) => [c.name, change[c.name] ?? column(c.name)]));

/** A filter of rows by one column, as SQL, with every literal quoted. */
function condition(filter: Filter, columns: readonly GoldColumn[], step: string, where: string) {
  if (!('field' in filter)) throw new PipelineError('Rows are kept by a column, by its name.', step);
  const c = mustBe(columns, filter.field, step, where);
  try {
    return { column: c, sql: filterCondition(filter, { brief: emptyBrief(), fields: Object.fromEntries(columns.map((x) => [x.name, info(x.type)])) }) };
  } catch (e) { throw e instanceof FilterError ? new PipelineError(e.message, step) : e; }
}

/** What counts as white space at the ends of a value: DuckDB's own `trim` takes off spaces alone. */
export const SPACES = ' \t\n\r\f\v\u00a0';

/** A step on the combined table. It never changes where a column came from, so a personal one stays marked. */
function after(step: PostJoinStep, table: string, columns: GoldColumn[]): { query: SelectQuery; columns: GoldColumn[]; says: string } {
  const where = 'The combined table', rows = Query.from(table);
  if (step.op === 'keepRows') {
    const { column: c, sql: test } = condition(step.filter, columns, step.id, where);
    return { query: rows.select(picks(columns)).where(verbatim(test)), columns, says: `Keep some rows, by ${c.name}` };
  }
  const { select, trimSpaces = [] } = step;
  if (select && !select.length) throw new PipelineError('Say which columns to keep.', step.id);
  if (!select && !trimSpaces.length) throw new PipelineError('Say which columns to keep, or which to trim.', step.id);
  if (select && new Set(select).size !== select.length) throw new PipelineError('A column is kept twice.', step.id);
  const left = select ? select.map((n) => mustBe(columns, n, step.id, where)) : columns;
  const change = Object.fromEntries(trimSpaces.map((n) => {
    const c = mustBe(left, n, step.id, where);
    if (c.type !== 'VARCHAR') throw new PipelineError(`Only text has spaces to trim, and "${c.name}" is ${c.type}.`, step.id);
    return [c.name, sql`trim(${column(c.name)}, ${literal(SPACES)})`];
  }));
  const said = [...(select ? [`Keep ${left.length === 1 ? '1 column' : `${left.length} columns`}`] : []), ...(trimSpaces.length ? [`trim spaces in ${quoted(trimSpaces).replaceAll('"', '')}`] : [])].join(' and ');
  return { query: rows.select(picks(left, change)), columns: left, says: said[0].toUpperCase() + said.slice(1) };
}

function clean(step: CleanStep, table: string, columns: GoldColumn[], where: string): { query: SelectQuery; columns: GoldColumn[]; says: string } & Pick<Stage, 'cast' | 'typed'> {
  const rows = Query.from(table);
  switch (step.op) {
    case 'cast': {
      const c = mustBe(columns, step.column, step.id, where);
      return { query: rows.select(picks(columns, { [c.name]: tryCast(column(c.name), step.to) })), columns: columns.map((x) => (x === c ? { ...x, type: step.to } : x)), says: `Read ${c.name} as ${step.to}`, cast: { column: c.name, to: step.to } };
    }
    case 'rename': {
      const c = mustBe(columns, step.column, step.id, where);
      if (has(columns.filter((x) => x !== c), step.to)) throw new PipelineError(`${where} has a column "${step.to}" already.`, step.id);
      return { query: rows.select(Object.fromEntries(columns.map((x) => [x === c ? step.to : x.name, column(x.name)]))), columns: columns.map((x) => (x === c ? { ...x, name: step.to } : x)), says: `Call ${c.name} ${step.to}` };
    }
    case 'dropColumn': {
      const c = mustBe(columns, step.column, step.id, where), left = columns.filter((x) => x !== c);
      if (!left.length) throw new PipelineError(`That would leave ${where} without columns.`, step.id);
      return { query: rows.select(picks(left)), columns: left, says: `Leave out ${c.name}` };
    }
    case 'keepRows': {
      const { column: c, sql: test } = condition(step.filter, columns, step.id, where);
      return { query: rows.select(picks(columns)).where(verbatim(test)), columns, says: `Keep some rows, by ${c.name}` };
    }
    case 'mapValues': {
      const c = mustBe(columns, step.column, step.id, where);
      if (c.type !== 'VARCHAR') throw new PipelineError(`Only text can be written another way, and "${c.name}" is ${c.type}. Read it as text first.`, step.id);
      if (!step.map.length) throw new PipelineError('Say which value to write another way.', step.id);
      if (new Set(step.map.map((m) => m.from)).size !== step.map.length) throw new PipelineError('The same value is written two ways.', step.id);
      const value = step.map.reduceRight<ExprNode>((rest, m) => cond(eq(column(c.name), literal(m.from)), literal(m.to), rest), column(c.name));
      return { query: rows.select(picks(columns, { [c.name]: value })), columns, says: `Write ${step.map.length === 1 ? 'a value' : `${step.map.length} values`} of ${c.name} another way` };
    }
    case 'dedupe': {
      if (!step.key.length) throw new PipelineError('Say which columns name one row.', step.id);
      for (const k of [...step.key, step.keepLatestBy]) mustBe(columns, k, step.id, where);
      // Two rows of the same time: the other columns decide, so that it is the same row each time it runs.
      const rest = columns.filter((x) => !step.key.includes(x.name) && x.name !== step.keepLatestBy).map((x) => column(x.name));
      return {
        query: rows.select(picks(columns)).qualify(eq(row_number().partitionby(...step.key.map((k) => column(k))).orderby(desc(column(step.keepLatestBy), false), ...rest), literal(1))),
        columns, says: `Keep one row for each ${step.key.join(' and ')}, the latest by ${step.keepLatestBy}`,
      };
    }
    case 'sql': {
      const body = step.sql.trim().replace(/;\s*$/, ''), problem = changesByItself(body);
      if (problem) throw new PipelineError(problem, step.id);
      return { query: Query.with({ input: Query.from(table).select(picks(columns)) }).from(verbatim(`(\n${body}\n)`)).select(picks(columns)), columns, says: 'Run a query', typed: body };
    }
  }
}

/** The steps as statements, in order. Throws, naming the step, when a column isn't there or two sources don't fit together. */
export function compilePipeline(p: Pipeline): Compiled {
  if (p.compiler !== PIPELINE_COMPILER) throw new PipelineError('This was put together with another version of DataPier. Combine the sources again.');
  if (!p.sources.length) throw new PipelineError('There is no source.');
  const ids = p.sources.map((x) => x.id), stages: Stage[] = [], silver = new Map<string, { table: string; columns: GoldColumn[]; name: string }>();
  if (new Set(ids).size !== ids.length) throw new PipelineError('Two sources have the same id.');
  const steps = [...p.silver.flatMap((x) => x.steps), ...p.gold.steps].map((x) => x.id);
  if (new Set(steps).size !== steps.length) throw new PipelineError('Two steps have the same id.');
  if (new Set(p.silver.map((x) => x.source)).size !== p.silver.length) throw new PipelineError('A source is cleaned in two places.');
  for (const x of p.silver) if (!ids.includes(x.source)) throw new PipelineError(`There is no source "${x.source}".`);

  for (const src of p.sources) {
    let table = sourceTable(src.id);
    let columns: GoldColumn[] = src.columns.map((c) => ({ name: c.name, type: c.type, ...(c.personal ? { personal: true as const } : {}), from: [{ source: src.id, column: c.name }] }));
    if (!columns.length) throw new PipelineError(`${src.name} has no columns.`);
    const list = p.silver.find((x) => x.source === src.id)?.steps ?? [];
    for (const [i, step] of list.entries()) {
      const { query, columns: next, ...rest } = clean(step, table, columns, src.name), to = `${silverTable(src.id)}_${i + 1}`;
      stages.push({ id: step.id, op: step.op, source: src.id, table: to, reads: [table], sql: String(query), columns: next, ...rest });
      [table, columns] = [to, next];
    }
    silver.set(src.id, { table, columns, name: src.name });
  }
  const find = (id: string, step?: string) => silver.get(id) ?? (() => { throw new PipelineError(`There is no source "${id}".`, step); })();

  const main = find(p.gold.from), used = new Set([p.gold.from]);
  const once = (id: string, step: string) => { if (used.has(id)) throw new PipelineError(`${find(id, step).name} is used twice.`, step); used.add(id); };
  let { table, columns } = main, joined = false;
  for (const [i, step] of p.gold.steps.entries()) {
    const to = `gold_${i + 1}`, left = columns;
    if (isPostJoin(step)) {
      const { query, columns: next, says } = after(step, table, columns);
      stages.push({ id: step.id, op: step.op, source: '', table: to, reads: [table], sql: String(query), columns: next, says });
      [columns, joined] = [next, true];
    } else if (joined) {
      throw new PipelineError('Sources are combined before rows are filtered or columns trimmed. Move this step up.', step.id);
    } else if (step.op === 'union') {
      if (!step.with.length) throw new PipelineError('Say which sources to add the rows of.', step.id);
      const parts = [{ table, columns, name: p.gold.steps.slice(0, i).length ? 'the rows so far' : main.name }, ...step.with.map((id) => { once(id, step.id); return find(id, step.id); })];
      const names = [...new Set(parts.flatMap((x) => x.columns.map((c) => c.name)))];
      if (new Set(names.map((n) => n.toLowerCase())).size !== names.length) throw new PipelineError('The sources write the name of a column with other capitals. Rename it in one of them.', step.id);
      const next = names.map((n): GoldColumn => {
        const same = parts.flatMap((x) => x.columns.filter((c) => c.name === n)), type = same.reduce<string | null>((t, c) => t && commonType(t, c.type), same[0].type);
        if (!type) throw new PipelineError(`"${n}" is ${[...new Set(same.map((c) => c.type))].join(' in one source and ')} in another. Read it as the same type in both first.`, step.id);
        return { name: n, type, ...personal(same), from: origins(same) };
      });
      if (step.tag !== undefined && has(next, step.tag)) throw new PipelineError(`There is a column "${step.tag}" already.`, step.id);
      const query = Query.unionAll(...parts.map((x, at) => Query.from(x.table).select({
        ...Object.fromEntries(next.map((c) => { const own = x.columns.find((o) => o.name === c.name); return [c.name, !own ? cast(literal(null), c.type) : own.type === c.type ? column(c.name) : cast(column(c.name), c.type)]; })),
        ...(step.tag !== undefined ? { [step.tag]: literal(at ? find(step.with[at - 1]).name : main.name) } : {}),
      })));
      columns = [...next, ...(step.tag !== undefined ? [{ name: step.tag, type: 'VARCHAR', from: [] }] : [])];
      stages.push({
        id: step.id, op: 'union', source: '', table: to, reads: parts.map((x) => x.table), sql: String(query), columns,
        says: `Add the rows of ${step.with.map((id) => find(id).name).join(', ')}`, gaps: names.filter((n) => parts.some((x) => !x.columns.some((c) => c.name === n))),
      });
    } else {
      once(step.to, step.id);
      const right = find(step.to, step.id);
      if (!step.on.length) throw new PipelineError(`Say which column finds a row in ${right.name}.`, step.id);
      for (const on of step.on) {
        const [a, b] = [mustBe(left, on.left, step.id, main.name), mustBe(right.columns, on.right, step.id, right.name)];
        if (!commonType(a.type, b.type)) throw new PipelineError(`"${a.name}" is ${a.type} and "${b.name}" in ${right.name} is ${b.type}, so none would match. Read one of them as the other's type first.`, step.id);
      }
      const added = right.columns.filter((c) => !step.on.some((o) => o.right === c.name)), clash = added.filter((c) => has(left, c.name));
      if (clash.length) {
        // Said of the two tables that have it. The first one may not: a source that was added or looked up before can.
        const held = left.filter((c) => has(clash, c.name)), first = held.every((c) => c.from.some((f) => f.source === p.gold.from));
        const owners = [...new Set(held.flatMap((c) => c.from.map((f) => find(f.source).name)))], one = clash.length === 1, names = quoted(clash.map((c) => c.name));
        throw new PipelineError(`${first ? `Both have ${names}` : `${names} ${one ? 'is' : 'are'} there already${owners.length ? `, from ${owners.join(' and ')}` : ''}`}. Rename or leave out ${one ? 'it' : 'them'} in ${right.name} first.`, step.id);
      }
      if (!added.length) throw new PipelineError(`${right.name} has no other column to add.`, step.id);
      // What was matched on is as personal as either side.
      columns = [...left.map((c) => { const k = step.on.filter((o) => o.left === c.name).map((o) => right.columns.find((x) => x.name === o.right)!); return k.length ? { ...c, ...personal([c, ...k]), from: origins([c, ...k]) } : c; }), ...added];
      const query = Query.from(join(from(table, 'l'), from(right.table, 'r'), { type: 'LEFT', on: and(...step.on.map((o) => eq(column(o.left, 'l'), column(o.right, 'r')))) }))
        .select(Object.fromEntries([...left.map((c) => [c.name, column(c.name, 'l')]), ...added.map((c) => [c.name, column(c.name, 'r')])]));
      stages.push({
        id: step.id, op: 'lookup', source: '', table: to, reads: [table, right.table], sql: String(query), columns,
        says: `Look up ${quoted(added.map((c) => c.name)).replaceAll('"', '')} in ${right.name}`, lookup: { left: table, right: right.table, on: step.on, expect: step.expect },
      });
    }
    table = to;
  }

  // What Gold says its columns are has to be what the steps give, or a personal column could lose its mark.
  const wanted = p.gold.columns.length ? p.gold.columns.map((c) => {
    const is = columns.find((x) => x.name === c.name);
    if (!is || is.type !== c.type || madeOf(is) !== madeOf(c) || (is.personal && !c.personal)) throw new PipelineError(`"${c.name}" isn't what the steps make of it. Combine the sources again.`);
    return c;
  }) : columns;
  if (new Set(wanted.map((c) => c.name)).size !== wanted.length) throw new PipelineError('Two columns have the same name.');
  for (const g of p.gold.grain) if (!wanted.some((c) => c.name === g)) throw new PipelineError(`There is no column "${g}" to name a row by.`);
  return { stages, table, sql: String(Query.from(table).select(picks(wanted))), columns: wanted };
}

/** The pipeline with the columns its steps give written into it. */
export const withColumns = (p: Pipeline): Pipeline => { const bare = { ...p, gold: { ...p.gold, columns: [] } }; return { ...bare, gold: { ...bare.gold, columns: compilePipeline(bare).columns } }; };

/** The one step that leaves columns out of a Data Product, however often they are chosen again. It is the last. */
export const LEFT_OUT = 'left_out';
/** The pipeline without that step: every column it could give. */
export const withEvery = (p: Pipeline): Pipeline => withColumns({ ...p, gold: { ...p.gold, steps: p.gold.steps.filter((x) => x.id !== LEFT_OUT) } });
/** Columns of the combined table before any step after the join. */
export function beforePostJoin(p: Pipeline): GoldColumn[] {
  return withColumns({ ...p, gold: { ...p.gold, steps: p.gold.steps.filter((x) => !isPostJoin(x)), columns: [] } }).gold.columns;
}
/** Columns a post-join trim left out. Promote's own `left_out` step is not counted: those columns are recorded separately. */
export function trimmedOut(p: Pipeline): GoldColumn[] {
  const kept = new Set(withEvery(p).gold.columns.map((c) => c.name));
  return beforePostJoin(p).filter((c) => !kept.has(c.name));
}
/** The pipeline without these columns, whichever were left out before. */
export function withoutColumns(p: Pipeline, names: ReadonlySet<string>): Pipeline {
  const every = withEvery(p), keep = every.gold.columns.map((c) => c.name).filter((n) => !names.has(n));
  if (keep.length === every.gold.columns.length) return every;
  if (!keep.length) throw new PipelineError('Keep at least one column.');
  return withColumns({ ...every, gold: { ...every.gold, grain: every.gold.grain.every((g) => keep.includes(g)) ? every.gold.grain : [], steps: [...every.gold.steps, { id: LEFT_OUT, by: 'user', reason: 'Columns left out of the Data Product', op: 'trim', select: keep }] } });
}

// ---------- What to count ----------

const number = (sql: unknown, as: string) => ({ [as]: sql }) as Record<string, never>;
const counted = verbatim('count(*)');
/** One row, `n`: how many rows it has. */
export const rowsSql = (table: string) => String(Query.from(table).select(number(counted, 'n')));
/** One row: how many keys are there more than once, and how many rows more than one for each they have. Rows without a key match nothing, so they don't count. */
export function repeatsSql(table: string, keys: readonly string[]): string {
  const groups = Query.from(table).select({ n: counted }).where(...keys.map((k) => isNotNull(column(k)))).groupby(...keys.map((k) => column(k))).having(verbatim('count(*) > 1'));
  return String(Query.from(groups).select({ keys: counted, extra: verbatim('coalesce(sum("n") - count(*), 0)') } as never));
}
/** One row, `n`: how many rows the lookup would give. Worked out without making them: with a bad key there could be too many to hold. */
export function joinedSql({ left, right, on }: NonNullable<Stage['lookup']>): string {
  const held = Query.from(right).select({ ...Object.fromEntries(on.map((o, i) => [`k${i}`, column(o.right)])), ...number(counted, 'm') }).groupby(...on.map((o) => column(o.right)));
  return String(Query.with({ held }).from(join(from(left, 'l'), from('held', 'r'), { type: 'LEFT', on: and(...on.map((o, i) => eq(column(o.left, 'l'), column(`k${i}`, 'r')))) })).select(number(verbatim('coalesce(sum(coalesce("r"."m", 1)), 0)'), 'n')));
}
/** One row, `n`: how many rows on the left find nothing. */
export const unmatchedSql = ({ left, right, on }: NonNullable<Stage['lookup']>) => String(
  Query.from({ l: Query.from(left).select(Object.fromEntries(on.map((o, i) => [`k${i}`, column(o.left)]))) }).select(number(counted, 'n'))
    .where(verbatim(`NOT EXISTS (${Query.from({ r: Query.from(right).select(Object.fromEntries(on.map((o, i) => [`j${i}`, column(o.right)]))) }).select(number(literal(1), 'x')).where(...on.map((_, i) => eq(column(`k${i}`, 'l'), column(`j${i}`, 'r'))))})`)));
/** One row, `n`: how many values don't convert, and would be lost. */
export const lostSql = (table: string, { column: c, to }: NonNullable<Stage['cast']>) => String(Query.from(table).select(number(counted, 'n')).where(isNotNull(column(c)), isNull(tryCast(column(c), to))));

/** What a step did, in counts. Never a value from the data. */
export interface StepReport {
  id: string; op: Stage['op']; source: string; says: string; rowsIn: number; rowsOut: number;
  /** Lookup: keys that are there more than once, and the rows that would come on top of the ones there are. The two differ: a key that is there twice adds a row for each one that finds it. */
  repeated?: number; extra?: number;
  /** Lookup: rows that found nothing. Their new columns are empty. */
  unmatched?: number;
  /** Cast: values that didn't convert, and are empty now. */
  lost?: number;
  /** Union: columns that not every source has. */
  gaps?: string[];
}
export interface BuildReport { sources: { id: string; name: string; rows: number }[]; steps: StepReport[]; rows: number }

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
/** What is worth a look about a step, or null. */
export function stepWarning(r: StepReport): string | null {
  if (r.repeated) return `${count(r.repeated, 'key is', 'keys are')} there more than once${r.extra ? `, which would add ${count(r.extra, 'row')}` : ''}`;
  if (r.unmatched) return `${count(r.unmatched, 'row')} found no match`;
  if (r.lost) return `${count(r.lost, 'value')} didn't convert, and ${r.lost === 1 ? 'is' : 'are'} empty now`;
  if (r.gaps?.length) return `Not every source has ${quoted(r.gaps).replaceAll('"', '')}`;
  return null;
}

/** Said of a source of which only the first rows are here: a sum over it, or a match in it, would be wrong without a sign of it. */
export const truncated = (src: Pick<Source, 'name' | 'pulled'>, rows: number) => (src.pulled.totalRows && src.pulled.totalRows > rows
  ? `Only the first ${rows.toLocaleString('en-US')} of ${src.pulled.totalRows.toLocaleString('en-US')} rows of ${src.name} are here, so it can't be combined: rows would be missing without a sign of it. Load all of it, or a smaller part on purpose.` : null);

/** A name for what several sources make. */
export const goldName = (names: readonly string[]) => (names.length > 1 ? `${names[0]} + ${names.length - 1} more` : names[0] ?? '');
