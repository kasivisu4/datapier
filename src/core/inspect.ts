// Looking into a pipeline (core/pipeline.ts) without building it: the rows after any step, what each column holds, and
// how two tables match before they are combined. Every answer is one SELECT over the sources, so nothing is written and
// nothing on the dashboard changes. Pure: no DOM, no I/O.
import { quoteIdent } from './pack';
import { compilePipeline, sourceTable, SPACES, type CleanStep, type GoldColumn, type NewStep, type Pipeline, type OpenSource, type Stage } from './pipeline';
import { follow, silverColumns, type Recipe, type Use } from './combine';

const q = quoteIdent, text = (v: string) => `'${v.replaceAll("'", "''")}'`;
/** The most rows a preview shows. */
export const PREVIEW_ROWS = 1000;
/** Matching is tried on this many rows of the first table, picked at random, and always against every row looked up. */
export const SAMPLE_ROWS = 20_000;

type Stages = readonly Pick<Stage, 'table' | 'reads' | 'sql'>[];
/** `alias`: tables that are read under another name, such as the one file that is open, which is `raw`. */
export type Alias = Readonly<Record<string, string>>;

/** The steps some tables need, as the CTEs of one statement. */
function ctes(stages: Stages, tables: readonly string[], alias: Alias = {}): string[] {
  const need = new Set(tables);
  for (const x of [...stages].reverse()) if (need.has(x.table)) for (const r of x.reads) need.add(r);
  return [
    ...Object.entries(alias).filter(([name]) => need.has(name)).map(([name, table]) => `${q(name)} AS (SELECT * FROM ${q(table)})`),
    ...stages.filter((x) => need.has(x.table)).map((x) => `${q(x.table)} AS (\n${x.sql}\n)`),
  ];
}
const withAll = (parts: readonly string[], select: string) => (parts.length ? `WITH ${parts.join(',\n')}\n${select}` : select);

/** The rows after one step, as a single SELECT that reads only the sources. */
export const stepSql = (stages: Stages, table: string, alias?: Alias): string => withAll(ctes(stages, [table], alias), `SELECT * FROM ${q(table)}`);

/** How many rows each of these tables has, as one row: `t0`, `t1` and so on. */
export const countsSql = (stages: Stages, tables: readonly string[], alias?: Alias): string => withAll(ctes(stages, tables, alias), `SELECT ${tables.map((t, i) => `(SELECT count(*) FROM ${q(t)}) AS t${i}`).join(', ')}`);

type Lookup = NonNullable<Stage['lookup']>;
const keyed = (names: readonly string[], as = '') => names.map((n) => `${as}${q(n)} IS NOT NULL`).join(' AND ');

/** The rows a lookup is worth a look for: the ones that find nothing, or the ones looked up whose key is there again. */
export function troubleSql(stages: Stages, { left, right, on }: Lookup, which: 'unmatched' | 'repeated', alias?: Alias): string {
  if (which === 'unmatched') return withAll(ctes(stages, [left, right], alias), `SELECT l.* FROM ${q(left)} AS l\nWHERE NOT EXISTS (SELECT 1 FROM ${q(right)} AS r WHERE ${on.map((o) => `l.${q(o.left)} = r.${q(o.right)}`).join(' AND ')})`);
  const keys = on.map((o) => o.right);
  return withAll(ctes(stages, [right], alias), `SELECT * FROM ${q(right)}\nWHERE ${keyed(keys)}\nQUALIFY count(*) OVER (PARTITION BY ${keys.map(q).join(', ')}) > 1\nORDER BY ${keys.map(q).join(', ')}`);
}

/** Up to `n` of the keys that are there more than once in the table looked up, the most repeated first. Rows of `v`. For the screen alone: what is kept of a run is only ever counts. */
export function repeatedKeysSql(stages: Stages, { right, on }: Lookup, alias?: Alias, n = 3): string {
  const keys = on.map((o) => q(o.right));
  return withAll(ctes(stages, [right], alias), `SELECT concat_ws(' + ', ${keys.map((k) => `CAST(${k} AS VARCHAR)`).join(', ')}) AS v FROM ${q(right)} WHERE ${keyed(on.map((o) => o.right))} GROUP BY ${keys.join(', ')} HAVING count(*) > 1 ORDER BY count(*) DESC, 1 LIMIT ${n}`);
}

