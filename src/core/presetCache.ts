// When presets are made again: only when the data, the spec (the Domain pack and the Brief) or the recent questions change.
// A click on a filter, a selection or a changed chart isn't in the key, so none of them costs a query or a model call.
// Pure: no DOM, no I/O.
import { plain, RECENT } from './suggestedFilters';
import type { DomainPack } from './pack';
import type { Brief } from './types';

/** What the Brief says, without its evidence: impact numbers and reasons come and go and change no preset. */
const briefKey = (brief: Brief) => [brief.order.map((id) => { const f = brief.fields[id]; return [id, f.kind, f.label, f.value, f.status]; }), brief.groupings ?? []];
type SpecPart = Pick<DomainPack, 'id' | 'groupings'>;
/** What the Domain pack says about groups, as it is written there. */
const packKey = (pack: SpecPart) => [pack.id, pack.groupings ?? []];

export interface PresetInputs { /** The data's fingerprint. */ data: string; pack: SpecPart; brief: Brief; asked?: readonly { text: string }[] }

/** What the presets are made from, as one text. */
export const presetKey = ({ data, pack, brief, asked = [] }: PresetInputs) => JSON.stringify([data, packKey(pack), briefKey(brief), asked.slice(0, RECENT).map((q) => plain(q.text))]);

/** What a model's proposals are kept under: the same, and which model it is and what it may see. */
export const proposalKey = (llm: { baseUrl: string; model: string; shareValues: boolean }, inputs: PresetInputs) => `${llm.baseUrl} ${llm.model} ${llm.shareValues} ${presetKey(inputs)}`;

/** Remembers what was made for the last few keys. One in the making is shared; one that failed is forgotten, so it can be tried again. */
export function remembers<T>(most = 12) {
  const kept = new Map<string, Promise<T>>();
  return (key: string, make: () => Promise<T>): Promise<T> => {
    const had = kept.get(key);
    const now = had ?? make();
    kept.delete(key);
    kept.set(key, now);
    if (!had) now.catch(() => { if (kept.get(key) === now) kept.delete(key); });
    if (kept.size > most) kept.delete(kept.keys().next().value!);
    return now;
  };
}
