// What a share link holds besides the data: the Domain pack, the choices in the Brief, and the Layout.
// Anyone can write a share, so opening one trusts nothing in it. The Brief is drafted again from the data
// and only choices it offers are taken over; the Layout must match the schema below exactly. Pure: no DOM, no I/O.
import { emptyBrief, reduceBrief } from './brief';
import { AGGREGATES, MARKS, TIME_UNITS, type Channel, type ChartPatch, type ChartSpec, type Note, HUE_CHOICES, GROUP_SCHEMES, RAMP_SCHEMES, SCALE_TYPES, applyPatch, fromOldLook } from './chartSpec';
import type { Doc } from './edit';
import type { Filter, FilterValue } from './filter';
import { CONTROL_IDS, MAX_CONTROLS } from './filterControls';
import type { SavedPresets } from './filterPresets';
import { MAX_GROUPINGS, MAX_GROUPS } from './groupings';
import { KPI_DETAIL_IDS } from './kpis';
import { isNote, MAX_TEXT, TEXT_STYLES, type Layout, type Tile, type TileSource } from './layout';
import { quoteIdent, type DomainPack } from './pack';
import { s, type Schema } from './schema';
import { measureProblem, usedMeasures, type UsedMeasure } from './sharedMeasures';
import { columnOf } from './chartEdit';
import { logScales } from './tileFacts';
import type { Brief, BriefField, DatasetProfile, Source, SavedGrouping } from './types';

/** The limits the database enforces (supabase/migrations), for saying them up front. */
export const MAX_MB = 10;
export const MAX_LINKS = 10;

/** @guide share 0
 * ::: warning A link shares the whole file
 * It uploads a copy of your data. Anyone with the link can read every row until you delete it, and the owner of the DataPier site can see it too.
 * :::
 */

export interface SharedField {
  id: string;
  value: string | null;
  /** The person who shared it accepted this value. */
  confirmed: boolean;
  by: Source;
}

export interface SharedColumn { name: string; type: string }

export interface SharedDoc {
  v: 1;
  /** The data's columns in order, with the types its CSV text is read back as. */
  columns: SharedColumn[];
  pack: string;
  brief: SharedField[];
  /** The groupings someone saved in the Brief. A link made before there were any has none. */
  groupings?: SavedGrouping[];
  /** The cleaning query (core/silver.ts). It passes the same guard as any typed SQL before it runs. */
  silver?: string;
  /** The shared measures it uses, whole, so that it opens without the workspace they are from. */
  measures?: UsedMeasure[];
  layout: Layout;
}

export class ShareError extends Error {}

/** The choices made in a Brief, without the reasons, evidence and impact, which hold numbers from the data. */
export const choicesOf = (brief: Brief): SharedField[] => brief.order.map((id) => {
  const f = brief.fields[id];
  return { id, value: f.value, confirmed: f.status === 'confirmed', by: f.source ?? 'rule' };
});

/** The share of a dashboard. Evidence, reasons, the conversation and scratch notes stay behind. */
export function toShare(packId: string, doc: Doc, columns: SharedColumn[]): SharedDoc {
  return {
    v: 1,
    columns: sharedColumns(columns),
    pack: packId,
    brief: choicesOf(doc.brief),
    ...(doc.brief.groupings?.length ? { groupings: doc.brief.groupings } : {}),
    ...(doc.brief.silver ? { silver: doc.brief.silver } : {}),
    ...(doc.brief.measures?.length ? { measures: doc.brief.measures } : {}),
    layout: { ...doc.layout, tiles: doc.layout.tiles.filter((t) => !isNote(t)) },
  };
}

// ---------- The data ----------
// It travels as CSV: DuckDB's threaded browser build can't load its Parquet extension. CSV alone would lose
// types and mix up empty text with missing values, so types are written down, and only missing is unquoted.

const CSV_TYPE = /^(BOOLEAN|U?(TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT)|FLOAT|DOUBLE|DECIMAL\(\d{1,2},\d{1,2}\)|VARCHAR|UUID|DATE|TIME|TIMESTAMP|TIMESTAMP_(S|MS|NS))$/;

/** The columns as they will be shared. A type CSV can't carry (a list, a struct) becomes text. */
export const sharedColumns = (columns: readonly SharedColumn[]): SharedColumn[] => columns.map(({ name, type }) => ({ name, type: CSV_TYPE.test(type) ? type : 'VARCHAR' }));

export const writeCsvSql = (table: string, columns: readonly SharedColumn[], file: string) =>
  `COPY (SELECT ${sharedColumns(columns).map((c) => `CAST(${quoteIdent(c.name)} AS ${c.type}) AS ${quoteIdent(c.name)}`).join(', ')} FROM ${table}) TO '${file}' (FORMAT csv, HEADER false, FORCE_QUOTE *, DELIMITER ',', QUOTE '"', ESCAPE '"', NULLSTR '\\N')`;

