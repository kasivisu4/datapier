// Measures a team defines once and uses in many Data Products: a name, a formula and a unit. The formula is a small
// structure and never SQL, so it can't read anything but the columns it names, and says itself which those are. Each
// dashboard and version keeps its own copy, so changing one here never changes a published number. Pure: no DOM, no I/O.
import { quantileContSql, textSql } from './dialect';
import { kindOf, quoteIdent, type DomainPack, type Kpi, type Measure } from './pack';
import { s, type Infer } from './schema';
import type { ColumnProfile } from './types';

export class MeasureError extends Error {}

export const MEASURE_AGGREGATES = ['count', 'sum', 'mean', 'median', 'min', 'max', 'distinct'] as const;
export type MeasureAggregate = (typeof MEASURE_AGGREGATES)[number];
export const AGGREGATE_WORDS: Record<MeasureAggregate, string> = { count: 'Count of rows', sum: 'Sum of', mean: 'Average of', median: 'Median of', min: 'Lowest', max: 'Highest', distinct: 'Different values of' };
export const MEASURE_UNITS = ['number', 'count', '%'] as const;
export const MAX_MEASURES = 200, MAX_MEASURES_USED = 20, MAX_MEASURE_NAME = 100;

const column = s.string({ minLength: 1, maxLength: 1000 });
const part = s.object({
  aggregate: s.oneOf(MEASURE_AGGREGATES),
  /** What it is worked out from. A count of rows has none. */
  column,
  /** Only the rows where this column is one of these. */
  where: s.object({ column, is: s.array(s.string({ maxLength: 1000 }), { maxItems: 100 }) }),
}, ['column', 'where']);
export type MeasurePart = Infer<typeof part>;
const formula = s.object({ top: part, /** What it is divided by. */ per: part }, ['per']);
export type MeasureFormula = Infer<typeof formula>;

const said = { name: s.string({ minLength: 1, maxLength: MAX_MEASURE_NAME }), about: s.string({ maxLength: 500 }), unit: s.oneOf(MEASURE_UNITS), formula };
const spec = s.object(said, ['about']);
/** What someone defines. */
export type MeasureSpec = Infer<typeof spec>;
const id = s.string({ minLength: 1, maxLength: 100 }), revision = s.int({ min: 1 });
export const usedMeasures = s.array(s.object({ id, revision, ...said }, ['about']), { maxItems: MAX_MEASURES_USED });
/** The copy a dashboard or version keeps: which measure it is, and as of which change to it. */
export interface UsedMeasure extends MeasureSpec { id: string; revision: number }

/** For a Tool to take one. */
export const measureSpec = spec;
/** The same schema as JSON, for the database to check by. */
export const MEASURE_SCHEMAS = { measure: spec.json };

/** A Data Product that uses a measure: in the version readers have, in its draft, or both. */
export interface MeasureUse { productId: string; title: string; /** The number of the version, and which change of the measure is in it. */ published?: { version: number; revision: number }; draft?: { version: number; revision: number } }
/** One on the workspace's list. */
export interface SharedMeasure extends UsedMeasure { by: { userId: string; name: string }; at: string; usedBy: MeasureUse[] }

/** What is wrong with a formula beyond its form, or null. */
export function formulaProblem({ unit, formula: { top, per } }: Pick<MeasureSpec, 'unit' | 'formula'>): string | null {
  for (const p of [top, per]) {
    if (!p) continue;
    if (p.aggregate !== 'count' && !p.column) return `Choose the column for “${AGGREGATE_WORDS[p.aggregate]}”.`;
    if (p.where && !p.where.is.length) return `Say which values of “${p.where.column}” count.`;
  }
  return unit === '%' && !per ? 'A percentage needs something to divide by.' : null;
}
export function readMeasure(given: unknown): MeasureSpec {
  const r = spec.parse(given, 'measure');
  if (!r.ok) throw new MeasureError(`This measure can't be stored: ${r.error}`);
  const name = r.value.name.trim(), problem = !name ? 'Give it a name.' : formulaProblem(r.value);
  if (problem) throw new MeasureError(problem);
  const about = r.value.about?.trim(), { about: _, ...rest } = r.value;
  return { ...rest, name, ...(about ? { about } : {}) };
}
export const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The columns it can't be worked out without. */
export const columnsOf = ({ formula: { top, per } }: Pick<MeasureSpec, 'formula'>): string[] => [...new Set([top, per].flatMap((p) => (p ? [p.column, p.where?.column] : [])).filter((c): c is string => !!c))];