// ---------- How two tables match ----------

/** What is known of a match, in counts. `rows`: how many rows of the first table were tried. */
export interface Match {
  total: number; rows: number; matched: number;
  /** Matched when white space at the ends and capitals don't count. */
  tidyMatched: number;
  /** Keys written with white space at the ends or in small letters, on each side. */
  leftUntidy: number; rightUntidy: number;
  /** The keys looked up: how many there are, how often each is there, and the rows of that table on top of one for each. Not the rows a join would add: that is `after - total` (`verdictOf`). */
  keys: number; twice: number; more: number; most: number; extra: number;
  /** What the rows tried would become. */
  joined: number;
  /** Keys that are in the first table more than once. */
  leftRepeated: number;
}
const isText = (type: string) => type === 'VARCHAR';
const tidy = (c: string) => `upper(trim(${c}, ${text(SPACES)}))`;

/** One row: a `Match`. A key without a value matches nothing. */
export function matchSql(stages: Stages, { left, right, on }: Lookup, types: { left: readonly GoldColumn[]; right: readonly GoldColumn[] }, { sample = SAMPLE_ROWS, alias }: { sample?: number; alias?: Alias } = {}): string {
  const texts = on.map((o) => isText(types.left.find((c) => c.name === o.left)?.type ?? '') && isText(types.right.find((c) => c.name === o.right)?.type ?? ''));
  const k = on.map((_, i) => `k${i}`), written = (as: string) => k.map((c, i) => (texts[i] ? tidy(`${as}${c}`) : `${as}${c}`)), untidy = (as: string) => k.flatMap((c, i) => (texts[i] ? [`${as}${c} <> ${tidy(`${as}${c}`)}`] : [])).join(' OR ') || 'false';
  return withAll([
    ...ctes(stages, [left, right], alias),
    `looked AS (SELECT ${on.map((o, i) => `${q(o.right)} AS k${i}`).join(', ')}, count(*) AS m FROM ${q(right)} WHERE ${keyed(on.map((o) => o.right))} GROUP BY ALL)`,
    `looked_tidy AS (SELECT ${written('').map((c, i) => `${c} AS k${i}`).join(', ')}, 1 AS m FROM looked GROUP BY ALL)`,
    `first_keys AS (SELECT ${on.map((o, i) => `${q(o.left)} AS k${i}`).join(', ')} FROM ${q(left)})`,
    `tried AS (SELECT * FROM first_keys USING SAMPLE reservoir(${Math.floor(sample)} ROWS) REPEATABLE (42))`,
  ], `SELECT (SELECT count(*) FROM first_keys) AS total, count(*) AS rows, count(r.m) AS matched, count(t.m) AS "tidyMatched", coalesce(sum(coalesce(r.m, 1)), 0) AS joined,
  count(*) FILTER (WHERE ${untidy('l.')}) AS "leftUntidy", (SELECT count(*) FROM looked WHERE ${untidy('')}) AS "rightUntidy",
  (SELECT count(*) FROM looked) AS keys, (SELECT count(*) FROM looked WHERE m = 2) AS twice, (SELECT count(*) FROM looked WHERE m > 2) AS more,
  (SELECT coalesce(max(m), 0) FROM looked) AS most, (SELECT coalesce(sum(m - 1), 0) FROM looked) AS extra,
  (SELECT count(*) FROM (SELECT 1 FROM first_keys WHERE ${k.map((c) => `${c} IS NOT NULL`).join(' AND ')} GROUP BY ${k.join(', ')} HAVING count(*) > 1)) AS "leftRepeated"
FROM tried AS l LEFT JOIN looked AS r ON ${k.map((c) => `l.${c} = r.${c}`).join(' AND ')} LEFT JOIN looked_tidy AS t ON ${written('l.').map((c, i) => `${c} = t.k${i}`).join(' AND ')}`);
}
export const readMatch = (row: Record<string, unknown>): Match => Object.fromEntries((['total', 'rows', 'matched', 'tidyMatched', 'leftUntidy', 'rightUntidy', 'keys', 'twice', 'more', 'most', 'extra', 'joined', 'leftRepeated'] as const).map((n) => [n, Number(row[n] ?? 0)])) as unknown as Match;