export const readCsvSql = (table: string, columns: readonly SharedColumn[], file: string) =>
  `CREATE OR REPLACE TABLE ${table} AS SELECT * FROM read_csv('${file}', header = false, auto_detect = false, allow_quoted_nulls = false, delim = ',', quote = '"', escape = '"', nullstr = '\\N', columns = {${columns.map((c) => `'${c.name.replaceAll("'", "''")}': '${c.type}'`).join(', ')}})`;

// ---------- Reading one ----------

/** The parts of a stored dashboard's schema. The metadata of a Data Product is made of the same ones (core/metadata.ts). */
export const text = (maxLength = 200) => s.string({ maxLength });

/** Exactly one of these keys names the column, role or measure. */
function oneRef<T>(inner: Schema<unknown>, keys: string[]): Schema<T> {
  return {
    json: inner.json,
    parse: (v, path = '') => {
      const r = inner.parse(v, path);
      if (r.ok && keys.filter((k) => (r.value as Record<string, unknown>)[k] !== undefined).length !== 1) return { ok: false, error: `${path} must name exactly one of ${keys.join(', ')}.` };
      return r as { ok: true; value: T } | { ok: false; error: string };
    },
  };
}

export function either<T>(...of: Schema<unknown>[]): Schema<T> {
  return {
    json: { anyOf: of.map((x) => x.json) },
    parse: (v, path = '') => {
      let error = '';
      for (const x of of) {
        const r = x.parse(v, path);
        if (r.ok) return r as { ok: true; value: T };
        error ||= r.error;
      }
      return { ok: false, error };
    },
  };
}

export const channel = oneRef<Channel>(s.object({
  role: text(), field: text(), measure: text(), aggregate: s.oneOf(AGGREGATES), time: s.oneOf(TIME_UNITS),
  bin: either<true | number>(s.int({ min: 1, max: 1000 }), only(true)),
  sort: s.oneOf(['value', 'label'] as const), top: s.int({ min: 0, max: 10_000 }), label: text(), relative: s.oneOf(['average'] as const), share: only('total'),
}, ['role', 'field', 'measure', 'aggregate', 'time', 'bin', 'sort', 'top', 'label', 'relative', 'share']), ['role', 'field', 'measure']);

export function only<const T extends string | boolean>(value: T): Schema<T> {
  return { json: { const: value }, parse: (v, path = '') => (v === value ? { ok: true, value } : { ok: false, error: `${path} must be ${value}.` }) };
}

const filterValue = either<FilterValue>(s.string({ maxLength: 1000 }), s.number(), s.bool());
export const filter = oneRef<Filter>(s.object({
  role: text(), field: text(), keep: s.array(filterValue, { maxItems: 2000 }), drop: s.array(filterValue, { maxItems: 2000 }),
  min: filterValue, max: filterValue, contains: text(), missing: s.oneOf(['drop', 'only'] as const), label: text(),
}, ['role', 'field', 'keep', 'drop', 'min', 'max', 'contains', 'missing', 'label']), ['role', 'field']);

const note = either<Note>(
  s.object({ kind: only('highlight'), top: s.int({ min: 0, max: 1000 }), bottom: s.int({ min: 0, max: 1000 }), categories: s.array(text(1000), { maxItems: 200 }) }, ['top', 'bottom', 'categories']),
  s.object({ kind: only('callout'), category: text(1000), text: text() }),
  s.object({ kind: only('line'), value: either<number | 'overall'>(s.number(), only('overall')), label: text() }),
  s.object({ kind: only('text'), text: text(), x: s.int({ min: 0, max: 100 }), y: s.int({ min: 0, max: 100 }) }),
);

export const patch = s.object({
  mark: s.oneOf(MARKS), x: s.nullable(channel), y: s.nullable(channel), color: s.nullable(channel), title: s.nullable(text()),
  look: s.object({ scale: s.oneOf(['linear', 'log'] as const), labels: s.oneOf(['auto', 'rotate', 'hide'] as const), hue: s.oneOf(HUE_CHOICES), area: s.bool(), curve: s.oneOf(['straight', 'smooth'] as const), grid: s.bool(), width: s.number(), height: s.number(), at: s.object({ x: s.int({ min: 0, max: 11 }), y: s.int({ min: 0, max: 5000 }), w: s.int({ min: 1, max: 12 }), h: s.int({ min: 0, max: 60 }) }), hidden: s.bool(), as: s.nullable(s.oneOf(['list'] as const)) }, ['scale', 'labels', 'hue', 'area', 'curve', 'grid', 'width', 'height', 'at', 'hidden', 'as']),
  scales: s.object({
    value: s.object({ type: s.oneOf(SCALE_TYPES), min: s.number(), max: s.number(), zero: s.bool() }, ['type', 'min', 'max', 'zero']),
    rows: s.object({ type: s.oneOf(SCALE_TYPES), max: s.number() }, ['type', 'max']),
    color: s.object({ scheme: s.oneOf([...GROUP_SCHEMES, ...RAMP_SCHEMES]) }, ['scheme']),
  }, ['value', 'rows', 'color']),
  notes: s.nullable(s.array(note, { maxItems: 50 })), filter: s.nullable(s.array(filter, { maxItems: 50 })),
  drill: s.nullable(s.array(s.object({ at: s.oneOf(['x', 'y'] as const), channel, min: either<string | number>(text(), s.number()), max: either<string | number>(text(), s.number()) }), { maxItems: 20 })),
}, ['mark', 'x', 'y', 'color', 'title', 'scales', 'look', 'notes', 'filter', 'drill']) as Schema<ChartPatch>;

