// Looking before combining: how two sources would match and what their keys look like, while someone is still choosing.
// Everything here only reads. A look that was overtaken by another choice is thrown away.
import { useEffect, useState } from 'react';
import { silverColumns, type Recipe, type Use } from '../core/combine';
import { lookupStage, matchSql, readMatch, repeatedKeysSql, samplesSql, troubleSql, verdictOf, type Alias, type Match } from '../core/inspect';
import { RAW_TABLE } from '../core/pack';
import { compilePipeline, pipelineOf, sourceId, sourceTable, type OpenSource } from '../core/pipeline';
import { query } from '../engine/duckdb';
import { useSources } from './sources';
import { useApp } from './store';

const said = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** Data that is open alone has no table of its own yet: its rows are the ones the dashboard reads. */
export const aliasNow = ({ sources, profile, fileName } = useApp.getState()): Alias => (sources.length || !profile ? {} : { [sourceTable(sourceId(fileName, []))]: RAW_TABLE });

/** What is known of one lookup so far. `repeated`: a few of the keys that are there more than once. `problem`: why the two can't be matched. */
export interface Look { match?: Match; repeated?: string[]; problem?: string }
/** How two tables match, with some of the keys that would count a row twice. */
export async function lookOver(at: NonNullable<ReturnType<typeof lookupStage>>, of: { alias: Alias; sample?: number }, purpose: string): Promise<Look> {
  const match = readMatch((await query(matchSql(at.stages, at.lookup, at.types, of), purpose))[0]);
  return { match, ...(verdictOf(match).repeated ? { repeated: (await query(repeatedKeysSql(at.stages, at.lookup, of.alias), 'Repeated keys')).map((r) => String(r.v)) } : {}) };
}

/** Tries every lookup of a recipe on a sample of the rows, against every row that is looked up. One that has no key yet is left out. */
export async function tryMatches(sources: readonly OpenSource[], recipe: Recipe, alias: Alias = aliasNow()): Promise<Record<string, Look>> {
  const out: Record<string, Look> = {};
  for (const use of recipe.uses) {
    try {
      const at = lookupStage(sources, recipe, use);
      if (at) out[use.source] = await lookOver(at, { alias }, 'Match before combining');
    } catch (e) { out[use.source] = { problem: said(e) }; }
  }
  return out;
}
/** The most rows the drawer lists. Build has the rest, with every column. */
export const LISTED = 50;
/** The rows a lookup is worth a look for, with the columns they are matched on first. */
export async function troubleRows(sources: readonly OpenSource[], recipe: Recipe, use: Use, which: 'unmatched' | 'repeated', alias: Alias = aliasNow()): Promise<{ columns: string[]; rows: Record<string, unknown>[] }> {
  const at = lookupStage(sources, recipe, use);
  if (!at) return { columns: [], rows: [] };
  const keys = at.lookup.on.map((o) => (which === 'unmatched' ? o.left : o.right)), all = (which === 'unmatched' ? at.types.left : at.types.right).map((c) => c.name);
  return { columns: [...new Set([...keys, ...all])], rows: await query(`SELECT * FROM (\n${troubleSql(at.stages, at.lookup, which, alias)}\n) LIMIT ${LISTED}`, which === 'unmatched' ? 'Rows without a match' : 'Rows with a repeated key') };
}
/** A few values of one column, after the source's own steps. */
export async function sampleKeys(source: OpenSource, column: string, alias: Alias = aliasNow()): Promise<string[]> {
  const own = compilePipeline(pipelineOf([source], { from: source.id, steps: [], grain: [] })).stages.filter((x) => x.source === source.id);
  return (await query(samplesSql(own, own.at(-1)?.table ?? sourceTable(source.id), column, alias), 'Sample key values')).map((r) => String(r.v));
}

/** What the rows of these sources depend on. */
const rowsKey = (sources: readonly OpenSource[]) => sources.map((x) => [x.id, x.rows, x.pulled.at, x.steps.map((s) => s.id)]);
/** Asked again a moment after `key` changes, and never while the tables are being changed. `was` stays on screen until the next answer. */
export function useLook<T>(key: string, look: () => Promise<T>, none: T): { got: T; looking: boolean } {
  const [at, setAt] = useState<{ key: string; got: T }>({ key: '', got: none }), busy = useSources((s) => !!s.busy), loading = useApp((s) => s.phase === 'loading');
  useEffect(() => {
    if (!key || busy || loading || at.key === key) return;
    let current = true;
    const timer = setTimeout(() => void look().catch(() => none).then((got) => { if (current) setAt({ key, got }); }), 200);
    return () => { current = false; clearTimeout(timer); };
  }, [key, busy, loading, at.key]);
  return { got: key ? at.got : none, looking: !!key && at.key !== key };
}
const NO_LOOKS: Record<string, Look> = {}, NO_KEYS: string[] = [];
export function useMatches(sources: readonly OpenSource[], recipe: Recipe) {
  const ready = recipe.uses.some((u) => u.how === 'columns' && u.on.every((o) => o.left && o.right));
  return useLook(ready ? JSON.stringify([rowsKey(sources), recipe.from, recipe.tag, recipe.uses]) : '', () => tryMatches(sources, recipe), NO_LOOKS);
}
const NO_ROWS: { columns: string[]; rows: Record<string, unknown>[] } = { columns: [], rows: [] };
export const useTroubleRows = (sources: readonly OpenSource[], recipe: Recipe, use: Use, which: 'unmatched' | 'repeated') => useLook(`${which} ${JSON.stringify([rowsKey(sources), recipe.from, recipe.tag, recipe.uses, use.source])}`, () => troubleRows(sources, recipe, use, which), NO_ROWS);
export const useSampleKeys = (source: OpenSource | undefined, column: string): string[] => {
  const there = !!source && !!column && silverColumns(source).some((c) => c.name === column);
  return useLook(there ? JSON.stringify([rowsKey([source]), column]) : '', () => sampleKeys(source!, column), NO_KEYS).got;
};
