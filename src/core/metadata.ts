// What a Data Product keeps besides its data: specs, layout, words and definitions. The schema below lists every field
// allowed in, and an unknown one is refused, not dropped. There is no place in it for rows, results, a column's
// statistics or SQL, but for the one cleaning query (ADR 0004). Values can still be named, by a filter, a group or a takeaway. Pure: no DOM, no I/O.
import type { Doc } from './edit';
import { isBlock, isNote, MAX_TEXT, TEXT_STYLES, type BlockSource, type Layout, type Tile, type TileSource } from './layout';
import { QUESTION_MARKS, staysHere, type QuestionSpec } from './questionSpec';
import { s, type Schema } from './schema';
import { channel, choices, choicesOf, columnType, filter, groupings, layoutOf, only, patch, sharedColumns, specSources, takeaway, text, type SharedColumn, type SharedField } from './share';
import { usedMeasures, type UsedMeasure } from './sharedMeasures';
import { MAX_SILVER } from './silver';
import type { SavedGrouping } from './types';

/** A question as a spec: what is asked and how the answer reads, never its SQL or its result. */
const asked = {
  question: text(4000), title: text(), explanation: text(1000),
  chart: s.object({ mark: s.oneOf(QUESTION_MARKS), x: channel, y: channel, color: channel, filter: s.array(filter, { maxItems: 50 }) }, ['x', 'y', 'color', 'filter']),
};
export const questionSpec = s.object(asked);

/** What made the numbers (spec/versions.ts). A pack is part of it: packs write the SQL behind definitions and measures. */
export interface MadeWith { format: number; compiler: number; pack: { id: string; version: number } }

/** Where data can come from. The address and the query are for engineers, and are kept apart (`Origin`, core/stores.ts). */
export const PULLED_FROM = ['file', 'link', 'clickhouse', 'share', 'product'] as const;
export interface Pulled { from: (typeof PULLED_FROM)[number]; /** When its rows were read. */ at: string; /** How many rows there were, when only the first ones were taken. */ totalRows?: number }

/** Where exactly the data came from, and notes someone sent along. For engineers: readers and the audit log never get it, and the query runs again only when an Engineer refreshes the product, after seeing it. */
export interface Origin { address?: string; query?: string; notes?: string; /** The columns someone left out, for who checks it: never a value or a type. */ leftOut?: LeftOutColumn[] }
/** `personal`: it may say who someone is. */
export interface LeftOutColumn { name: string; personal?: true }

/** `personal`: it may say who someone is, and the person who promoted it chose to include it. */
export interface MetaColumn extends SharedColumn { personal?: true }

/** One table of the snapshot. Its columns by name and type, as they are uploaded. */
export interface MetaDataset { id: string; name: string; columns: MetaColumn[]; pulled?: Pulled }

/** A chart, which says what data it reads, or words, which read none. */
export type MetaTile = Omit<Tile, 'source' | 'dismissed'> & (
  | { source: Extract<TileSource, { kind: 'brief' | 'chart' }>; datasetId: string }
  | { source: BlockSource; datasetId?: undefined });

export interface MetaQuestion extends QuestionSpec { id: string; datasetId: string }

export interface ProductMetadata {
  v: 1;
  made: MadeWith;
  datasets: MetaDataset[];
  brief: SharedField[];
  groupings?: SavedGrouping[];
  /** The cleaning query between the data and the Brief's view. The one SQL kept here: a reader's browser runs it on the published data, after the same guard as any typed SQL (ADR 0004). */
  silver?: string;
  /** The workspace's shared measures it uses, each as it was then: a change to one never reaches what is published. */
  measures?: UsedMeasure[];
  layout: Omit<Layout, 'tiles'> & { tiles: MetaTile[] };
  questions: MetaQuestion[];
}

export class MetadataError extends Error {}

/** One main dataset for now. The list is there so that more need no new format. */
export const MAX_DATASETS = 1;
const MAX_CHARS = 2_000_000;

