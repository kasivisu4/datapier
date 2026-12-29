// What Build's first page says of each draft: how it compares with the version readers have. Read once for each time a
// draft is saved, and only names and fingerprints: no rows are opened.
import { useEffect, useState } from 'react';
import { changesSince, type Since } from '../core/reviewArtifact';
import type { ProductLine } from '../core/stores';
import { stores } from './workspace';

export interface DraftFacts { sha256: string; /** Null: nothing was published before it. */ since: Since | null }
const known = new Map<string, DraftFacts>();
const keyOf = (l: ProductLine) => `${l.id} ${l.draft!.version} ${l.draft!.revision}`;

export async function factsOf(l: ProductLine): Promise<DraftFacts> {
  const { metadata } = stores(), live = l.versions.find((v) => v.state === 'published');
  const [draft, last] = await Promise.all([metadata.getDraft(l.id), live ? metadata.getPublished(l.id, live.version).catch(() => null) : null]), sha256 = draft.snapshots[0].sha256;
  const labels = new Map([...(last?.metadata.brief ?? []), ...draft.metadata.brief].map((f) => [f.id, f.id.replace(/[_:]+/g, ' ')]));
  return { sha256, since: last ? changesSince({ version: last.version, metadata: last.metadata, sha256: last.snapshots[0].sha256 }, { metadata: draft.metadata, sha256, titleOf: (t) => t.patch.title ?? 'A chart', labelOf: (id) => labels.get(id) ?? id }) : null };
}
/** By product. One that can't be read just isn't there: its row still opens it. */
export function useDraftFacts(lines: ProductLine[]): Record<string, DraftFacts | undefined> {
  const keys = lines.map(keyOf).join('\n'), [, seen] = useState(0);
  useEffect(() => {
    let alive = true;
    for (const l of lines) if (!known.has(keyOf(l))) void factsOf(l).then((f) => { known.set(keyOf(l), f); if (alive) seen((n) => n + 1); }, () => {});
    return () => { alive = false; };
    // The lines are made again on every look; what names them is what counts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys]);
  return Object.fromEntries(lines.map((l) => [l.id, known.get(keyOf(l))]));
}
