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
/** How the columns of a source whose rows are stacked compare with the table they are added to. Names match as they are written. */
export interface UnionDiff { matched: string[]; onlyBase: string[]; onlyExtra: string[]; clean: boolean }
export function unionDiff(base: readonly { name: string }[], extra: readonly { name: string }[]): UnionDiff {
  const extraNames = extra.map((c) => c.name), baseNames = base.map((c) => c.name), extraSet = new Set(extraNames), baseSet = new Set(baseNames);
  const matched = baseNames.filter((n) => extraSet.has(n)), onlyBase = baseNames.filter((n) => !extraSet.has(n)), onlyExtra = extraNames.filter((n) => !baseSet.has(n));
  return { matched, onlyBase, onlyExtra, clean: !onlyBase.length && !onlyExtra.length };
}
/** What stacking these rows would leave empty, in words. */
export function unionDiffWords(diff: UnionDiff, extra: string, base: string): string {
  const list = (names: readonly string[]) => names.slice(0, 5).join(', ') + (names.length > 5 ? ` and ${names.length - 5} more` : '');
  return [
    `${diff.matched.length} ${diff.matched.length === 1 ? 'column matches' : 'columns match'}`,
    diff.onlyBase.length ? `${list(diff.onlyBase)} ${diff.onlyBase.length === 1 ? 'is' : 'are'} only in ${base}, and will be NULL for rows from ${extra}` : '',
    diff.onlyExtra.length ? `${list(diff.onlyExtra)} ${diff.onlyExtra.length === 1 ? 'is' : 'are'} only in ${extra}, and will be NULL for rows from ${base}` : '',
  ].filter(Boolean).join('. ') + '.';
}
/** The columns of `use` whose names are taken by then, and by what: the first source, one whose rows are added to it, one looked up before, or the column that says which source a row is from (`''`). */
export function takenBy(sources: readonly OpenSource[], recipe: Recipe, use: Use): { column: string; by: string }[] {
  const at = recipe.uses.indexOf(use), other = sources.find((x) => x.id === use.source);
  if (use.how !== 'columns' || !other) return [];
  const before = [recipe.from, ...recipe.uses.flatMap((u, i) => (u.how === 'rows' || (u.how === 'columns' && i < at) ? [u.source] : []))].flatMap((id) => sources.filter((x) => x.id === id));
  const held = [...before.map((x) => ({ by: x.id, names: silverColumns(x).map((c) => c.name) })), ...(recipe.tag ? [{ by: '', names: [recipe.tag] }] : [])];
  return silverColumns(other).flatMap(({ name }) => { const who = use.on.some((o) => o.right === name) ? undefined : held.find((x) => x.names.some((n) => same(n, name))); return who ? [{ column: name, by: who.by }] : []; });
}
export const taken = (sources: readonly OpenSource[], recipe: Recipe, use: Use): string[] => takenBy(sources, recipe, use).map((x) => x.column);
/** Which tables have those columns, in words. "Both" is said of the table the dashboard starts with and the one looked up, and only when each of them has the column. */
export function takenWords(sources: readonly Pick<OpenSource, 'id' | 'name'>[], from: string, clashes: readonly { column: string; by: string }[]): string[] {
  return [...new Set(clashes.map((x) => x.by))].map((by) => {
    const of = clashes.filter((x) => x.by === by).map((x) => x.column), list = of.slice(0, 3).join(', ') + (of.length > 3 ? ` and ${of.length - 3} more` : '');
    return by === from ? `Both have ${list}` : `${list} ${of.length === 1 ? 'is' : 'are'} there already, ${by ? `from ${sources.find((x) => x.id === by)?.name ?? by}` : 'as the column that says which source a row is from'}`;
  });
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

/** The one with the most rows: what is looked up is found for each of them, so it is the one the dashboard is about. The first one, when none has more. */
export const largest = (sources: readonly OpenSource[]): OpenSource => sources.reduce((a, b) => (b.rows > a.rows ? b : a));
/** What to start the choice with: how it is combined now, or else rows where the columns are the same ones, and a column both have to look the rest up by. One that was left out stays out. */
export function startWith(sources: readonly OpenSource[], now?: Pipeline, first = now?.gold.from ?? largest(sources).id): Recipe {
  const from = sources.some((x) => x.id === first) ? first : largest(sources).id, main = silverColumns(sources.find((x) => x.id === from)!), steps = now?.gold.steps ?? [];
  const union = steps.find((x) => x.op === 'union');
  return {
    from, grain: now?.gold.grain ?? [], ...(union?.op === 'union' && union.tag ? { tag: union.tag } : {}),
    uses: sources.filter((x) => x.id !== from).map((x): Use => {
      for (const step of steps) {
        if (step.op === 'union' && step.with.includes(x.id)) return { source: x.id, how: 'rows' };
        if (step.op === 'lookup' && step.to === x.id) return { source: x.id, how: 'columns', on: step.on, expect: step.expect };
      }
      if (x.leftOut) return { source: x.id, how: 'leave' };
      const own = silverColumns(x), alike = (a: readonly GoldColumn[], b: readonly GoldColumn[]) => a.every((c) => b.some((o) => o.name === c.name));
      if (alike(own, main) || alike(main, own)) return { source: x.id, how: 'rows' };
      const both = main.flatMap((l) => { const r = own.find((c) => same(c.name, l.name)); return r && commonType(l.type, r.type) ? [{ left: l.name, right: r.name }] : []; });
      return { source: x.id, how: 'columns', on: [both[0] ?? { left: '', right: '' }], expect: 'many-to-one', both: 'leaveOut' };
    }),
  };
}

/** The choice again with another source first. The others are matched to that one afresh, and what someone left out stays out. */
export function startFrom(sources: readonly OpenSource[], recipe: Recipe, first: string): Recipe {
  const out = new Set(recipe.uses.filter((u) => u.how === 'leave').map((u) => u.source));
  // The choice on screen counts, and not what was left out the last time they were combined.
  const next = startWith(sources.map(({ leftOut: _, ...x }) => x), undefined, first);
  return { ...next, uses: next.uses.map((u): Use => (out.has(u.source) ? { source: u.source, how: 'leave' } : u)) };
}

/** A choice someone made, over the sources as they are now: one that was closed is gone, a new one is added with a start of its own, and a column that is gone has to be picked again. */
export function keepUp(recipe: Recipe | null, sources: readonly OpenSource[], now?: Pipeline): Recipe {
  if (!recipe || !sources.some((x) => x.id === recipe.from)) return startWith(sources, now);
  const start = startWith(sources, undefined, recipe.from), has = (id: string, c: string) => silverColumns(sources.find((x) => x.id === id)!).some((o) => o.name === c);
  return {
    ...recipe, grain: recipe.grain.filter((g) => has(recipe.from, g)),
    uses: start.uses.map((fresh) => {
      const use = recipe.uses.find((u) => u.source === fresh.source);
      return use?.how !== 'columns' ? use ?? fresh : { ...use, on: use.on.map((o) => ({ left: has(recipe.from, o.left) ? o.left : '', right: has(use.source, o.right) ? o.right : '' })) };
    }),
  };
}
