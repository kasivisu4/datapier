// What is worth a look in a version before people rely on it, and what stands in the way of publishing it. Fixed checks
// raise flags, a model may suggest some, a person can raise one, and a reader's question arrives as one. A flag holds
// names, counts of rows and words someone wrote, never a row or a value of the data. Pure: no DOM, no I/O.
import { questionSpec } from './metadata';
import type { QuestionSpec } from './questionSpec';
import { s, type Infer } from './schema';
import { text } from './share';
import type { Review, Signed } from './stores';

/** `check`: DataPier worked it out. `ai`: a model or an agent suggested it. `person`: someone who checks the draft. */
export const FLAG_SOURCES = ['check', 'ai', 'person', 'reader_question'] as const;
export type FlagSource = (typeof FLAG_SOURCES)[number];
export const SEVERITIES = ['error', 'warning', 'info'] as const;
export type Severity = (typeof SEVERITIES)[number];
export const FLAG_STATES = ['open', 'resolved', 'overridden'] as const;
export type FlagState = (typeof FLAG_STATES)[number];
/** What it is about. `item` then names the column, definition or question. */
export const FLAG_KINDS = ['rows_dropped', 'fan_out', 'missing_up', 'question_failed', 'contract', 'definition', 'suggestion', 'question'] as const;
export type FlagKind = (typeof FLAG_KINDS)[number];

export const MAX_FLAG_TITLE = 1000, MAX_FLAG_DETAIL = 2000;
/** What one version can hold, and how many of one person's questions about a product can wait for an answer. */
export const MAX_FLAGS = 200, MAX_WAITING = 20;

const found = s.object({
  kind: s.oneOf(FLAG_KINDS), item: text(1000), severity: s.oneOf(SEVERITIES),
  title: s.string({ minLength: 1, maxLength: MAX_FLAG_TITLE }), detail: text(MAX_FLAG_DETAIL),
}, ['item', 'detail']);
/** A flag before it is anywhere: what is wrong, and with what. */
export type FoundFlag = Infer<typeof found>;
const list = s.array(found, { maxItems: MAX_FLAGS });
/** The same schemas as JSON, for the database to check by. */
export const FLAG_SCHEMAS = { flag: found.json, flags: list.json, answer: questionSpec.json };

export interface Flag extends FoundFlag {
  id: string;
  /** The draft it is about, or for a reader's question the version they were reading. */
  version: number;
  source: FlagSource;
  status: FlagState;
  /** Null for a check, which nobody made. */
  by: { userId: string; name: string } | null;
  at: string;
  /** `checked`: the definition behind it was checked. `gone`: the checks don't find it any more. */
  resolved?: { how: 'checked' | 'gone' | 'person'; by: { userId: string; name: string } | null; at: string; note?: string };
  /** An Owner let the version be published with it, and why. Readers see this. */
  override?: Signed & { note: string };
  /** What an engineer answered a reader. With `question`, the answer is worked out on whichever version is open. */
  reply?: Signed & { text: string; question?: QuestionSpec };
}

/** What readers see of an override. */
export interface Override extends Signed { title: string; note: string }

const wrong = (e: string) => new FlagError(`This flag can't be stored: ${e}`);
export class FlagError extends Error {}
export function readFlag(given: unknown): FoundFlag { const r = found.parse(given, 'flag'); if (!r.ok) throw wrong(r.error); return r.value; }
export function readFlags(given: unknown): FoundFlag[] { const r = list.parse(given, 'flags'); if (!r.ok) throw wrong(r.error); return r.value; }
export function readAnswer(given: unknown): QuestionSpec { const r = questionSpec.parse(given, 'answer'); if (!r.ok) throw wrong(r.error); return r.value as QuestionSpec; }

/** Whether it keeps a version from being published. What a model suggests never does on its own, nor a reader's question. */
export const blocks = (f: Pick<Flag, 'severity' | 'status' | 'source'>) => f.severity === 'error' && f.status === 'open' && (f.source === 'check' || f.source === 'person');
/** The flags of one version, without the readers' questions, which are about the product. */
export const flagsOf = (flags: readonly Flag[], version: number) => flags.filter((f) => f.version === version && f.source !== 'reader_question');
export const blocking = (flags: readonly Flag[], version: number) => flagsOf(flags, version).filter(blocks);
export const waitingQuestions = (flags: readonly Flag[]) => flags.filter((f) => f.source === 'reader_question' && f.status === 'open');
/** The same finding: a check that runs again doesn't raise it twice. */
export const flagKey = (f: Pick<FoundFlag, 'kind' | 'item'>) => `${f.kind} ${f.item ?? ''}`;
export const sameFinding = (a: FoundFlag, b: FoundFlag) => flagKey(a) === flagKey(b) && a.severity === b.severity && a.title === b.title && (a.detail ?? '') === (b.detail ?? '');
/** Checking a definition settles these, when they are about it. */
export const SETTLED_BY_CHECK: readonly FlagKind[] = ['rows_dropped', 'definition'];

// ---------- The fixed checks ----------

