// What DataPier writes down about a version for the person who checks it, and freezes with it (ADR 0004, rules 22 to 27):
// the columns, the data's fingerprint, what changed since the last version, the pre-flight checks, and the SQL as
// evidence. It holds names, counts and titles, never a value or a statistic of a column. The SQL is kept apart from it,
// and nothing runs it. Pure: no DOM, no I/O.
import type { FoundFlag, Steps } from './flags';
import { MAX_DATASETS, MetadataError, PULLED_FROM, type LeftOutColumn, type MetaTile, type ProductMetadata } from './metadata';
import { s, type Infer, type Schema } from './schema';
import { only, text } from './share';
import type { CheckResult } from './types';

export const RESULTS = ['pass', 'warn', 'fail'] as const;
export type PreflightResult = (typeof RESULTS)[number];
export const PREFLIGHT = ['definitions', 'missing', 'charts', 'checks', 'takeaways'] as const;
export type PreflightId = (typeof PREFLIGHT)[number];

const TIME = /^\d{4}-\d\d-\d\dT[\d:.]+Z$/, HASH = /^[0-9a-f]{64}$/;
const like = (re: RegExp, what: string): Schema<string> => ({ json: { type: 'string', pattern: re.source }, parse: (v, path = '') => (typeof v === 'string' && re.test(v) ? { ok: true, value: v } : { ok: false, error: `${path} isn't ${what}.` }) });
const count = s.int({ min: 0 }), hash = like(HASH, 'a SHA-256'), result = s.oneOf(RESULTS);
const yes = only(true) as Schema<true>, one = s.int({ min: 1, max: 1 }), name = text(1000), names = s.array(name, { maxItems: 5000 }), titles = s.array(text(), { maxItems: 5000 });
const changes = s.object({ added: titles, removed: titles, changed: titles });

const artifact = s.object({
  v: one,
  data: s.object({ name: text(), rows: count, totalRows: count, sha256: hash, from: s.oneOf(PULLED_FROM), at: like(TIME, 'a time') }, ['totalRows', 'from', 'at']),
  /** The rows at each step, and the labels of the confirmed definitions that leave some out. Not there for a draft reviewed before they were counted. */
  steps: s.object({ raw: count, silver: count, brief: count, by: titles }, ['silver']),
  /** `missing`: how many of its values are, as a verdict and not a number. */
  columns: s.array(s.object({ name, personal: yes, missing: result }, ['personal']), { maxItems: 5000 }),
  /** Not there for a draft made before they were kept. */
  leftOut: s.array(s.object({ name, personal: yes }, ['personal']), { maxItems: 5000 }),
  since: s.object({ version: s.int({ min: 1 }), newData: s.bool(), filters: s.bool(), columns: s.object({ added: names, removed: names }), definitions: titles, measures: changes, charts: changes, words: changes, questions: changes }, ['measures']),
  specs: s.array(s.object({ kind: s.oneOf(['chart', 'question']), id: text(), title: text() }), { maxItems: 5000 }),
  preflight: s.array(s.object({ id: s.oneOf(PREFLIGHT), result, count, items: s.array(name, { maxItems: 100 }) }), { maxItems: PREFLIGHT.length }),
}, ['leftOut', 'since', 'steps']);
export type ReviewArtifact = Infer<typeof artifact>;
export type PreflightLine = ReviewArtifact['preflight'][number];
export type Since = NonNullable<ReviewArtifact['since']>;

/** `view`: the rows a chart reads, after the definitions and the filters. */
export const SQL_KINDS = ['view', 'chart', 'question'] as const;
const sqlText = s.array(s.object({ kind: s.oneOf(SQL_KINDS), id: text(), sql: s.string({ minLength: 1, maxLength: 200_000 }) }), { maxItems: 5000 });
export type SqlEvidence = Infer<typeof sqlText>[number];

/** The same schemas as JSON, for the database to check by. */
export const REVIEW_SCHEMAS = { artifact: artifact.json, sql: sqlText.json };
export const MAX_SQL_CHARS = 2_000_000;
export const MAX_NOTE = 2000;