const TIME = /^\d{4}-\d\d-\d\dT[\d:.]+Z$/;
const time: Schema<string> = { json: { type: 'string', pattern: TIME.source }, parse: (v, path = '') => (typeof v === 'string' && TIME.test(v) ? { ok: true, value: v } : { ok: false, error: `${path} isn't a time.` }) };
const version = s.int({ min: 1, max: 1_000_000 });
const looks = { id: text(), patch, takeaway };
const KINDS: Record<string, Schema<unknown>> = {
  brief: s.object({ ...looks, source: specSources[0], datasetId: text() }, ['takeaway']),
  chart: s.object({ ...looks, source: specSources[1], datasetId: text() }, ['takeaway']),
  controls: s.object({ ...looks, source: s.object({ kind: only('controls'), date: text(1000), segment: text(1000) }, ['date', 'segment']) }, ['takeaway']),
  heading: s.object({ ...looks, source: s.object({ kind: only('heading'), text: text() }) }, ['takeaway']),
  text: s.object({ ...looks, source: s.object({ kind: only('text'), text: text(MAX_TEXT), style: s.oneOf(TEXT_STYLES.filter((x) => x !== 'note')), suggested: only(true) }, ['suggested']) }, ['takeaway']),
};

/** By its kind, so that what is wrong is said about the Tile it is, and not about the other kind. */
const tile: Schema<MetaTile> = {
  json: { anyOf: Object.values(KINDS).map((k) => k.json) },
  parse: (v, path = '') => {
    const kind = (v as { source?: { kind?: unknown } } | null)?.source?.kind;
    if (kind === 'sql' || kind === 'answer') return { ok: false, error: `${path} is written as SQL, which a Data Product can't hold.` };
    if (typeof kind !== 'string' || !Object.hasOwn(KINDS, kind)) return { ok: false, error: `${path} isn't a kind of chart or text a Data Product can hold.` };
    return KINDS[kind].parse(v, path) as ReturnType<Schema<MetaTile>['parse']>;
  },
};

const question = s.object({ id: text(), datasetId: text(), ...asked });

const metadata = s.object({
  v: s.int(),
  made: s.object({ format: version, compiler: version, pack: s.object({ id: text(), version }) }),
  datasets: s.array(s.object({
    id: text(), name: text(), columns: s.array(s.object({ name: text(1000), type: columnType, personal: only(true) }, ['personal']), { maxItems: 5000 }),
    pulled: s.object({ from: s.oneOf(PULLED_FROM), at: time, totalRows: s.int({ min: 1 }) }, ['totalRows']),
  }, ['pulled']), { maxItems: MAX_DATASETS }),
  brief: choices,
  groupings,
  silver: s.string({ minLength: 1, maxLength: MAX_SILVER }),
  measures: usedMeasures,
  layout: layoutOf(tile),
  questions: s.array(question, { maxItems: 200 }),
}, ['groupings', 'silver', 'measures']);

/** The same schema as JSON, for the database to check by (supabase/migrations). */
export const METADATA_SCHEMA = metadata.json;

