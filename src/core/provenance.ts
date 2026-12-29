// Where a draft comes from, in a few pills: how it was put together, and how it compares with what is verified. Pure.
import type { Dataset } from './registry';
import { nothingNew, type Since } from './reviewArtifact';

export interface Pill { words: string; tone: 'same' | 'differs' | 'plain'; /** The names behind it. */ why?: string }
const some = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** Put together from several sources by the person who made it, and checked by nobody yet; or one table, promoted as it was. */
export const isTopDown = (gold: Pick<Dataset, 'lineage'> | undefined): boolean => (gold?.lineage.sources.length ?? 0) > 1;

/** What it changes from the version readers have. */
export function sincePills(since: Since | null): Pill[] {
  if (!since) return [{ words: 'First version', tone: 'plain' }];
  const { version: v, columns: c } = since, parts = (what: string, x: { added: string[]; removed: string[]; changed?: string[] }): Pill[] => { const all = [...x.added, ...x.removed, ...(x.changed ?? [])]; return all.length ? [{ words: `${some(all.length, what)} changed`, tone: 'differs', why: all.join(', ') }] : []; };
  if (nothingNew(since)) return [{ words: `Same as v${v}`, tone: 'same' }];
  return [
    since.newData ? { words: `New data since v${v}`, tone: 'differs' } : { words: `Same data as v${v}`, tone: 'same' },
    ...(c.added.length ? [{ words: `${some(c.added.length, 'column')} added`, tone: 'differs' as const, why: c.added.join(', ') }] : []),
    ...(c.removed.length ? [{ words: `${some(c.removed.length, 'column')} removed`, tone: 'differs' as const, why: c.removed.join(', ') }] : []),
    ...(since.definitions.length ? [{ words: `${some(since.definitions.length, 'definition')} changed`, tone: 'differs' as const, why: since.definitions.join(', ') }] : []),
    ...parts('chart', since.charts), ...parts('question', since.questions),
  ];
}

/** The verified table made of the same sources, or of the most of them. A source is the same one by its id in the registry, or by its name. */
export function verifiedPill(gold: Dataset | undefined, list: readonly Dataset[]): Pill | null {
  if (!gold?.lineage.sources.length) return null;
  const same = (a: Dataset['lineage']['sources'][number], b: Dataset['lineage']['sources'][number]) => (a.dataset && b.dataset ? a.dataset === b.dataset : a.name === b.name);
  const others = list.filter((d) => d.layer === 'gold' && d.verified && d.id !== gold.id && d.snapshot?.productId !== gold.snapshot?.productId).map((d) => ({ d, shared: gold.lineage.sources.filter((x) => d.lineage.sources.some((o) => same(x, o))) })).filter((x) => x.shared.length).sort((a, b) => b.shared.length - a.shared.length);
  const [best] = others;
  if (!best) return null;
  const all = best.shared.length === gold.lineage.sources.length && best.d.lineage.sources.length === best.shared.length, why = best.shared.map((x) => x.name).join(', ');
  return all ? { words: `Same sources as verified ${best.d.name}`, tone: 'same', why } : { words: `${best.shared.length} of ${gold.lineage.sources.length} sources in verified ${best.d.name}`, tone: 'plain', why };
}
