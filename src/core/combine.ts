// How a person says what to do with several sources: which one the rest is added to, and for each other one, its rows or
// its columns. It becomes a pipeline (core/pipeline.ts), whose steps are the same whoever asked for them. Pure.
import { s, type Schema } from './schema';
import { either, only } from './share';
import { CARDINALITIES, commonType, PipelineError, pipelineOf, type CleanStep, type GoldColumn, type OpenSource, type Pipeline, type PostJoinStep } from './pipeline';

/** What to do with one source, besides the first. */
export type Use = { source: string } & (
  | { how: 'rows' }
  /** `both`: what becomes of its columns whose names are taken. */
  | { how: 'columns'; on: { left: string; right: string }[]; expect: (typeof CARDINALITIES)[number]; both?: 'leaveOut' | 'rename' }
  | { how: 'leave' });
/** `tag`: a column that says which source each row is from, when rows are added. */
export interface Recipe { from: string; uses: Use[]; tag?: string; grain: string[] }

const id = s.string({ minLength: 1, maxLength: 40 }), column = s.string({ minLength: 1, maxLength: 1000 });
export const recipe = s.object({
  from: id, tag: column, grain: s.array(column, { maxItems: 20 }),
  uses: s.array(either<Use>(
    s.object({ source: id, how: s.oneOf(['rows', 'leave']) }),
    s.object({ source: id, how: only('columns'), on: s.array(s.object({ left: column, right: column }), { maxItems: 5 }), expect: s.oneOf(CARDINALITIES), both: s.oneOf(['leaveOut', 'rename']) }, ['both']),
  ), { maxItems: 11 }),
}, ['tag']) as unknown as Schema<Recipe>;

/** Rows first and then columns, so that what is looked up is found for every row. */
const goldSteps = ({ uses, tag }: Recipe): Pipeline['gold']['steps'] => {
  const rows = uses.filter((u) => u.how === 'rows').map((u) => u.source), by = { by: 'user' as const, reason: '' };
  return [
    ...(rows.length ? [{ ...by, id: 'rows', op: 'union' as const, with: rows, ...(tag ? { tag } : {}) }] : []),
    ...uses.flatMap((u) => (u.how === 'columns' ? [{ ...by, id: `look_${u.source}`, op: 'lookup' as const, to: u.source, on: u.on, expect: u.expect }] : [])),
  ];
};
/** A source's columns after its own steps. */
export const silverColumns = (source: OpenSource): GoldColumn[] => pipelineOf([source], { from: source.id, steps: [], grain: [] }).gold.columns;

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** The columns of `use` whose names are taken by then, by the first source, the rows added to it, or a source looked up before. */
export function taken(sources: readonly OpenSource[], recipe: Recipe, use: Use): string[] {
  const at = recipe.uses.indexOf(use), other = sources.find((x) => x.id === use.source);
  if (use.how !== 'columns' || !other) return [];
  const names = [...(recipe.tag ? [recipe.tag] : []), ...sources.filter((x) => x.id === recipe.from || recipe.uses.some((u, i) => u.source === x.id && (u.how === 'rows' || (u.how === 'columns' && i < at)))).flatMap((x) => silverColumns(x).map((c) => c.name))];
  return silverColumns(other).map((c) => c.name).filter((n) => !use.on.some((o) => o.right === n) && names.some((x) => same(x, n)));
}

/** The pipeline, and the sources with the steps that keep two columns from having one name. `post`: steps to keep after the join. */
export function follow(sources: readonly OpenSource[], recipe: Recipe, post: readonly PostJoinStep[] = []): { sources: OpenSource[]; pipeline: Pipeline } {
  // One source alone can still be made of its cleaned rows.
  if (!recipe.uses.some((u) => u.how !== 'leave') && !sources.find((x) => x.id === recipe.from)?.steps.length) throw new PipelineError('Say what to do with another source: add its rows, or look up its columns.');
  const next = sources.map((x) => {
    const use = recipe.uses.find((u) => u.source === x.id);
    if (use?.how !== 'columns' || !use.both) return x;
    const held = silverColumns(x).map((c) => c.name), first = sources.find((s) => s.id === recipe.from), used = new Set([...held, ...(first ? silverColumns(first).map((c) => c.name) : [])].map((n) => n.toLowerCase()));
    const steps = taken(sources, recipe, use).map((column): CleanStep => {
      const by = { id: `both_${x.id}_${column}`.slice(0, 100), by: 'user' as const, reason: 'Another source has a column with this name' };
      if (use.both === 'leaveOut') return { ...by, op: 'dropColumn', column };
      let to = `${column}_${x.id}`;
      for (let n = 2; used.has(to.toLowerCase()); n++) to = `${column}_${x.id}_${n}`;
      used.add(to.toLowerCase());
      return { ...by, op: 'rename', column, to };
    });
    // The same column can clash again after it was brought back, and a step's id is its own.
    return steps.length ? { ...x, steps: [...x.steps, ...steps.map((s) => ({ ...s, id: x.steps.some((o) => o.id === s.id) ? `${s.id.slice(0, 90)}_${x.steps.length}` : s.id }))] } : x;
  });
  return { sources: next, pipeline: pipelineOf(next, { from: recipe.from, steps: [...goldSteps(recipe), ...post], grain: recipe.grain }) };
}

/** What to start the choice with: how it is combined now, or else rows where the columns are the same ones, and a column both have to look the rest up by. */
export function startWith(sources: readonly OpenSource[], now?: Pipeline): Recipe {
  const from = now?.gold.from ?? sources[0].id, main = silverColumns(sources.find((x) => x.id === from)!), steps = now?.gold.steps ?? [];
  const union = steps.find((x) => x.op === 'union');
  return {
    from, grain: now?.gold.grain ?? [], ...(union?.op === 'union' && union.tag ? { tag: union.tag } : {}),
    uses: sources.filter((x) => x.id !== from).map((x): Use => {
      for (const step of steps) {
        if (step.op === 'union' && step.with.includes(x.id)) return { source: x.id, how: 'rows' };
        if (step.op === 'lookup' && step.to === x.id) return { source: x.id, how: 'columns', on: step.on, expect: step.expect };
      }
      const own = silverColumns(x), alike = (a: readonly GoldColumn[], b: readonly GoldColumn[]) => a.every((c) => b.some((o) => o.name === c.name));
      if (alike(own, main) || alike(main, own)) return { source: x.id, how: 'rows' };
      const both = main.flatMap((l) => { const r = own.find((c) => same(c.name, l.name)); return r && commonType(l.type, r.type) ? [{ left: l.name, right: r.name }] : []; });
      return { source: x.id, how: 'columns', on: [both[0] ?? { left: '', right: '' }], expect: 'many-to-one', both: 'leaveOut' };
    }),
  };
}
