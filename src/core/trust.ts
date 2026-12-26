// How far to trust a number on screen. There are three things it can say, and the last is what it says when in doubt.
import type { PublishedVersion, Review } from './stores';

export type Trust =
  /** Someone checked exactly this. `check` is set for a question, which has a check of its own. */
  | { kind: 'verified'; at: PublishedVersion; check?: Review }
  /** Worked out now from a published version, as it was published. Nobody checked this answer. */
  | { kind: 'unreviewed'; at: PublishedVersion }
  | { kind: 'draft' };

const DRAFT: Trust = { kind: 'draft' };

/** The dashboard: verified while its charts, words and definitions are the ones that were published. */
export const dashboardTrust = (at: PublishedVersion | null, asPublished: boolean): Trust => (at && asPublished ? { kind: 'verified', at } : DRAFT);

/**
 * An answer. `keptAs`: the question of the version it answers. `spec`: whether it was asked as a spec, so that DataPier
 * wrote its SQL. `definitions`: whether it was worked out with the ones that were published.
 */
export function answerTrust(at: PublishedVersion | null, { keptAs, spec, definitions }: { keptAs?: string; spec: boolean; definitions: boolean }): Trust {
  if (!at || !spec || !definitions) return DRAFT;
  const check = keptAs === undefined ? undefined : at.reviews.find((r) => r.kind === 'question' && r.item === keptAs);
  return check ? { kind: 'verified', at, check } : { kind: 'unreviewed', at };
}

/** The line under it, as it is always written. */
export function trustWords(t: Trust, through: string | null): string {
  if (t.kind === 'draft') return 'Draft — not verified';
  if (t.kind === 'unreviewed') return `Verified data v${t.at.version} · this answer was not reviewed`;
  return [`✓ Verified by ${(t.check?.by ?? t.at.publishedBy).name}`, ...(through ? [`Data through ${through}`] : []), `v${t.at.version}`].join(' · ');
}
