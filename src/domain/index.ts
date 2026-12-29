// The installed Domain packs. Add a pack here to make it available.
import type { DomainPack } from '../core/pack';
import { withShared } from '../core/sharedMeasures';
import type { DatasetProfile } from '../core/types';
import { genericPack } from './generic';
import { lendingPack } from './lending';

export const PACKS: DomainPack[] = [lendingPack, genericPack].map(withShared);
const general = PACKS[1];

export const packById = (id: string): DomainPack => PACKS.find((p) => p.id === id) ?? general;

/** @guide data 30 What happens when it opens
 * DataPier looks at the column names and types and picks a **data pack**: ready-made definitions, charts and checks for one field. There is one for lending; any other table gets the general one. Change it next to [[Data pack]], in [[Settings]] under [[Data]].
 */

/** The pack that fits the data best. A pack needs at least half its roles matched. */
export function pickPack(profile: DatasetProfile): DomainPack {
  const scored = PACKS.map((p) => ({ p, fit: p.fit(profile) })).sort((a, b) => b.fit - a.fit);
  const best = scored[0];
  return best.p !== general && best.fit < 0.5 ? general : best.p;
}
