// A chart card, drawn: its settings and filters worked out again on its own version's data, loaded beside whatever is
// open, with the reader's own access. Nothing it works out is kept or sent anywhere.
import type { CardContent } from '../core/discussion';
import { drillWhere } from '../core/drill';
import { andWhere, checkFilter, filterSays, filterWhere, type Filter } from '../core/filter';
import { layoutOfMetadata, type ProductMetadata } from '../core/metadata';
import { RAW_TABLE, SILVER_VIEW } from '../core/pack';
import { semanticTypes } from '../core/semantic';
import { briefFrom } from '../core/share';
import { applyView, exec, guardedQuery, loadShared, profile, query, type Row } from '../engine/duckdb';
import { PACKS } from '../domain';
import { specOf } from '../spec/buildSpec';
import { compileQuery } from '../spec/compile';
import { madeBy } from '../spec/versions';
import { useWorkspace } from './person';
import { stores } from './workspace';

export interface DrawnCard {
  rows: Row[];
  columns: string[];
  kind: 'line' | 'bar' | 'number' | 'table';
  /** The filters on it, in words. */
  says: string[];
  /** It shows the chart as the published version has it, with that version's filters. */
  asPublished: boolean;
}

interface Version { metadata: ProductMetadata; workspaceId: string; sha256: string; published: boolean; revision: number }

/** The version as this person may read it now: the store refuses when they may not. */
async function versionOf(productId: string, version: number, draft: boolean): Promise<Version> {
  const { metadata } = stores();
  if (draft) {
    const d = await metadata.getDraft(productId);
    if (d.version !== version) throw new Error("That draft isn't there any more.");
    return { metadata: d.metadata, workspaceId: useWorkspace.getState().current!.id, sha256: d.snapshots[0].sha256, published: false, revision: d.revision };
  }
  const p = await metadata.getPublished(productId, version);
  return { metadata: p.metadata, workspaceId: p.workspaceId, sha256: p.snapshots[0].sha256, published: true, revision: 0 };
}

/** Snapshots loaded for cards, newest last. */
const loaded = new Map<string, Promise<string>>();
const KEPT = 3;
function tableFor(v: Version): Promise<string> {
  const table = `card_${v.sha256.slice(0, 16)}`;
  let ready = loaded.get(table);
  if (!ready) {
    ready = stores().snapshots.open(v.workspaceId, v.sha256).then(async (data) => {
      await loadShared(new Blob([data as Uint8Array<ArrayBuffer>]), v.metadata.datasets[0].columns, table);
      return table;
    });
    loaded.set(table, ready);
    ready.catch(() => loaded.delete(table));
    for (const old of [...loaded.keys()].slice(0, -KEPT)) { loaded.delete(old); void exec(`DROP TABLE IF EXISTS ${old} CASCADE`, 'Close a chart card').catch(() => {}); }
  }
  return ready;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a, sorted) === JSON.stringify(b, sorted);
const sorted = (_: string, v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v);

/** One at a time: two cards of a version would load it and name its view at once. */
let turn: Promise<unknown> = Promise.resolve();
export const drawCard = (productId: string, version: number, draft: boolean, card: CardContent, chart: string | null): Promise<DrawnCard> => {
  const next = turn.then(() => draw(productId, version, draft, card, chart));
  turn = next.catch(() => {});
  return next;
};

async function draw(productId: string, version: number, draft: boolean, card: CardContent, chart: string | null): Promise<DrawnCard> {
  const v = await versionOf(productId, version, draft), m = v.metadata;
  madeBy(m.made, PACKS); // Never another pack or compiler: other SQL could give other numbers.
  const pack = PACKS.find((p) => p.id === m.made.pack.id)!;
  const table = await tableFor(v), prof = await profile(m.datasets[0].name, [], table);
  const brief = briefFrom(m, pack, prof), fields = semanticTypes(prof, pack.derivedColumns, brief);
  const over = `WITH ${RAW_TABLE} AS (SELECT * FROM main.${table})`;
  // The cleaning query is someone's SQL: it passes the guard here too, and reads only this version's rows.
  let cleaned = '';
  if (brief.silver) {
    const checked = await guardedQuery(brief.silver, [RAW_TABLE], 'Cleaning query of a chart card', 1, (body) => `${over}\nSELECT * FROM (\n${body}\n) AS q`);
    if (!checked.ok) throw new Error(checked.reason);
    cleaned = `, ${SILVER_VIEW} AS (\n${brief.silver.trim().replace(/;\s*$/, '')}\n)`;
  }
  const view = `${table}_v${version}_${v.revision}`;
  await applyView(view, `${over}${cleaned}\nSELECT * FROM (\n${pack.compileSelect(brief)}\n) AS q`);

  const ctx = { brief, measures: pack.measures(brief), fields, view };
  const fits = (list: readonly Filter[]) => list.filter((f) => { try { checkFilter(f, ctx); return true; } catch { return false; } });
  const filters = fits([...card.filters, ...(card.spec.filter ?? [])]);
  const spec = specOf({ id: 'card', source: { kind: 'chart' }, patch: card.spec });
  const where = andWhere(filterWhere(filters, ctx), drillWhere(spec, ctx));
  const from = where ? `${view}_f` : view;
  if (where) await exec(`CREATE OR REPLACE VIEW ${from} AS SELECT * FROM ${view} ${where}`, 'Filters of a chart card');
  const q = compileQuery({ ...spec, mark: spec.mark === 'number' ? 'number' : 'table' }, { ...ctx, view: from }, from);
  if (!q.ok) throw new Error(q.error);
  const rows = await query(q.sql, `Chart card: ${card.title}`);
  const columns = rows.length ? Object.keys(rows[0]) : [];
  // A histogram reads along its axis, not largest first.
  if (spec.mark === 'histogram') rows.sort((a, b) => Number(a[columns[0]]) - Number(b[columns[0]]));

  let asPublished = false;
  if (v.published && !draft) {
    const tile = layoutOfMetadata(m).tiles.find((t) => t.id === chart);
    if (tile) {
      const own = specOf(tile, tile.source.kind === 'brief' ? pack.charts(brief).find((c) => c.id === (tile.source as { chartId: string }).chartId) : undefined);
      asPublished = same(clean(own), clean({ ...card.spec, title: own.title })) && same(card.filters, m.layout.filters ?? []);
    }
  }
  const kind = spec.mark === 'number' ? 'number' : spec.color || spec.mark === 'table' ? 'table' : spec.mark === 'line' ? 'line' : 'bar';
  return { rows, columns, kind, says: filters.map((f) => filterSays(f, brief, fields)), asPublished };
}

/** As it is stored: a field left undefined is not a field. */
const clean = (x: unknown) => JSON.parse(JSON.stringify(x)) as unknown;