/** What a match comes to. `after`: the rows there would be, worked out from the ones tried when not all were. `added`: how many of them are new. */
export function verdictOf(m: Match) {
  const pct = m.rows ? (100 * m.matched) / m.rows : 0, sampled = m.rows < m.total, repeated = m.twice + m.more, after = m.rows ? (sampled ? Math.round((m.joined / m.rows) * m.total) : m.joined) : 0;
  return { pct, sampled, repeated, unmatched: m.rows - m.matched, after, added: Math.max(0, after - m.total), tidyPct: m.rows ? (100 * m.tidyMatched) / m.rows : 0 };
}

/** The values of a key that are there most, to compare by eye. */
export const samplesSql = (stages: Stages, table: string, column: string, alias?: Alias, n = 3): string =>
  withAll(ctes(stages, [table], alias), `SELECT CAST(${q(column)} AS VARCHAR) AS v FROM ${q(table)} WHERE ${q(column)} IS NOT NULL GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT ${n}`);

/** The columns of any table a pipeline reads or makes. */
export function columnsAt(p: Pipeline, stages: readonly Stage[], table: string): GoldColumn[] {
  const made = stages.find((x) => x.table === table)?.columns, src = p.sources.find((x) => sourceTable(x.id) === table);
  return made ?? src?.columns.map((c) => ({ ...c, from: [{ source: src.id, column: c.name }] })) ?? [];
}
/** A lookup someone is still choosing, after the rows that are added first. Null while a key is missing. Throws a PipelineError when the two don't fit. */
export function lookupStage(sources: readonly OpenSource[], recipe: Recipe, use: Use): { stages: Stage[]; lookup: Lookup; types: { left: GoldColumn[]; right: GoldColumn[] } } | null {
  if (use.how !== 'columns' || !use.on.length || use.on.some((o) => !o.left || !o.right)) return null;
  const { pipeline } = follow(sources, { ...recipe, grain: [], uses: [...recipe.uses.filter((u) => u.how === 'rows' && u.source !== use.source), { ...use, both: use.both ?? 'leaveOut' }] }), { stages } = compilePipeline(pipeline), lookup = stages.find((x) => x.lookup)!.lookup!;
  return { stages, lookup, types: { left: columnsAt(pipeline, stages, lookup.left), right: columnsAt(pipeline, stages, lookup.right) } };
}

/** A step that puts a match right, on the source that needs it. */
export interface Fix { id: 'tidy' | 'dedupe'; label: string; why: string; steps: { source: string; step: NewStep; reason: string }[] }
export const tidyStep = (columns: readonly string[]): NewStep => ({ op: 'sql', sql: `SELECT * REPLACE (${columns.map((c) => `${tidy(q(c))} AS ${q(c)}`).join(', ')})\nFROM input` });
/** What tidies a column has been put there already, so it isn't offered twice. */
const isTidied = (steps: readonly CleanStep[], step: NewStep) => step.op === 'sql' && steps.some((x) => x.op === 'sql' && x.sql === step.sql);