/** What the maker sends when they submit. The SQL is one piece of text, so that its hash is the same wherever it is worked out. */
export interface Submission { artifact: ReviewArtifact; sql: string; releaseNote?: string; /** What the fixed checks found on this data, with this review. */ flags: FoundFlag[] }

const bad = (why: string) => new MetadataError(`This can't be submitted: ${why}`);
export const writeSql = (sql: SqlEvidence[]): string => JSON.stringify(sql);
export function readSql(written: string): SqlEvidence[] {
  let json: unknown;
  try { json = JSON.parse(written); } catch { throw bad("the SQL isn't a list."); }
  const r = sqlText.parse(json, 'sql');
  if (!r.ok) throw bad(r.error);
  if (written.length > MAX_SQL_CHARS) throw bad('its SQL is too long.');
  return r.value;
}

/** A submission as it may be stored with this draft. Throws when it is of something else. */
export function readSubmission(given: { artifact: unknown; sql: string }, metadata: ProductMetadata, sha256: string): ReviewArtifact {
  const r = artifact.parse(given.artifact, 'artifact');
  if (!r.ok) throw bad(r.error);
  const a = r.value, columns = (list: { name: string; personal?: true }[]) => JSON.stringify(list.map((c) => [c.name, !!c.personal]));
  const ids = (list: { kind: string; id: string }[]) => list.map((x) => `${x.kind} ${x.id}`).sort().join('\n');
  const specs = specsIn(metadata), known = new Set(specs.map((x) => `${x.kind} ${x.id}`));
  if (a.data.sha256 !== sha256 || columns(a.columns) !== columns(metadata.datasets.flatMap((d) => d.columns)) || ids(a.specs) !== ids(specs)) throw bad("the review isn't of what is in the draft. Open it again.");
  if (readSql(given.sql).some((x) => x.kind !== 'view' && !known.has(`${x.kind} ${x.id}`))) throw bad("its SQL is of something that isn't in the draft.");
  return a;
}
const specsIn = (m: ProductMetadata) => [...m.layout.tiles.filter((t) => t.datasetId !== undefined).map((t) => ({ kind: 'chart' as const, id: t.id })), ...m.questions.map((q) => ({ kind: 'question' as const, id: q.id }))];

/** A note someone wrote: trimmed, and null when there is none. */
export function noteOf(given: string | undefined): string | null {
  const note = given?.trim() ?? '';
  if (note.length > MAX_NOTE) throw new MetadataError(`A note can be ${MAX_NOTE.toLocaleString('en-US')} characters long.`);
  return note || null;
}

// ---------- Making one ----------

/** Over half of a column missing is worth a look, and a column with nothing in it is a mistake. Not a decided threshold (ADR 0004, question 10). */
export const missingResult = (nullPct: number): PreflightResult => (nullPct >= 100 ? 'fail' : nullPct > 50 ? 'warn' : 'pass');

export interface ReviewedPart { kind: 'chart' | 'question'; id: string; title: string; sql: string | null; /** It can be drawn or answered on this data. */ works: boolean }
export interface ArtifactFrom {
  metadata: ProductMetadata;
  sha256: string;
  rows: number;
  steps?: Steps;
  /** How much of each column is missing, in percent. Only the verdict on it is kept. */
  nullPct: Readonly<Record<string, number>>;
  leftOut?: LeftOutColumn[];
  parts: ReviewedPart[];
  views: { id: string; sql: string }[];
  /** The labels of the definitions that are only assumed. */
  assumed: string[];
  checks: Pick<CheckResult, 'label' | 'status'>[];
  /** Charts with a takeaway an AI wrote for other rows than the ones shown, by ID. */
  otherRows: ReadonlySet<string>;
  /** Words someone checked on this data, by ID. */
  readAgain: ReadonlySet<string>;
  /** The version before it, when there is one that can still be read. */
  last?: { version: number; metadata: ProductMetadata; sha256: string };
  titleOf: (tile: MetaTile) => string;
  labelOf: (field: string) => string;
}

const same = (a: unknown, b: unknown) => sorted(a) === sorted(b);
/** The database gives an object's fields back in another order. */
const sorted = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x)) ?? '';
/** Never half of a character, which a database can't hold. */
const short = (t: string) => t.slice(0, 200).replace(/[\uD800-\uDBFF]$/, '');

