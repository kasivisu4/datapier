// From a dashboard to what a Data Product holds of it: the columns, charts, words and questions someone chose, and
// nothing about the others. What needs a column that was left out is left out too, so that no number changes its meaning.
// Pure: no DOM, no I/O.
import { columnOf } from '../core/chartEdit';
import type { Channel, ChartSpec } from '../core/chartSpec';
import type { Doc } from '../core/edit';
import { filterColumn, type Filter } from '../core/filter';
import { blockWords, isBlock, isNote, type Layout, type Tile } from '../core/layout';
import { readMetadata, toMetadata, type LeftOut, type MadeWith, type MetaDataset, type ProductMetadata, type Pulled } from '../core/metadata';
import type { DomainPack } from '../core/pack';
import { mayIdentify } from '../core/personal';
import { staysHere, type QuestionSpec } from '../core/questionSpec';
import { columnsOf as columnsOfMeasure } from '../core/sharedMeasures';
import { semanticTypes } from '../core/semantic';
import { briefFrom } from '../core/share';
import type { Brief, DatasetProfile } from '../core/types';
import { specOf } from './buildSpec';
import { autoTitle, compile, compileQuery, compileQuestion, type CompileContext } from './compile';

/** What is on screen now. */
export interface Dashboard { pack: DomainPack; profile: DatasetProfile; doc: Doc; /** With the pack's own charts. */ tiles: Tile[]; questions: (QuestionSpec & { id: string })[] }

export interface OfferedColumn {
  name: string;
  type: string;
  /** What it may say about a person. It starts unticked. */
  personal?: string;
  /** Why it can't be left out. */
  locked?: string;
}
export interface OfferedPart {
  id: string;
  /** A note is a scratch note: it goes to the engineers beside the draft, never on the dashboard. */
  kind: 'chart' | 'words' | 'question' | 'note';
  title: string;
  /** The columns it can't be shown without. */
  needs: string[];
  /** Why it can't be part of a Data Product at all. */
  stays?: string;
}
export interface Offer { columns: OfferedColumn[]; parts: OfferedPart[] }

export interface Chosen {
  title: string;
  columns: readonly string[];
  /** IDs of charts, words and questions. */
  parts: readonly string[];
}

/** The columns some SQL names. DataPier writes every column of the data in quotes. */
const columnsIn = (sql: string, known: ReadonlySet<string>): string[] =>
  [...sql.matchAll(/"((?:[^"]|"")+)"/g)].map((m) => m[1].replaceAll('""', '"')).filter((c) => known.has(c));

type Context = CompileContext & { view: string };
const contextOf = (pack: DomainPack, brief: Brief, profile: DatasetProfile): Context =>
  ({ brief, measures: pack.measures(brief), fields: semanticTypes(profile, pack.derivedColumns, brief), view: pack.viewName });

const specFor = (t: Tile, pack: DomainPack, brief: Brief): ChartSpec => {
  const { source } = t;
  return specOf(t, source.kind === 'brief' ? pack.charts(brief).find((c) => c.id === source.chartId) : undefined);
};

/** What a chart comes to: what it draws, and its numbers as one query. The same is the same numbers from the same view. */
function written(spec: ChartSpec, ctx: Context): unknown[] | null {
  const drawn = compile(spec, ctx), table = compileQuery(spec.mark === 'number' ? spec : { ...spec, mark: 'table' }, ctx, ctx.view, true);
  return drawn.ok || table.ok ? [drawn.ok ? drawn.shape : null, table.ok ? table.sql : null] : null;
}
const writtenQuestion = (q: QuestionSpec, ctx: Context) => { const r = compileQuestion(q.chart, ctx, ctx.view); return r.ok ? [r.sql] : null; };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Every piece of text in what was written: each is SQL, or a name in it. */
const texts = (v: unknown): string[] => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(texts) : []);

const filterColumns = (filters: readonly Filter[] | null | undefined, brief: Brief) =>
  (filters ?? []).flatMap((f) => { try { return [filterColumn(f, brief)]; } catch { return []; } });

/** Every column a chart or question reads: the ones it names, and the ones behind its measures. */
function needs(spec: ChartSpec | QuestionSpec['chart'], wrote: unknown[], brief: Brief, known: ReadonlySet<string>): string[] {
  const drill = 'drill' in spec ? spec.drill ?? [] : [];
  const channels: (Channel | undefined)[] = [spec.x, spec.y, spec.color, ...drill.map((d) => d.channel)];
  const named = [...channels.map((c) => columnOf(c, brief)), ...filterColumns(spec.filter, brief)].filter((c): c is string => !!c && known.has(c));
  return [...new Set([...named, ...texts(wrote).flatMap((x) => (known.has(x) ? [x] : columnsIn(x, known)))])];
}

