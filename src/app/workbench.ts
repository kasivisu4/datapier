// Build's Pipeline & Sources: the data as it is made, one place at a time. What is looked at is shared by every part of
// the page, so picking a source or a step anywhere turns all of them to it. Only reads.
import { useMemo } from 'react';
import { create } from 'zustand';
import { follow } from '../core/combine';
import { flowOf, settle, withOpen, type Flow, type Spot } from '../core/flow';
import { barsSql, BINS, columnsAt, countsSql, PREVIEW_ROWS, statsSql, stepSql, troubleSql, type Alias } from '../core/inspect';
import { quoteIdent, RAW_TABLE } from '../core/pack';
import { isPostJoin, pipelineOf, type GoldColumn, type OpenSource, type Pipeline } from '../core/pipeline';
import { query } from '../engine/duckdb';
import { aliasNow, lookOver, useLook, type Look } from './preflight';
import { isBehind, sourcesNow, useSources } from './sources';
import { useApp, type State } from './store';

export const useSpot = create<{ spot: Spot | null }>(() => ({ spot: null }));
export const look = (spot: Spot) => useSpot.setState({ spot });

/** `made`: this is what the dashboard reads. `runs`: its sources are open here, so every place of it can be read; else only the result can. */
export interface Bench { flow: Flow; made: boolean; runs: boolean; alias: Alias; sources: OpenSource[]; /** Why the choice so far makes no table yet. */ problem?: string }
/** The pipeline on the bench: the one the dashboard was made with, or, once something was changed, what combining would make. `gold`: how the registry says an open Data Product's data was made. */
export function benchOf(s: State, recipe = useSources.getState().recipe, gold?: Pipeline): Bench | null {
  const sources = sourcesNow(s), alias = aliasNow(s), of = (pipeline: Pipeline, more: Omit<Bench, 'flow' | 'sources' | 'alias'>): Bench => ({ flow: flowOf(more.runs ? withOpen(pipeline, sources) : pipeline), sources, alias, ...more });
  // The files it was made of are gone, or belong to who made it: only how, and the result.
  if (s.combined && !s.sources.length) return of(s.combined.pipeline, { made: true, runs: false });
  if (!s.sources.length && s.product && gold) return of(gold, { made: true, runs: false });
  if (!sources.length) return null;
  if (s.combined && !recipe && !isBehind(s)) return of(s.combined.pipeline, { made: true, runs: true });
  const base = recipe?.from ?? s.combined?.pipeline.gold.from ?? sources[0].id, from = sources.find((x) => x.id === base) ?? sources[0], alone = pipelineOf([from], { from: from.id, steps: [], grain: [] });
  if (!recipe) {
    if (!s.combined) return of(alone, { made: !from.steps.length, runs: true });
    // Cleaned another way since: the same joins over the new rows.
    try { return of(pipelineOf(sources, s.combined.pipeline.gold), { made: false, runs: true }); } catch (e) { return of(alone, { made: false, runs: true, problem: (e as Error).message }); }
  }
  try { return of(follow(sources, recipe, s.combined?.pipeline.gold.steps.filter(isPostJoin)).pipeline, { made: false, runs: true }); } catch (e) { return of(alone, { made: false, runs: true, problem: (e as Error).message }); }
}
/** How the open Data Product's data was made, as the registry tells who may know. */
export const useGold = () => { const product = useApp((s) => s.product), list = useSources((s) => s.list); return product ? list.find((d) => d.snapshot?.productId === product.at.productId && d.snapshot.sha256 === product.at.snapshots[0].sha256) : undefined; };
export function useBench(): Bench | null {
  const s = useApp(), recipe = useSources((x) => x.recipe), gold = useGold()?.pipeline;
  return useMemo(() => benchOf(s, recipe, gold), [s.sources, s.combined, s.profile, s.product, s.fileName, s.pulled, recipe, gold]);
}

const shape = (b: Bench) => JSON.stringify([b.flow.pipeline, b.sources.map((x) => [x.id, x.rows, x.pulled.at]), b.made, b.runs, b.alias]);
const NONE: Record<string, number> = {};
/** How many rows each place has. Only the result, when its sources aren't open. */
export function useCounts(b: Bench): Record<string, number> {
  const rows = useApp((s) => s.profile?.rows ?? 0), { stages, raw } = b.flow, tables = b.runs ? [...raw.map((x) => x.table), ...stages.map((x) => x.table)] : [];
  const { got } = useLook(b.runs ? `counts ${shape(b)}` : '', async () => { const [r] = await query(countsSql(stages, tables, b.alias), 'Rows at each step'); return Object.fromEntries(tables.map((t, i) => [t, Number(r[`t${i}`])])); }, NONE);
  return b.runs ? got : { [b.flow.gold.table]: rows };
}
const NO_MATCHES: Record<string, Look> = {};
/** Every lookup, counted on all its rows. */
export function useJoins(b: Bench) {
  const { stages, lookups, pipeline } = b.flow, on = b.runs && lookups.length > 0;
  return useLook(on ? `joins ${shape(b)}` : '', async () => {
    const out: Record<string, Look> = {};
    for (const x of lookups) { const l = x.lookup!; out[x.id] = await lookOver({ stages, lookup: l, types: { left: columnsAt(pipeline, stages, l.left), right: columnsAt(pipeline, stages, l.right) } }, { sample: 5_000_000, alias: b.alias }, 'Match of a lookup'); }
    return out;
  }, NO_MATCHES);
}

