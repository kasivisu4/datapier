// The suggested filters for the data that is open: made when it loads, and again only when the data, the spec or the recent
// questions change (core/presetCache.ts). The spec's are there first; a connected model's proposals, checked and counted,
// come before them when they are there. What someone settled in the review comes before both.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp, usePack } from '../app/store';
import { quantileContSql, textSql } from '../core/dialect';
import { checkProposals, groupingsIn, MOST_COUNTED, offeredPresets, pickPresets, presetCandidates, presetColumns, presetCondition, presetId, presetOf, presetOn, VALUES_SEEN, withActive, type Facts, type FilterPreset, type SavedPresets, type ScoredPreset } from '../core/filterPresets';
import type { Filter } from '../core/filter';
import { checkGroupings, type GroupingFound } from '../core/groupings';
import { quoteIdent } from '../core/pack';
import { presetKey, proposalKey, remembers } from '../core/presetCache';
import type { SuggestionContext } from '../core/suggestedFilters';
import type { SavedGrouping } from '../core/types';
import { query } from '../engine/duckdb';
import { proposePresets, type PresetProposals } from '../llm/skills';

const NOTHING_SAVED: SavedPresets = { kept: [], removed: [] };
export const useSavedPresets = () => useApp((s) => s.history.present.layout.presets) ?? NOTHING_SAVED;

/** Rows of each preset, kept while the data stays the same: one that comes back isn't counted again. */
const counted = { data: '', rows: 0, by: new Map<string, number>() };
export const rowsOf = (id: string) => counted.by.get(id);

async function countRows(data: string, list: readonly FilterPreset[], ctx: SuggestionContext, view: string) {
  if (counted.data !== data) Object.assign(counted, { data, rows: 0, by: new Map() });
  const ask = list.filter((p) => !counted.by.has(p.id)).flatMap((p) => { try { return [{ id: p.id, sql: presetCondition(p, ctx) }]; } catch { return []; } });
  if (!ask.length) return;
  const [r] = await query(`SELECT count(*) AS total, ${ask.map((a, i) => `sum(CASE WHEN ${a.sql} THEN 1 ELSE 0 END) AS n${i}`).join(', ')} FROM "${view}"`, 'Suggested filters: rows');
  if (counted.data !== data) return;
  counted.rows = Number(r.total);
  ask.forEach((a, i) => counted.by.set(a.id, Number(r[`n${i}`] ?? 0)));
}

/** What the values of the columns say. */
async function readFacts(ctx: SuggestionContext, view: string): Promise<Facts> {
  const { listed, numbers } = presetColumns(ctx);
  const names = listed.map((c, i) => { const q = quoteIdent(c); return `SELECT * FROM (SELECT ${textSql(c)} AS c, CAST(${q} AS VARCHAR) AS v, count(*) AS n FROM "${view}" WHERE ${q} IS NOT NULL GROUP BY 2 ORDER BY 3 DESC, 2 LIMIT ${VALUES_SEEN}) AS t${i}`; });
  const ends = numbers.flatMap((c, i) => { const q = quoteIdent(c); return [`min(${q}) AS a${i}`, `max(${q}) AS b${i}`, `${quantileContSql(q, 0.25)} AS lo${i}`, `${quantileContSql(q, 0.75)} AS hi${i}`]; });
  const [values, spread] = await Promise.all([
    names.length ? query(names.join(' UNION ALL '), 'Suggested filters: values') : [],
    ends.length ? query(`SELECT ${ends.join(', ')} FROM "${view}"`, 'Suggested filters: numbers') : [],
  ]);
  const by = new Map<string, { v: string; n: number }[]>();
  for (const r of values) by.set(String(r.c), [...(by.get(String(r.c)) ?? []), { v: String(r.v), n: Number(r.n) }]);
  // One branch of a UNION can come before another: the most common first, whatever the order.
  const out: Facts = Object.fromEntries([...by].map(([c, list]) => [c, { values: list.sort((a, b) => b.n - a.n || (a.v < b.v ? -1 : 1)) }]));
  const s = spread[0], number = (v: unknown) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? undefined : Number(v));
  if (s) numbers.forEach((c, i) => { out[c] = { min: number(s[`a${i}`]), max: number(s[`b${i}`]), low: number(s[`lo${i}`]), high: number(s[`hi${i}`]) }; });
  return out;
}

interface Generated { facts: Facts; all: ScoredPreset[]; proposed: ScoredPreset[]; /** A model's groupings that nobody has saved. */ groupings: SavedGrouping[]; by: ReadonlyMap<string, number>; rows: number }
const factsFor = remembers<Facts>(2), rulesFor = remembers<Generated>(), modelFor = remembers<PresetProposals>();