/** Over this share of the rows gone without a definition that says why, or made by a join, is an error. */
export const DROP_ERROR = 5, FAN_OUT_ERROR = 1;
/** More percentage points of a column missing than in the last version is worth a look. */
export const MISSING_POINTS = 10;

export interface Steps {
  /** The rows in the file, after the cleaning query when there is one, and in the charts. */
  raw: number; silver?: number; brief: number;
  /** The definitions that leave rows out on purpose, and whether someone agreed to them. */
  filters: { id: string; label: string; confirmed: boolean }[];
}
const n = (x: number) => x.toLocaleString('en-US'), rows = (x: number) => `${n(x)} ${x === 1 ? 'row' : 'rows'}`;
export const share = (part: number, of: number) => { const p = of ? (part / of) * 100 : 0; return `${p > 0 && p < 0.1 ? '<0.1' : p.toFixed(1)}%`; };

/** The rows that go at each step, and which of them a confirmed definition explains. */
export function dropped({ raw, silver, brief, filters }: Steps) {
  const from = silver ?? raw, byCleaning = Math.max(0, raw - from), byBrief = Math.max(0, from - brief), unsure = filters.filter((f) => !f.confirmed);
  const explained = byBrief > 0 && filters.length > 0 && !unsure.length;
  return { byCleaning, byBrief, explained, unexplained: byCleaning + (explained ? 0 : byBrief), unsure, added: Math.max(0, from - raw) };
}

export interface CheckFrom extends Steps {
  /** Columns with many more missing values than in the version before. */
  missingUp: string[];
  last?: number;
  /** Reviewed questions that don't work on this data. */
  failed: { id: string; question: string }[];
}
/** What the fixed checks find. The same data and definitions always give the same flags. */
export function findFlags(from: CheckFrom): FoundFlag[] {
  const { raw, filters } = from, d = dropped(from), out: FoundFlag[] = [];
  const severity = raw && (d.unexplained / raw) * 100 > DROP_ERROR ? 'error' as const : 'warning' as const;
  if (d.byCleaning) out.push({ kind: 'rows_dropped', item: 'silver', severity, title: `The cleaning query leaves out ${rows(d.byCleaning)} (${share(d.byCleaning, raw)})`, detail: 'No definition explains them.' });
  if (d.byBrief && !d.explained) {
    const by = d.unsure[0];
    out.push({ kind: 'rows_dropped', item: by?.id ?? 'brief', severity, title: `The charts leave out ${rows(d.byBrief)} (${share(d.byBrief, raw)})`, detail: filters.length ? `“${d.unsure.map((f) => f.label).join('”, “')}” leaves them out, and nobody has confirmed it.` : 'No definition explains them.' });
  }
  if (d.added) out.push({ kind: 'fan_out', item: 'silver', severity: (d.added / raw) * 100 > FAN_OUT_ERROR ? 'error' : 'warning', title: `The cleaning query makes ${rows(d.added)} more than the file has (${share(d.added, raw)})`, detail: 'A join that matches a row more than once counts it more than once.' });
  for (const c of from.missingUp) out.push({ kind: 'missing_up', item: c, severity: 'warning', title: `“${c.slice(0, 200)}” has many more missing values than in version ${from.last}`, detail: `At least ${MISSING_POINTS} percentage points more of its values are missing.` });
  for (const q of from.failed) out.push({ kind: 'question_failed', item: q.id, severity: 'error', title: `“${q.question.slice(0, 600)}” no longer works`, detail: 'This reviewed question ran again on the data of this version, and gave no result.' });
  return out.slice(0, MAX_FLAGS);
}

/** The columns that miss 10 or more percentage points more than before. Only their names go on: how much is missing is a statistic of the data. */
export const missingUp = (before: Readonly<Record<string, number>>, now: Readonly<Record<string, number>>): string[] =>
  Object.keys(now).filter((c) => before[c] !== undefined && now[c] - before[c] >= MISSING_POINTS);

// ---------- Definitions, against the last published version ----------

/** `unchanged`: the same as before, when someone agreed to it. `unconfirmed`: the same, and nobody ever has. */
export type DefinitionState = 'new' | 'changed' | 'unchanged' | 'unconfirmed';
type Said = { id: string; value: string | null };
export function definitionState(f: Said, last: { brief: (Said & { confirmed: boolean })[]; reviews: Pick<Review, 'kind' | 'item'>[] } | null | undefined): DefinitionState {
  const was = last?.brief.find((x) => x.id === f.id);
  if (!last || !was || was.value === null) return f.value === null && was ? 'unchanged' : 'new';
  if (was.value !== f.value) return 'changed';
  return was.confirmed || last.reviews.some((r) => r.kind === 'definition' && r.item === f.id) ? 'unchanged' : 'unconfirmed';
}

/** The definitions someone agreed to in the last published version, and that still say the same, stay confirmed in the next one. */
export const stillConfirmed = <F extends Said & { confirmed: boolean }>(brief: F[], last: Parameters<typeof definitionState>[1]): F[] =>
  brief.map((f) => (!f.confirmed && f.value !== null && definitionState(f, last) === 'unchanged' ? { ...f, confirmed: true } : f));
