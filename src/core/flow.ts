// A pipeline as three layers to look through: what was read, each source cleaned, and the one table made of them. Every
// place on it is a table that can be read on its own (core/inspect.ts). Pure.
import { compilePipeline, sourceTable, type OpenSource, type Pipeline, type Stage } from './pipeline';

export interface FlowNode {
  layer: 'raw' | 'silver' | 'gold';
  /** The table its rows are in, after its last step. */
  table: string;
  /** The source it is about; '' for Gold. */
  source: string;
  name: string;
  steps: Stage[];
  /** Gold is made of it. */
  used: boolean;
}
export interface Flow { raw: FlowNode[]; silver: FlowNode[]; gold: FlowNode; stages: Stage[]; lookups: Stage[]; pipeline: Pipeline }

/** The pipeline with every source that is open, so that one nobody uses yet can be looked at too. */
export function withOpen(p: Pipeline, sources: readonly OpenSource[]): Pipeline {
  const more = sources.filter((x) => !p.sources.some((s) => s.id === x.id));
  return !more.length ? p : {
    ...p, sources: [...p.sources, ...more.map(({ id, name, columns, pulled }) => ({ id, name, columns, pulled }))],
    silver: [...p.silver, ...more.filter((x) => x.steps.length).map((x) => ({ id: `silver_${x.id}`, source: x.id, steps: x.steps }))],
  };
}
export function flowOf(p: Pipeline): Flow {
  const { stages, table } = compilePipeline(p), used = new Set([p.gold.from, ...p.gold.steps.flatMap((x) => (x.op === 'union' ? x.with : x.op === 'lookup' ? [x.to] : []))]);
  const own = (id: string) => stages.filter((x) => x.source === id);
  return {
    pipeline: p, stages, lookups: stages.filter((x) => x.lookup),
    raw: p.sources.map((x) => ({ layer: 'raw', table: sourceTable(x.id), source: x.id, name: x.name, steps: [], used: used.has(x.id) })),
    silver: p.sources.map((x) => ({ layer: 'silver', table: own(x.id).at(-1)?.table ?? sourceTable(x.id), source: x.id, name: x.name, steps: own(x.id), used: used.has(x.id) })),
    gold: { layer: 'gold', table, source: '', name: 'One table', steps: own(''), used: true },
  };
}

/** What someone is looking at: a layer of a source, or Gold, after one of its steps, and only the rows a join is worth a look for. */
export interface Spot { layer: FlowNode['layer']; source: string; step?: string; trouble?: { lookup: string; which: 'unmatched' | 'repeated' } }
/** The spot as it is there now: a source that was closed or a step that was taken back leaves the place before it. */
export function settle(flow: Flow, at: Spot | null): Spot & { node: FlowNode; table: string } {
  const node = (at && (at.layer === 'gold' ? flow.gold : flow[at.layer].find((x) => x.source === at.source))) || flow.gold;
  const step = node.steps.find((x) => x.id === at?.step), trouble = at?.trouble && flow.lookups.some((x) => x.id === at.trouble!.lookup) ? at.trouble : undefined;
  return { layer: node.layer, source: node.source, ...(step ? { step: step.id } : {}), ...(trouble ? { trouble } : {}), node, table: step?.table ?? node.table };
}
/** The lookup a spot is about: the one picked, or the one that reads or makes it. Null: all of them. */
export function lookupAt(flow: Flow, at: Pick<Spot, 'layer' | 'source' | 'step' | 'trouble'>): Stage | null {
  if (at.trouble) return flow.lookups.find((x) => x.id === at.trouble!.lookup) ?? null;
  if (at.layer === 'gold') return flow.lookups.find((x) => x.id === at.step) ?? null;
  const table = flow.silver.find((x) => x.source === at.source)?.table;
  return flow.lookups.find((x) => x.lookup!.right === table) ?? null;
}