// SQL is only text here. It runs where every other pinned SQL does: read-only, on the loaded data alone.
const sql = s.string({ maxLength: 20_000 });
/** Where a chart comes from when a spec says all of it. */
export const specSources = [
  s.object({ kind: only('brief'), chartId: text() }),
  s.object({ kind: only('chart'), asked: s.object({ question: text(4000), explanation: text(1000) }) }, ['asked']),
] as const;
const source = either<TileSource>(
  ...specSources,
  s.object({ kind: only('sql'), sql }),
  s.object({ kind: only('answer'), sql, question: text(4000), uses: s.array(text(), { maxItems: 100 }) }),
  s.object({ kind: only('controls'), date: text(1000), segment: text(1000) }, ['date', 'segment']),
  s.object({ kind: only('heading'), text: text() }),
  s.object({ kind: only('text'), text: text(MAX_TEXT), style: s.oneOf(TEXT_STYLES), suggested: only(true) }, ['suggested']),
);
export const takeaway = s.object({ text: text(), suggested: only(true), rows: text(20) }, ['suggested', 'rows']);

const tile = s.object({ id: text(), source, patch, dismissed: s.array(text(), { maxItems: 50 }), takeaway }, ['dismissed', 'takeaway']) as Schema<Tile>;

const presets = s.object({
  kept: s.array(s.object({ name: text(), filters: s.array(s.object({ column: text(1000), keep: s.array(text(1000), { maxItems: 2000 }), min: text(), max: text(), label: text() }, ['keep', 'min', 'max', 'label']), { maxItems: 10 }) }), { maxItems: 50 }),
  removed: s.array(s.object({ id: text(20_000), name: text(1000) }), { maxItems: 500 }),
}) as Schema<SavedPresets>;

export const choices = s.array(s.object({ id: text(), value: s.nullable(text(1000)), confirmed: s.bool(), by: s.oneOf(['user', 'model', 'rule'] as const) }), { maxItems: 200 });
export const groupings = s.array(s.object({ column: text(1000), name: text(), groups: s.array(s.object({ name: text(), values: s.array(text(1000), { maxItems: 2000 }) }), { maxItems: MAX_GROUPS }) }), { maxItems: MAX_GROUPINGS });
export const layoutOf = <T>(one: Schema<T>) => s.object({ tiles: s.array(one, { maxItems: 200 }), filters: s.array(filter, { maxItems: 100 }), header: s.object({ title: text(), takeaway }, ['title', 'takeaway']), rail: s.array(text(1000), { maxItems: MAX_CONTROLS }), controls: s.array(s.object({ column: text(1000), as: s.oneOf(CONTROL_IDS) }), { maxItems: MAX_CONTROLS }), presets, kpis: s.object({ all: s.oneOf(KPI_DETAIL_IDS), each: s.array(s.object({ kpi: text(), as: s.oneOf(KPI_DETAIL_IDS) }), { maxItems: 20 }) }, ['all', 'each']) }, ['filters', 'header', 'rail', 'controls', 'presets', 'kpis']);

export const columnType: Schema<string> = { json: { type: 'string', pattern: CSV_TYPE.source }, parse: (v, path = '') => (typeof v === 'string' && CSV_TYPE.test(v) ? { ok: true, value: v } : { ok: false, error: `${path} isn't a type a link can hold.` }) };

const shared = s.object({
  v: s.int(),
  columns: s.array(s.object({ name: text(1000), type: columnType }), { maxItems: 5000 }),
  pack: text(),
  brief: choices,
  groupings,
  silver: s.string({ minLength: 1, maxLength: 20_000 }),
  measures: usedMeasures,
  layout: layoutOf(tile),
}, ['groupings', 'silver', 'measures']);