const q = quoteIdent;
const AGG: Record<MeasureAggregate, (c: string | undefined) => string> = {
  count: (c) => (c ? `count(${c})` : 'count(*)'), sum: (c) => `sum(${c})`, mean: (c) => `avg(${c})`, median: (c) => quantileContSql(c!, 0.5), min: (c) => `min(${c})`, max: (c) => `max(${c})`, distinct: (c) => `count(DISTINCT ${c})`,
};
const partSql = (p: MeasurePart) => `${AGG[p.aggregate](p.column && q(p.column))}${p.where ? ` FILTER (WHERE CAST(${q(p.where.column)} AS VARCHAR) IN (${p.where.is.map(textSql).join(', ')}))` : ''}`;
export function measureSql({ unit, formula: { top, per } }: Pick<MeasureSpec, 'unit' | 'formula'>): string {
  return per ? `${unit === '%' ? '100.0 * ' : '1.0 * '}${partSql(top)} / nullif(${partSql(per)}, 0)` : partSql(top);
}
const partWords = (p: MeasurePart) => `${AGGREGATE_WORDS[p.aggregate]}${p.column ? `${p.aggregate === 'count' ? ' with' : ''} ${p.column}` : ''}${p.where ? ` where ${p.where.column} is ${p.where.is.join(' or ')}` : ''}`;
export const formulaWords = ({ formula: { top, per } }: Pick<MeasureSpec, 'formula'>) => partWords(top) + (per ? ` ÷ ${partWords(per).replace(/^./, (c) => c.toLowerCase())}` : '');

/** As charts, answers and the model get it, beside the Domain pack's own. */
export const asMeasure = (m: UsedMeasure): Measure => ({
  id: m.id, label: m.name, ...(m.unit === '%' ? { axis: `${m.name} (%)` } : {}), sql: measureSql(m), unit: m.unit,
  ...(!m.formula.per && (m.formula.top.aggregate === 'count' || m.formula.top.aggregate === 'sum') ? { additive: true } : {}), uses: [],
});
/** As a headline number. */
export const asKpi = (m: UsedMeasure): Kpi => ({
  id: m.id, label: m.name, sql: measureSql(m), format: m.unit === '%' ? 'pct' : m.unit === 'count' ? 'int' : 'number', means: m.about || 'A shared measure of your workspace.', formula: formulaWords(m), grain: 'One row of the file', uses: [],
});

/** A pack with the measures a Brief took from the workspace beside its own, wherever the pack's are read. */
export const withShared = (pack: DomainPack): DomainPack => ({
  ...pack,
  measures: (brief) => [...pack.measures(brief), ...(brief.measures ?? []).map(asMeasure)],
  kpis: (brief) => [...pack.kpis(brief), ...(brief.measures ?? []).map(asKpi)],
});

/** Why it can't be worked out on this data, or null. */
export function measureProblem(m: Pick<MeasureSpec, 'formula'>, columns: readonly Pick<ColumnProfile, 'name' | 'type'>[]): string | null {
  const there = new Map(columns.map((c) => [c.name, c.type])), gone = columnsOf(m).filter((c) => !there.has(c));
  if (gone.length) return `This data has no ${gone.map((c) => `“${c}”`).join(' or ')}.`;
  const words = [m.formula.top, m.formula.per].find((p) => p?.column && ['sum', 'mean', 'median'].includes(p.aggregate) && kindOf(there.get(p.column)!) !== 'number');
  return words ? `“${words.column}” isn't a number in this data.` : null;
}

/** Whether a dashboard's copy says something else than the list does now. */
export const isBehind = (used: Pick<UsedMeasure, 'revision'>, now: Pick<UsedMeasure, 'revision'> | undefined) => !!now && now.revision > used.revision;
/** Who has to be told before it changes, in one line. */
export const usedByWords = (uses: readonly Pick<MeasureUse, 'title'>[]) => (uses.length ? `${uses.length} ${uses.length === 1 ? 'Data Product uses' : 'Data Products use'} it: ${uses.map((u) => `“${u.title}”`).join(', ')}` : 'No Data Product uses it');
/** The products somebody wasn't told of. */
export const notWarnedOf = (uses: readonly MeasureUse[], warned: readonly string[]) => uses.filter((u) => !warned.includes(u.productId));