export interface Presets {
  /** What is offered to click. */
  shown: FilterPreset[];
  /** Everything a click may have to take off, or that can be found to be on. */
  all: FilterPreset[];
  /** The generated ones that wait for a decision. */
  waiting: FilterPreset[];
  facts: Facts;
  /** The groupings in force, and the ones a model proposes. */
  groupings: GroupingFound[];
}

/** Null while the data is read for the first time. `held`: someone is using the list, so newly made ones wait. */
export function usePresets({ context, held }: { context: SuggestionContext; held: boolean }, filters: readonly Filter[]): Presets | null {
  const pack = usePack(), saved = useSavedPresets();
  const profile = useApp((s) => s.profile), version = useApp((s) => s.viewVersion);
  const llm = useApp((s) => s.llm), online = useApp((s) => s.llmStatus === 'ok');
  // One model does one thing at a time: the person's question goes first.
  const busy = useApp((s) => s.chat.some((c) => c.kind === 'run' && c.status === 'running') || Object.values(s.answers).some((a) => a.status === 'thinking'));
  const print = profile?.fingerprint ?? '';
  // The view follows the Brief a moment later, so its version is part of what the rows say, but no reason to ask a model again.
  const data = `${print} ${version}`, key = presetKey({ data, pack, brief: context.brief, asked: context.asked });
  const modelKey = proposalKey(llm, { data: print, pack, brief: context.brief, asked: context.asked });
  const [rules, setRules] = useState<{ key: string; of: Generated } | null>(null);
  const [proposals, setProposals] = useState<{ key: string; of: Generated } | null>(null);

  // The charts count as they are when the presets are made: changing one is no reason to make them again.
  const now = useRef(context);
  now.current = context;
  useEffect(() => {
    if (!profile || !version) return;
    let alive = true;
    const ctx = now.current;
    rulesFor(key, async () => {
      const facts = await factsFor(data, () => readFacts(ctx, pack.viewName));
      const all = presetCandidates(ctx, facts);
      await countRows(data, all.slice(0, MOST_COUNTED), ctx, pack.viewName);
      return { facts, all, proposed: [], groupings: [], by: counted.by, rows: counted.rows };
    }).then((of) => { if (alive) setRules({ key, of }); }, () => { if (alive) setRules({ key, of: { facts: {}, all: [], proposed: [], groupings: [], by: new Map(), rows: 0 } }); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const made = rules?.key === key ? rules.of : null;
  useEffect(() => {
    if (!made || !Object.keys(made.facts).length || !online || busy || !profile) return;
    let alive = true;
    const asked = now.current;
    void (async () => {
      try {
        const raw = await modelFor(modelKey, () => proposePresets(llm, pack, asked.brief, profile, asked, made.facts));
        const groupings = checkGroupings(raw.groupings, asked, made.facts, VALUES_SEEN), ctx = { ...asked, proposed: groupings };
        const proposed = checkProposals(raw.presets, ctx, made.facts), all = groupings.length ? presetCandidates(ctx, made.facts) : made.all;
        await countRows(data, [...proposed, ...all.slice(0, MOST_COUNTED)], ctx, pack.viewName);
        if (alive) setProposals({ key, of: { ...made, all, proposed, groupings, by: counted.by, rows: counted.rows } });
      } catch { /* The spec's stay. */ }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [made, modelKey, online, busy]);

  const latest = proposals?.key === key ? proposals.of : made;
  const last = useRef<{ print: string; of: Generated } | null>(null);
  // The last ones stay while new ones are made, and while someone is using the list.
  if (latest && (!held || last.current?.print !== print)) last.current = { print, of: latest };
  const base = last.current?.print === print ? last.current.of : null;
  const { brief, fields, definitions, columns, rows, groupings } = context;
  return useMemo(() => {
    if (!base) return null;
    const ctx = { brief, fields, definitions, columns };
    const generated = pickPresets(base.all, base.by, base.rows, base.proposed, saved.removed);
    const offered = offeredPresets(saved, generated, ctx), kept = saved.kept.map((p) => presetOf(p, ctx));
    const on = (p: FilterPreset) => presetOn(p, filters, brief);
    return {
      shown: saved.kept.length ? offered : withActive(generated, [...base.proposed, ...base.all], on),
      all: [...kept, ...base.proposed, ...base.all],
      waiting: generated.filter((p) => !saved.kept.some((k) => presetId(k.filters) === p.id)),
      facts: base.facts,
      groupings: groupingsIn({ ...ctx, rows, groupings, proposed: base.groupings }, base.facts),
    };
  }, [base, saved, filters, brief, fields, definitions, columns, rows, groupings]);
}