export interface ColumnLook { name: string; type: string; personal: boolean; missing: number; distinct: number; bars: { n: number; label?: string }[] }
export interface Preview { sql: string; rows: Record<string, unknown>[]; total: number; columns: ColumnLook[]; exact: boolean; problem?: string }
/** What the picked place reads: its statement and columns. Null when its rows aren't open here. */
export function selectAt(b: Bench, spot: Spot | null): { sql: string; columns: GoldColumn[]; reads: string } | null {
  const at = settle(b.flow, spot), { stages, pipeline } = b.flow, lookup = at.trouble && stages.find((x) => x.id === at.trouble!.lookup)?.lookup;
  if (!b.runs) return at.layer === 'gold' && !at.step ? { sql: `SELECT *\nFROM ${quoteIdent(RAW_TABLE)}`, columns: columnsAt(pipeline, stages, at.table), reads: `SELECT * FROM ${quoteIdent(RAW_TABLE)}` } : null;
  if (lookup) { const sql = troubleSql(stages, lookup, at.trouble!.which, b.alias); return { sql, columns: columnsAt(pipeline, stages, at.trouble!.which === 'unmatched' ? lookup.left : lookup.right), reads: sql }; }
  const sql = stepSql(stages, at.table, b.alias);
  // The dashboard has these rows already, so they needn't be worked out again.
  return { sql, columns: columnsAt(pipeline, stages, at.table), reads: b.made && at.table === b.flow.gold.table ? `SELECT * FROM ${quoteIdent(RAW_TABLE)}` : sql };
}
/** Counting different values takes an estimate past this many rows. */
const EXACT = 200_000;
export async function previewOf(b: Bench, spot: Spot | null): Promise<Preview | null> {
  const at = selectAt(b, spot);
  if (!at) return null;
  // As they are kept once made: the result may have other types than the steps say, such as a name for a list.
  const rows = await query(`SELECT * FROM (\n${at.reads}\n) LIMIT ${PREVIEW_ROWS}`, 'Rows of a step'), [{ n }] = await query(`SELECT count(*) AS n FROM (\n${at.reads}\n)`, 'Rows of a step'), exact = Number(n) <= EXACT;
  if (!Number(n)) return { sql: at.sql, rows, total: 0, exact, columns: at.columns.map((c) => ({ name: c.name, type: c.type, personal: !!c.personal, missing: 0, distinct: 0, bars: [] })) };
  const [stats] = await query(statsSql(at.reads, at.columns, exact), 'Columns of a step');
  const drawn = at.columns.map((c, i) => ({ ...c, lo: Number(stats[`lo${i}`] ?? 0), hi: Number(stats[`hi${i}`] ?? 0) })), bars = await query(barsSql(at.reads, drawn), 'Columns of a step').catch(() => []);
  return {
    sql: at.sql, rows, total: Number(n), exact,
    columns: at.columns.map((c, i) => {
      const own = bars.filter((r) => Number(r.c) === i), words = own.some((r) => r.v !== null);
      return { name: c.name, type: c.type, personal: !!c.personal, missing: (100 * Number(stats[`a${i}`])) / Number(n), distinct: Number(stats[`d${i}`]), bars: words ? own.sort((x, y) => Number(x.b) - Number(y.b)).map((r) => ({ n: Number(r.n), label: String(r.v) })) : own.length ? Array.from({ length: BINS }, (_, at) => ({ n: Number(own.find((r) => Number(r.b) === at)?.n ?? 0) })) : [] };
    }),
  };
}
export function usePreview(b: Bench, spot: Spot | null) {
  const at = settle(b.flow, spot);
  return useLook<Preview | null>(`preview ${JSON.stringify([at.layer, at.source, at.table, at.trouble])} ${shape(b)}`, () => previewOf(b, spot).catch((e: Error) => ({ sql: '', rows: [], total: 0, columns: [], exact: true, problem: e.message })), null);
}