interface Said { id: string; title: string; is: unknown }
function compared(before: Said[], after: Said[]) {
  const was = new Map(before.map((x) => [x.id, x])), now = new Set(after.map((x) => x.id)), list = (x: Said[]) => x.map((y) => short(y.title));
  return { added: list(after.filter((x) => !was.has(x.id))), removed: list(before.filter((x) => !now.has(x.id))), changed: list(after.filter((x) => was.has(x.id) && !same(was.get(x.id)!.is, x.is))) };
}
const chartsOf = (m: ProductMetadata, titleOf: ArtifactFrom['titleOf']): Said[] => m.layout.tiles.filter((t) => t.datasetId !== undefined).map((t) => ({ id: t.id, title: titleOf(t), is: [t.source, { ...t.patch, layout: undefined }] }));
const HEADER = 'The dashboard';
/** The words that say something about the data, with where they stand. */
const wordsOf = (m: ProductMetadata, titleOf: ArtifactFrom['titleOf']): (Said & { is: string })[] => [
  ...(m.layout.header?.takeaway ? [{ id: 'header', title: HEADER, is: m.layout.header.takeaway.text }] : []),
  ...m.layout.tiles.flatMap((t) => (t.source.kind === 'text' || t.source.kind === 'heading' ? [{ id: t.id, title: t.source.text, is: t.source.text }] : t.takeaway ? [{ id: t.id, title: titleOf(t), is: t.takeaway.text }] : [])),
];

/** What a version changes from the one before it, by name. */
export function changesSince(last: NonNullable<ArtifactFrom['last']>, now: Pick<ArtifactFrom, 'metadata' | 'sha256' | 'titleOf' | 'labelOf'>): Since {
  const { metadata: a } = last, { metadata: b, titleOf, labelOf } = now, columns = (m: ProductMetadata) => m.datasets.flatMap((d) => d.columns.map((c) => c.name));
  const was = new Map(a.brief.map((f) => [f.id, f.value])), asked = (m: ProductMetadata): Said[] => m.questions.map((q) => ({ id: q.id, title: q.question, is: [q.question, q.title, q.explanation, q.chart] }));
  const measured = (m: ProductMetadata): Said[] => (m.measures ?? []).map((x) => ({ id: x.id, title: x.name, is: [x.name, x.unit, x.formula] })), measures = compared(measured(a), measured(b));
  return {
    version: last.version, newData: last.sha256 !== now.sha256, filters: !same(a.layout.filters ?? [], b.layout.filters ?? []),
    columns: { added: columns(b).filter((c) => !columns(a).includes(c)), removed: columns(a).filter((c) => !columns(b).includes(c)) },
    definitions: b.brief.filter((f) => (was.get(f.id) ?? null) !== f.value).map((f) => short(labelOf(f.id))),
    ...([measures.added, measures.removed, measures.changed].some((l) => l.length) ? { measures } : {}),
    charts: compared(chartsOf(a, titleOf), chartsOf(b, titleOf)), words: compared(wordsOf(a, titleOf), wordsOf(b, titleOf)), questions: compared(asked(a), asked(b)),
  };
}

const line = (id: PreflightId, result: PreflightResult, items: string[]): PreflightLine => ({ id, result: items.length ? result : 'pass', count: items.length, items: items.slice(0, 100).map(short) });