export function readShare(json: unknown, packIds: readonly string[]): SharedDoc {
  const v = (json as { v?: unknown } | null)?.v;
  if (typeof v === 'number' && v > 1) throw new ShareError('This link was made with a newer version of DataPier. Reload the page to get it.');
  const r = shared.parse(json);
  if (!r.ok) throw new ShareError(`This link's dashboard can't be read: ${r.error}`);
  if (!packIds.includes(r.value.pack)) throw new ShareError(`This link uses the Domain pack "${r.value.pack}", which this version of DataPier doesn't have.`);
  const ids = r.value.layout.tiles.map((t) => t.id);
  if (new Set(ids).size !== ids.length) throw new ShareError("This link's dashboard can't be read: two charts have the same id.");
  return r.value as SharedDoc;
}

/**
 * The Brief of a share, or of saved metadata, over its data: drafted from that data, then given the choices the
 * share made. A column or option the data doesn't offer is left as drafted.
 */
export function briefFrom(share: Pick<SharedDoc, 'brief' | 'groupings' | 'measures'> & { silver?: string }, pack: DomainPack, profile: DatasetProfile): Brief {
  const columns = new Set(profile.columns.map((c) => c.name));
  const roleIds = new Set(pack.roles.map((r) => r.id));
  // A role's value becomes a column name in SQL, and the Brief takes any: only real columns get past here.
  const chosen = new Map(share.brief.filter((f) => !roleIds.has(f.id) || f.value == null || columns.has(f.value)).map((f) => [f.id, f]));
  const roles = pack.draftFields(profile).filter((f) => roleIds.has(f.id)).map((f): BriefField => {
    const c = chosen.get(f.id);
    if (!c) return f;
    const offered = c.value == null || f.options.some((o) => o.id === c.value);
    return { ...f, value: c.value, options: offered ? f.options : [...f.options, { id: c.value!, label: c.value! }] };
  });
  // Definitions depend on which columns fill the roles, so they are drafted after them.
  const fields = [...roles, ...pack.definitionFields(Object.fromEntries(roles.map((f) => [f.id, f.value])), profile)];
  let brief = reduceBrief(emptyBrief(), { type: 'draft', fields });
  for (const f of fields) {
    const c = chosen.get(f.id);
    if (!c) continue;
    if (c.value !== brief.fields[f.id].value) brief = reduceBrief(brief, { type: 'set', id: f.id, value: c.value, by: c.by === 'user' ? 'rule' : c.by });
    if (c.confirmed && brief.fields[f.id].value === c.value) brief = reduceBrief(brief, { type: 'confirm', id: f.id, by: 'user', fingerprint: profile.fingerprint });
  }
  const groupings = (share.groupings ?? []).filter((g) => columns.has(g.column));
  if (groupings.length) brief = reduceBrief(brief, { type: 'groupings', groupings, by: 'user' });
  const measures = (share.measures ?? []).filter((m) => !measureProblem(m, profile.columns));
  if (measures.length) brief = reduceBrief(brief, { type: 'measures', measures, by: 'user' });
  return share.silver ? reduceBrief(brief, { type: 'silver', sql: share.silver, by: 'user' }) : brief;
}

/** A dashboard shared by 0.2.0 kept its scales in `look`: read them as what they meant on each chart. */
export function withNewScales(layout: Layout, charts: readonly { id: string; spec: ChartSpec }[], brief: Brief, profile: DatasetProfile): Layout {
  return {
    ...layout,
    tiles: layout.tiles.map((t) => ({ ...t, patch: fromOldLook(t.patch, () => {
      const base = t.source.kind === 'brief' ? charts.find((c) => c.id === (t.source as { chartId: string }).chartId)?.spec : undefined;
      const spec = applyPatch(base ?? { mark: 'table' }, t.patch);
      const column = spec.mark === 'histogram' ? profile.columns.find((c) => c.name === columnOf(spec.x, brief)) : undefined;
      return logScales(spec.mark === 'histogram' ? { min: Number(column?.min), max: Number(column?.max) } : undefined);
    }) })),
  };
}

// ---------- The link ----------

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The id lives after the #, which browsers never send to the web host. */
export const shareLink = (appUrl: string, id: string) => `${appUrl}#share=${id}`;

/** Where a Data Product is read. The address opens nothing by itself: who may read it is decided when it is asked for. */
export const productLink = (appUrl: string, id: string) => `${appUrl}#product=${id}`;
/** What an address opens. Filters may follow it, after a & (core/filterLink.ts). */
const opened = (hash: string, key: string) => (hash.startsWith(key) ? hash.slice(key.length).split('&')[0] : null);
export function productIdIn(hash: string): string | null {
  const id = opened(hash, '#product=') ?? '';
  return ID.test(id) ? id.toLowerCase() : null;
}

/** The share a page address asks for: its id, null when it asks for none, or 'bad' when the id is cut short. */
export function shareIdIn(hash: string): string | null {
  const id = opened(hash, '#share=');
  if (id === null) return null;
  return ID.test(id) ? id.toLowerCase() : 'bad';
}