/** What there is to choose from. */
export function offerOf({ pack, profile, doc, tiles, questions }: Dashboard): Offer {
  const { brief } = doc, ctx = contextOf(pack, brief, profile), known = new Set(profile.columns.map((c) => c.name));
  const defined = new Set(columnsIn(pack.compileSelect(brief), known)), filtered = new Set(filterColumns(doc.layout.filters, brief));
  return {
    columns: profile.columns.map((c) => {
      const personal = mayIdentify(c);
      const locked = defined.has(c.name) ? 'The definitions are worked out from it' : filtered.has(c.name) ? 'The dashboard is filtered by it' : null;
      return { name: c.name, type: c.type, ...(personal ? { personal } : {}), ...(locked ? { locked } : {}) };
    }),
    parts: [
      ...tiles.map((t): OfferedPart => {
        if (isBlock(t)) return { id: t.id, kind: isNote(t) ? 'note' : 'words', title: blockWords(t.source), needs: [] };
        const spec = specFor(t, pack, brief), stays = staysHere(t), base = { id: t.id, kind: 'chart' as const, title: spec.title || (stays ? '' : autoTitle(spec, ctx)) || 'Untitled chart' };
        if (stays) return { ...base, needs: [], stays };
        const wrote = written(spec, ctx);
        return wrote ? { ...base, needs: needs(spec, wrote, brief, known) } : { ...base, needs: [], stays: "It can't be drawn with this data." };
      }),
      ...questions.map((q): OfferedPart => {
        const wrote = writtenQuestion(q, ctx), base = { id: q.id, kind: 'question' as const, title: q.question || q.title };
        return wrote ? { ...base, needs: needs(q.chart, wrote, brief, known) } : { ...base, needs: [], stays: "It can't be answered with this data." };
      }),
    ],
  };
}

/** What is ticked at first: everything but notes and what may say who someone is. A column that is locked has to be decided on. */
export const firstChoice = (offer: Offer): Pick<Chosen, 'columns' | 'parts'> => ({
  columns: offer.columns.filter((c) => !c.personal).map((c) => c.name),
  parts: offer.parts.filter((p) => !p.stays && p.kind !== 'note').map((p) => p.id),
});

/** The notes someone sends along to the engineers. */
export const notesSent = (tiles: readonly Tile[], parts: readonly string[]) => tiles.flatMap((t) => (isBlock(t) && isNote(t) && parts.includes(t.id) ? [blockWords(t.source)] : [])).join('\n\n');

/** The columns a part still needs. */
export const missingFor = (part: Pick<OfferedPart, 'needs'>, columns: readonly string[]) => part.needs.filter((c) => !columns.includes(c));

export class PromoteError extends Error {}

/** The Layout with nothing left in it that names a column that was left out, or a value of one. */
function layoutWithout(layout: Layout, gone: ReadonlySet<string>, title: string): Layout {
  const { rail, controls, presets, header, ...rest } = layout;
  const stays = (c: string) => !gone.has(c);
  const says = (r: { id: string; name: string }) => [...gone].some((c) => r.id.includes(c) || r.name.includes(c));
  const kept = presets && { kept: presets.kept.filter((p) => p.filters.every((f) => stays(f.column))), removed: presets.removed.filter((r) => !says(r)) };
  return {
    ...rest, header: { ...header, title },
    ...(rail ? { rail: rail.filter(stays) } : {}), ...(controls ? { controls: controls.filter((c) => stays(c.column)) } : {}), ...(kept ? { presets: kept } : {}),
  };
}

/** The definitions and the Layout without the columns that were left out. The charts stay: whether each still works is asked of it. */
export const docWithout = (doc: Doc, gone: ReadonlySet<string>, title: string): Doc => ({
  brief: {
    ...doc.brief,
    fields: Object.fromEntries(Object.entries(doc.brief.fields).map(([id, f]) => [id, f.kind === 'role' && f.value !== null && gone.has(f.value) ? { ...f, value: null, status: 'assumed' as const } : f])),
    groupings: doc.brief.groupings?.filter((g) => !gone.has(g.column)),
    measures: doc.brief.measures?.filter((m) => !columnsOfMeasure(m).some((c) => gone.has(c))),
  },
  layout: layoutWithout(doc.layout, gone, title),
});

/**
 * What is stored of the dashboard, and what isn't. `source`: the name of the data, and the columns as they are in the
 * snapshot. Each chart is then read as a reader will, from the chosen columns alone, and stays only if it says the same.
 */
