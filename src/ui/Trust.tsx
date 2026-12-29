// How far to trust what is on screen, in one line, with what it rests on a click away. One of three things
// (core/trust.ts), and never more than was checked.
import { useState } from 'react';
import { assumedWords, isAssumed } from '../core/brief';
import { trustNow, trustOf } from '../app/products';
import { useApp, type Answer } from '../app/store';
import { trustWords, type Trust } from '../core/trust';
import { OutOfDate } from './Expiry';
import { Avatar } from './People';
import { cx, useDismiss } from './primitives';

/** @guide products 60 How far to trust it
 * Under the dashboard and under every answer is one of three lines. Click it for what is behind it.
 *
 * | It says | It means |
 * | --- | --- |
 * | ✓ Verified by a name | That person checked it: for a question, the question, its SQL and its result |
 * | Verified data, this answer was not reviewed | A model worked out what to ask. The data and definitions are the published ones, but nobody checked this answer |
 * | Draft — not verified | Anything else, such as your own data, or a version you changed on your screen |
 *
 * When its day has passed, [Out of date](products#when-it-goes-out-of-date) stands before the line, whichever it is.
 *
 * If an Owner let a version be published with a known error, the line under its title says so, and the details have their name and their reason.
 */

export const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

export const useTrust = () => useApp(trustNow);
export const useAnswerTrust = (a: Answer) => { const product = useApp((s) => s.product); return trustOf(a, { product }); };

/** The line itself. Nothing to open for a draft: what it rests on stands beside it. */
export function TrustLine({ trust, through, up = false }: { trust: Trust; through: string | null; /** It stands at the foot of the page: its details open over it. */ up?: boolean }) {
  const [open, setOpen] = useState(false);
  const box = useDismiss<HTMLSpanElement>(open, () => setOpen(false));
  const words = trustWords(trust, trust.kind === 'verified' ? through : null);
  if (trust.kind === 'draft') return <><OutOfDate /><span data-trust="draft" className="font-medium text-warn">{words}</span></>;
  return (
    <><OutOfDate /><span ref={box} className="relative">
      <button data-trust={trust.kind} aria-expanded={open} className={cx('cursor-pointer text-left font-medium underline decoration-edge underline-offset-2 hover:decoration-ink', trust.kind === 'verified' ? 'text-good' : 'text-ink-2')} onClick={() => setOpen(!open)}>{words}</button>
      {open && <span role="dialog" aria-label="What this rests on" className={cx('menu absolute block left-0 z-40 w-80 max-w-[calc(100vw-48px)] space-y-2 p-3 text-[12px] leading-[1.55] text-ink-2', up ? 'bottom-7' : 'top-6')}><Behind trust={trust} /></span>}
    </span></>
  );
}

function Behind({ trust }: { trust: Exclude<Trust, { kind: 'draft' }> }) {
  const { at } = trust, check = trust.kind === 'verified' ? trust.check : undefined;
  const person = check?.by ?? at.publishedBy;
  const all = at.metadata.brief.filter((f) => f.value !== null).length, assumed = at.metadata.brief.filter((f) => isAssumed(f, at.reviews.some((r) => r.kind === 'definition' && r.item === f.id))).length;
  return (
    <>
      {trust.kind === 'verified' ? (
        <span className="flex items-start gap-2 text-ink"><Avatar person={{ id: person.userId, name: person.name }} size={24} /><span>{check ? `${person.name} checked this question, the SQL made from it and its result on ${day(check.at)}. No model was used.` : `${person.name} verified this dashboard and published it as version ${at.version} on ${day(at.publishedAt)}.`}</span></span>
      ) : <span className="block text-ink">A model worked out what to ask, and DataPier wrote the SQL. Nobody has checked this answer.</span>}
      <span className="block">{all - assumed} of {all} definitions were checked{assumed ? `: ${assumedWords(assumed)}` : ''}.</span>
      {at.ownWork && <span className="block text-warn">{at.publishedBy.name} also wrote part of this version.</span>}
      {at.overrides?.map((o) => <span key={o.title} data-override className="block border-l-2 border-warn pl-2"><span className="block text-warn">Published with a known error: {o.title}</span><span className="block whitespace-pre-wrap break-words text-ink">{o.by.name}: {o.note}</span></span>)}
      <span className="block">The data is the file that was published, checked by its fingerprint: <span className="break-all font-mono text-[11px]">{at.snapshots[0].sha256.slice(0, 16)}…</span></span>
    </>
  );
}

/** Under a published dashboard's title: who stands behind it. */
export function VerifiedBy({ trust }: { trust: Trust }) {
  if (trust.kind !== 'verified') return null;
  const { publishedBy: by, version, publishedAt, overrides } = trust.at;
  return <p data-verified-by className="mt-3 flex items-center gap-2 text-[13px] text-ink-2"><Avatar person={{ id: by.userId, name: by.name }} size={24} />Verified by {by.name}<span className="text-muted">· Version {version} · {day(publishedAt)}</span>{!!overrides?.length && <span data-known-errors className="text-warn">· Published with {overrides.length === 1 ? 'a known error' : `${overrides.length} known errors`}</span>}</p>;
}
