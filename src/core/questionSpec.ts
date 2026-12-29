// Question spec: what a question asks and how its answer reads, in the same small language as a Chart spec.
// The compiler writes the SQL each time it runs (compileQuestion in spec/compile.ts), so the SQL is never what is kept,
// and an answer needs no model to run again. Pure: no DOM, no I/O.
import { cleanPatch, type ChartSpec, type Mark } from './chartSpec';
import type { Tile } from './layout';

/** The marks an answer can have. A histogram is left out: it is drawn from every row, not from one short result. */
export const QUESTION_MARKS = ['bar', 'point', 'line', 'number', 'table'] as const satisfies readonly Mark[];

/** What is asked for: which numbers, grouped by what, over which rows. */
export type QuestionChart = Pick<ChartSpec, 'x' | 'y' | 'color' | 'filter'> & { mark: (typeof QUESTION_MARKS)[number] };

export interface QuestionSpec {
  question: string;
  /** What the answer's chart is called. */
  title: string;
  chart: QuestionChart;
  /** One sentence on how the number is worked out. */
  explanation: string;
}

/** Only what a question is, whatever else is kept beside it. */
export const questionFields = ({ question, title, explanation, chart }: QuestionSpec): QuestionSpec => ({ question, title, explanation, chart });

/** The question as a Tile: a chart like any other, that remembers what was asked. */
export const questionTile = (id: string, q: QuestionSpec): Tile => ({
  id, source: { kind: 'chart', asked: { question: q.question, explanation: q.explanation } }, patch: cleanPatch({ ...q.chart, title: q.title || q.question }),
});

/** How the answer is drawn in the conversation. Groups in a group need two columns of names, which only a table shows. */
export const answerKind = (c: QuestionChart): 'line' | 'bar' | 'table' | 'number' => (c.color && c.mark !== 'number' ? 'table' : c.mark === 'point' ? 'bar' : c.mark);

export const SQL_STAYS = "Written as SQL, so it can't be part of a Data Product.";

/**
 * The dashboard's filters a pinned answer was narrowed by, to say on it: it was asked about other rows, perhaps. Empty
 * for a chart that isn't an answer, and for one whose SQL reads around the filters (`where` is what was applied to it).
 */
export const narrowedBy = (t: Tile, where: string | undefined, says: string[]): string[] =>
  (t.source.kind === 'answer' && where) || (t.source.kind === 'chart' && t.source.asked) ? says : [];

/**
 * Why a Tile can't be part of a Data Product, or null when it can. Its SQL was written by hand or by a model, so
 * nothing says which definitions it follows, and only specs are published.
 */
export const staysHere = (t: Tile): string | null => (t.source.kind === 'sql' || t.source.kind === 'answer' ? SQL_STAYS : null);

/** Whether a title promises a percentage of something. */
export const saysShare = (title: string) => /\b(share|percent|percentage|proportion)s?\b|%/i.test(title);