export function promote(from: Dashboard, chosen: Chosen, { made, name, columns, pulled }: { made: MadeWith; name: string; columns: { name: string; type: string }[]; pulled?: Pulled }): { metadata: ProductMetadata; leftOut: LeftOut[] } {
  const { pack, profile, doc, tiles, questions } = from, offer = offerOf(from), ticked = new Set(chosen.columns), wanted = new Set(chosen.parts);
  const locked = offer.columns.find((c) => c.locked && !ticked.has(c.name));
  if (locked) throw new PromoteError(`"${locked.name}" can't be left out. ${locked.locked}.`);
  if (!ticked.size) throw new PromoteError('Choose at least one column.');
  const gone = new Set(profile.columns.map((c) => c.name).filter((c) => !ticked.has(c)));
  const personal = new Set(offer.columns.filter((c) => c.personal).map((c) => c.name));

  const leftOut: LeftOut[] = [];
  const takes = (id: string) => {
    const part = offer.parts.find((p) => p.id === id);
    if (!part || !wanted.has(id)) return false;
    const missing = missingFor(part, chosen.columns);
    const why = part.stays ?? (missing.length ? `It needs ${missing.map((c) => `"${c}"`).join(' and ')}, which you left out.` : null);
    if (why) leftOut.push({ id, why });
    return !why;
  };
  const { brief, layout } = docWithout(doc, gone, chosen.title.trim().slice(0, 200));
  const dataset: MetaDataset = { id: 'main', name: name.slice(0, 200), columns: columns.filter((c) => ticked.has(c.name)).map((c) => ({ ...c, ...(personal.has(c.name) ? { personal: true as const } : {}) })), ...(pulled ? { pulled } : {}) };
  if (dataset.columns.length !== ticked.size) throw new PromoteError('The data has changed since you chose its columns. Start again.');
  const store = (keep: (id: string) => boolean) => toMetadata({
    made, dataset, doc: { brief, layout },
    tiles: tiles.filter((t) => keep(t.id)), questions: questions.filter((q) => keep(q.id)),
  }).metadata;
  const first = store(takes);

  // As a reader opens it.
  const part = { ...profile, columns: profile.columns.filter((c) => ticked.has(c.name)) };
  const read = briefFrom(first, pack, part), before = contextOf(pack, doc.brief, profile), after = contextOf(pack, read, part);
  if (pack.compileSelect(read) !== pack.compileSelect(doc.brief)) throw new PromoteError("These columns would change what the numbers mean, so this can't be promoted. Include the columns the definitions read.");
  const changed = new Set([
    ...tiles.filter((t) => !isBlock(t) && !staysHere(t) && !same(written(specFor(t, pack, read), after), written(specFor(t, pack, doc.brief), before))).map((t) => t.id),
    ...questions.filter((q) => !same(writtenQuestion(q, after), writtenQuestion(q, before))).map((q) => q.id),
  ]);
  const kept = [...first.layout.tiles.map((t) => t.id), ...first.questions.map((q) => q.id)];
  const lost = kept.filter((id) => changed.has(id));
  leftOut.push(...lost.map((id) => ({ id, why: 'It would say something else without the columns you left out.' })));
  return { metadata: lost.length ? store((id) => kept.includes(id) && !changed.has(id)) : first, leftOut };
}

const KINDS: [RegExp, string][] = [[/INT|DECIMAL|NUMERIC|DOUBLE|FLOAT|REAL/i, 'number'], [/DATE|TIME/i, 'date'], [/BOOL/i, 'yes or no']];
const kindOf = (type: string) => KINDS.find(([test]) => test.test(type))?.[1] ?? 'text';

/**
 * The next version of a Data Product with new data: the same charts, words, questions and definitions, on the same
 * columns. A person confirmed the definitions on the old data, so they are only assumed on the new. Throws, saying what
 * is missing, when they can't be kept.
 */
export function renew(old: ProductMetadata, { pack, profile }: Pick<Dashboard, 'pack' | 'profile'>, { made, name, columns, pulled }: { made: MadeWith; name: string; columns: { name: string; type: string }[]; pulled?: Pulled }): ProductMetadata {
  const [main] = old.datasets, there = new Map(columns.map((c) => [c.name, c.type]));
  const missing = main.columns.filter((c) => !there.has(c.name)), other = main.columns.filter((c) => there.has(c.name) && kindOf(there.get(c.name)!) !== kindOf(c.type));
  if (missing.length) throw new PromoteError(`This data has no ${missing.map((c) => `"${c.name}"`).join(', ')}, which the last version has.`);
  if (other.length) throw new PromoteError(`${other.map((c) => `"${c.name}" was a ${kindOf(c.type)} and is a ${kindOf(there.get(c.name)!)} here`).join('. ')}.`);
  const next: ProductMetadata = {
    ...old, made, brief: old.brief.map((f) => ({ ...f, confirmed: false })),
    datasets: [{ ...main, name: name.slice(0, 200), columns: main.columns.map((c) => ({ ...c, type: there.get(c.name)! })), pulled }],
  };
  const read = briefFrom(next, pack, { ...profile, columns: profile.columns.filter((c) => main.columns.some((x) => x.name === c.name)) });
  const lost = old.brief.filter((f) => f.value !== null && read.fields[f.id]?.value !== f.value).map((f) => `"${read.fields[f.id]?.label ?? f.id}"`);
  const unmeasured = (old.measures ?? []).filter((m) => !read.measures?.some((x) => x.id === m.id)).map((m) => `"${m.name}"`);
  if (unmeasured.length) throw new PromoteError(`This data can't be used for the shared measure ${unmeasured.join(', ')}.`);
  if (lost.length) throw new PromoteError(`This data can't keep what the last version says for ${lost.join(', ')}. Promote it from its own dashboard instead.`);
  return readMetadata(JSON.parse(JSON.stringify(next)));
}