const leftOutColumns = s.array(s.object({ name: text(1000), personal: only(true) }, ['personal']), { maxItems: 5000 });
export const LEFT_OUT_SCHEMA = leftOutColumns.json;
const originOf = s.object({ address: text(2000), query: s.string({ maxLength: 100_000 }), notes: s.string({ maxLength: 20_000 }), leftOut: leftOutColumns }, ['address', 'query', 'notes', 'leftOut']);
/** What may be written after an address: a key in a link, or a name and a password. */
const SECRETS = /[?#]|\/\/[^/]*@/;
export function readOrigin(json: unknown): Origin {
  const r = originOf.parse(json);
  if (!r.ok) throw new MetadataError(`Where the data came from can't be stored: ${r.error}`);
  if (SECRETS.test(r.value.address ?? '')) throw new MetadataError("Where the data came from can't be stored: the address may hold a password or a key.");
  return r.value as Origin;
}

/** Metadata as it may be stored. Throws, naming the field, on anything the schema doesn't list. */
export function readMetadata(json: unknown): ProductMetadata {
  const v = (json as { v?: unknown } | null)?.v;
  if (typeof v === 'number' && v > 1) throw new MetadataError('This was saved with a newer version of DataPier. Reload the page to get it.');
  const r = metadata.parse(json);
  if (!r.ok) throw new MetadataError(`This can't be stored: ${r.error}`);
  const doc = r.value as ProductMetadata;
  if (doc.v !== 1 || !doc.datasets.length) throw new MetadataError("This can't be stored: it names no dataset.");
  const { tiles } = doc.layout, known = new Set(doc.datasets.map((d) => d.id));
  for (const [what, ids] of [['charts', tiles.map((t) => t.id)], ['questions', doc.questions.map((q) => q.id)]] as const) {
    if (new Set(ids).size !== ids.length) throw new MetadataError(`This can't be stored: two ${what} have the same id.`);
  }
  for (const x of [...tiles, ...doc.questions]) {
    if (x.datasetId !== undefined && !known.has(x.datasetId)) throw new MetadataError(`This can't be stored: "${x.id}" reads the dataset "${x.datasetId}", which isn't in its list.`);
  }
  if (JSON.stringify(doc).length > MAX_CHARS) throw new MetadataError("This can't be stored: it is too large. Shorten its filters, groups or text.");
  return doc;
}

/** The Layout in it, as the dashboard keeps one. */
export const layoutOfMetadata = ({ layout }: Pick<ProductMetadata, 'layout'>): Layout => ({ ...layout, tiles: layout.tiles.map(({ datasetId: _, ...t }) => t as Tile) });

export interface LeftOut { id: string; why: string }

/**
 * The metadata of a dashboard, and what can't be part of it. `tiles`: every Tile on it, with the pack's own charts, so
 * that each says what data it reads. Evidence, results, reasons, chat and scratch notes stay in the browser.
 */
export function toMetadata({ made, dataset, doc, tiles, questions = [] }: { made: MadeWith; dataset: MetaDataset; doc: Doc; tiles: Tile[]; questions?: (QuestionSpec & { id: string })[] }): { metadata: ProductMetadata; leftOut: LeftOut[] } {
  const leftOut: LeftOut[] = [];
  const kept = tiles.flatMap((t): MetaTile[] => {
    const why = isNote(t) ? 'A scratch note is only for you.' : staysHere(t);
    if (why) { leftOut.push({ id: t.id, why }); return []; }
    const base = { id: t.id, patch: t.patch, ...(t.takeaway ? { takeaway: t.takeaway } : {}) };
    return [(isBlock(t) ? { ...base, source: t.source } : { ...base, source: t.source, datasetId: dataset.id }) as MetaTile];
  });
  const plain = {
    v: 1, made,
    datasets: [{
      id: dataset.id, name: dataset.name, ...(dataset.pulled ? { pulled: dataset.pulled } : {}),
      columns: sharedColumns(dataset.columns).map((c, i) => ({ ...c, ...(dataset.columns[i].personal ? { personal: true } : {}) })),
    }],
    brief: choicesOf(doc.brief),
    ...(doc.brief.groupings?.length ? { groupings: doc.brief.groupings } : {}),
    ...(doc.brief.silver ? { silver: doc.brief.silver } : {}),
    ...(doc.brief.measures?.length ? { measures: doc.brief.measures } : {}),
    layout: { ...doc.layout, tiles: kept },
    questions: questions.map(({ id, question, title, chart, explanation }) => ({ id, datasetId: dataset.id, question, title, chart, explanation })),
  };
  // Through JSON, as it will be stored: a field left undefined is not a field.
  return { metadata: readMetadata(JSON.parse(JSON.stringify(plain))), leftOut };
}