/** One click each: write both keys the same way, or keep one row for each key looked up. Offered only when it changes something. */
export function fixesFor(sources: readonly OpenSource[], recipe: Recipe, use: Use, m: Match): Fix[] {
  if (use.how !== 'columns') return [];
  const out: Fix[] = [], other = sources.find((x) => x.id === use.source);
  if (!other) return out;
  const own = silverColumns(other), v = verdictOf(m), typeIn = (id: string, c: string) => { const x = sources.find((s) => s.id === id); return x && silverColumns(x).find((o) => o.name === c)?.type; };
  if (m.tidyMatched > m.matched) {
    // Rows that are added to the first source have the key too.
    const lefts = [recipe.from, ...recipe.uses.filter((u) => u.how === 'rows').map((u) => u.source)], steps: Fix['steps'] = [], reason = 'So that the keys are written the same way';
    for (const id of m.leftUntidy ? lefts : []) {
      const step = tidyStep(use.on.filter((o) => typeIn(id, o.left) === 'VARCHAR').map((o) => o.left)), x = sources.find((s) => s.id === id);
      if (x && use.on.some((o) => typeIn(id, o.left) === 'VARCHAR') && !isTidied(x.steps, step)) steps.push({ source: id, step, reason });
    }
    const right = use.on.filter((o) => typeIn(use.source, o.right) === 'VARCHAR').map((o) => o.right);
    if (m.rightUntidy && right.length && !isTidied(other.steps, tidyStep(right))) steps.push({ source: use.source, step: tidyStep(right), reason });
    if (steps.length) out.push({ id: 'tidy', label: 'Trim & uppercase', why: `Some keys differ only in spaces or capitals. Written the same way, ${percent(v.tidyPct)} would match`, steps });
  }
  if (v.repeated) {
    const keys = use.on.map((o) => o.right), rest = own.filter((c) => !keys.includes(c.name)), by = rest.find((c) => /^(DATE|TIMESTAMP)/.test(c.type)) ?? rest[0];
    if (by) out.push({ id: 'dedupe', label: 'Keep 1 row per key', why: `Keeps the row with the latest ${by.name} for each ${keys.join(' + ')} in ${other.name}`, steps: [{ source: use.source, step: { op: 'dedupe', key: keys, keepLatestBy: by.name }, reason: 'So that a row is found once' }] });
  }
  return out;
}
/** Never rounded up to all of them, nor down to none. */
export const percent = (p: number) => (p <= 0 ? '0%' : p >= 100 ? '100%' : p < 0.1 ? '<0.1%' : p > 99.9 ? '>99.9%' : `${p.toFixed(1)}%`);
const grouped = (n: number) => n.toLocaleString('en-US');
/** How many rows find something, out of how many: "88.0% · 176/200 matched". */
export const matchedWords = (m: Match) => `${percent(verdictOf(m).pct)} · ${grouped(m.matched)}/${grouped(m.rows)} matched`;
/** What repeated keys do to the number of rows: "+14 rows → 214". Not how many keys are repeated, which says little of it. */
export const addedWords = (m: Match) => { const v = verdictOf(m); return `+${v.sampled && v.added ? 'about ' : ''}${grouped(v.added)} ${v.added === 1 ? 'row' : 'rows'} → ${grouped(m.total + v.added)}`; };

// ---------- What each column holds ----------

const KIND = (type: string) => (/INT|DOUBLE|FLOAT|DECIMAL/.test(type) ? 'number' : /^(DATE|TIMESTAMP)/.test(type) ? 'time' : 'text');
const asNumber = (c: Pick<GoldColumn, 'name' | 'type'>) => (KIND(c.type) === 'time' ? `epoch(CAST(${q(c.name)} AS TIMESTAMP))` : `CAST(${q(c.name)} AS DOUBLE)`);
/** One row for the whole step: `n`, and for each column `a` missing, `d` different values, and the ends `lo` and `hi` of a number or a time. `exact`: count them, instead of an estimate. */
export function statsSql(select: string, columns: readonly Pick<GoldColumn, 'name' | 'type'>[], exact: boolean): string {
  return `SELECT count(*) AS n, ${columns.map((c, i) => `count(*) - count(${q(c.name)}) AS a${i}, ${exact ? `count(DISTINCT ${q(c.name)})` : `approx_count_distinct(${q(c.name)})`} AS d${i}${KIND(c.type) === 'text' ? '' : `, min(${asNumber(c)}) AS lo${i}, max(${asNumber(c)}) AS hi${i}`}`).join(', ')}\nFROM (\n${select}\n)`;
}
export const BINS = 12;
/** Rows of `c` (which column), `b` (which bar) and `n`: how many values are in each part of its range, or the ones that are there most. */
export function barsSql(select: string, columns: readonly (Pick<GoldColumn, 'name' | 'type'> & { lo?: number; hi?: number })[]): string {
  const one = columns.map((c, i) => (KIND(c.type) === 'text'
    ? `(SELECT ${i} AS c, row_number() OVER (ORDER BY count(*) DESC, 1) - 1 AS b, count(*) AS n, CAST(${q(c.name)} AS VARCHAR) AS v FROM step WHERE ${q(c.name)} IS NOT NULL GROUP BY ${q(c.name)} ORDER BY n DESC, v LIMIT ${BINS})`
    : `(SELECT ${i} AS c, ${c.hi! > c.lo! ? `least(${BINS - 1}, floor((${asNumber(c)} - ${c.lo}) / ${c.hi! - c.lo!} * ${BINS}))` : '0'} AS b, count(*) AS n, NULL AS v FROM step WHERE ${q(c.name)} IS NOT NULL GROUP BY 2)`));
  return `WITH step AS MATERIALIZED (\n${select}\n)\n${one.join('\nUNION ALL\n')}`;
}