/** The review of a draft as it is stored now, and its SQL. */
export function makeReview(from: ArtifactFrom): { artifact: ReviewArtifact; sql: string } {
  const { metadata: m, last, parts } = from, [main] = m.datasets;
  if (m.datasets.length > MAX_DATASETS) throw bad('it has more than one dataset.');
  const columns = main.columns.map((c) => ({ name: c.name, ...(c.personal ? { personal: true as const } : {}), missing: missingResult(from.nullPct[c.name] ?? 0) }));
  // Words written about the last version's data are carried over as they were.
  const before = last && last.sha256 !== from.sha256 ? new Map(wordsOf(last.metadata, from.titleOf).map((w) => [w.id, w.is])) : new Map<string, string>();
  const headings = new Set(m.layout.tiles.filter((t) => t.source.kind === 'heading').map((t) => t.id));
  const stale = wordsOf(m, from.titleOf).filter((w) => !headings.has(w.id) && !from.readAgain.has(w.id) && (from.otherRows.has(w.id) || before.get(w.id) === w.is));
  const gaps = columns.filter((c) => c.missing !== 'pass').map((c) => c.name);
  const made: ReviewArtifact = {
    v: 1,
    data: { name: main.name, rows: from.rows, sha256: from.sha256, ...(main.pulled ? { from: main.pulled.from, at: main.pulled.at, ...(main.pulled.totalRows ? { totalRows: main.pulled.totalRows } : {}) } : {}) },
    ...(from.steps ? { steps: { raw: from.steps.raw, ...(from.steps.silver === undefined ? {} : { silver: from.steps.silver }), brief: from.steps.brief, by: from.steps.filters.filter((f) => f.confirmed).map((f) => short(f.label)) } } : {}),
    columns,
    ...(from.leftOut ? { leftOut: from.leftOut } : {}),
    ...(last ? { since: changesSince(last, from) } : {}),
    specs: parts.map(({ kind, id, title }) => ({ kind, id, title: short(title) })),
    preflight: [
      line('definitions', 'warn', from.assumed),
      line('missing', columns.some((c) => c.missing === 'fail') ? 'fail' : 'warn', gaps),
      line('charts', 'fail', parts.filter((p) => !p.works).map((p) => p.title)),
      line('checks', from.checks.every((c) => c.status === 'passed' || c.status === 'warning') ? 'warn' : 'fail', from.checks.filter((c) => c.status !== 'passed').map((c) => c.label)),
      line('takeaways', 'warn', stale.map((w) => w.title)),
    ],
  };
  const sql = writeSql([...from.views.map((v) => ({ kind: 'view' as const, ...v })), ...parts.flatMap(({ kind, id, sql }) => (sql ? [{ kind, id, sql }] : []))]);
  return { artifact: readSubmission({ artifact: made, sql }, m, from.sha256), sql };
}

// ---------- Reading one ----------

/** What each line looks at, and what it says. */
export const PREFLIGHT_WORDS: Record<PreflightId, { pass: string; found: (n: number) => string }> = {
  definitions: { pass: 'Every definition is confirmed', found: (n) => `${n} assumed ${n === 1 ? 'definition' : 'definitions'}` },
  missing: { pass: 'No column has many missing values', found: (n) => `${n} ${n === 1 ? 'column has' : 'columns have'} many missing values` },
  charts: { pass: 'Every chart and question works', found: (n) => `${n} ${n === 1 ? 'chart or question doesn\'t' : 'charts or questions don\'t'} work on this data` },
  checks: { pass: 'Every check of the data passed', found: (n) => `${n} ${n === 1 ? 'check' : 'checks'} of the data found something` },
  takeaways: { pass: 'No text is about older data', found: (n) => `${n} ${n === 1 ? 'text' : 'texts'} may be about older data` },
};
export const preflightWords = (l: PreflightLine) => (l.result === 'pass' ? PREFLIGHT_WORDS[l.id].pass : PREFLIGHT_WORDS[l.id].found(l.count));

/** Whether anything in it changed. */
export const nothingNew = (x: Since) => !x.newData && !x.filters && ![x.columns.added, x.columns.removed, x.definitions, ...[x.charts, x.words, x.questions, ...(x.measures ? [x.measures] : [])].flatMap((c) => [c.added, c.removed, c.changed])].some((l) => l.length);

/** The last thing said before it is published, in one line. */
export function publishWords({ version, audience, artifact: a, questions }: { version: number; audience: string; artifact: Pick<ReviewArtifact, 'leftOut'>; questions: number }): string {
  const n = (k: number, one: string) => `${k} ${one}${k === 1 ? '' : 's'}`;
  return [`Publishing v${version} ${audience}`, a.leftOut ? `${n(a.leftOut.filter((c) => c.personal).length, 'PII column')} excluded` : 'columns left out were not recorded', `${n(questions, 'reviewed Q&A spec')}`].join(' · ');
}
