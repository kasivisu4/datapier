// The installed Domain packs. Add a pack here to make it available.
import type { DomainPack } from '../core/pack';
import type { DatasetProfile } from '../core/types';
import { genericPack } from './generic';
import { lendingPack } from './lending';

export const PACKS: DomainPack[] = [lendingPack, genericPack];

export const packById = (id: string): DomainPack => PACKS.find((p) => p.id === id) ?? genericPack;

/** The pack that fits the data best. A pack needs at least half its roles matched. */
export function pickPack(profile: DatasetProfile): DomainPack {
  const scored = PACKS.map((p) => ({ p, fit: p.fit(profile) })).sort((a, b) => b.fit - a.fit);
  const best = scored[0];
  return best.p !== genericPack && best.fit < 0.5 ? genericPack : best.p;
}
