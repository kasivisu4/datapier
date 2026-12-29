// The day a published Data Product goes out of date: how it is marked for readers, and setting it in Build.
import { useEffect, useState } from 'react';
import { suggestedExpiry, useExpiry } from '../app/expiry';
import { useContract } from '../app/contracts';
import { iMay, roleIn, seesBuild, useWorkspace } from '../app/person';
import { useProducts } from '../app/products';
import { useApp } from '../app/store';
import { isExpired, today } from '../core/expiry';
import { run } from '../tools';
import { Fold } from './Fold';
import { Button, cx } from './primitives';
import { field } from './startStyle';
import { Problem, useAct } from './Welcome';

/** @guide products 61 When it goes out of date
 * An Engineer can say until when a Data Product is current: in the last dialog before it is published, or later in [[Build]] under **Expiry date**. When the [data contract](products#the-data-contract) says how many days the data stays current, DataPier suggests the day.
 *
 * From the day after, readers see **Out of date** in the list, at the top of the dashboard and beside every answer, with the day it expired. They can still read it.
 *
 * To make it current, refresh its data and publish the next version, which gets a date of its own. Or move the date, if the numbers still hold.
 */

/** A day as people write it. It is the same day everywhere, whatever the reader's clock is. */
export const dayWords = (on: string) => new Date(`${on}T00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
export const expiredWords = (on: string) => `Out of date: it expired on ${dayWords(on)}`;

/** In the line under the dashboard and every answer. */
export function OutOfDate() {
  const { on, past } = useExpiry();
  return past ? <><span data-out-of-date className="font-medium text-bad">{expiredWords(on!)}</span> · </> : null;
}

/** Over a published dashboard that is past its day. */
export function ExpiredNotice() {
  const { on, past } = useExpiry(), build = useWorkspace((s) => seesBuild(roleIn(s)));
  if (!past) return null;
  return <p role="note" data-expired className="mt-4 rounded-lg border border-bad/30 bg-bad-soft px-3.5 py-2.5 text-[13px] text-ink"><b className="font-medium text-bad">{expiredWords(on!)}.</b> The numbers may no longer hold.{build ? ' Refresh its data and publish the next version.' : ' Ask the person who published it for a newer version.'}</p>;
}

/** The day, to write or to take from the contract. */
export function ExpiryField({ value, onChange }: { value: string; onChange: (on: string) => void }) {
  const [suggested, setSuggested] = useState<string | null>(null), held = useContract((s) => s.held);
  useEffect(() => { let alive = true; void suggestedExpiry().then((on) => { if (alive) setSuggested(on); }); return () => { alive = false; }; }, [held]);
  return (
    <span className="flex flex-wrap items-center gap-2">
      <input type="date" aria-label="Expiry date" min={today()} value={value} onChange={(e) => onChange(e.target.value)} className={cx(field, 'w-40!')} />
      {suggested && suggested !== value && <Button size="sm" type="button" variant="ghost" title="How many days the data contract says the data stays current" onClick={() => onChange(suggested)}>Use {dayWords(suggested)}, from the contract</Button>}
    </span>
  );
}

/** In Build: until when the version readers have is current. */
export function ExpiryCard() {
  const product = useApp((s) => s.product), line = useProducts((s) => s.lines.find((l) => l.id === product?.at.productId)), live = line?.versions.find((v) => v.state === 'published');
  const [value, setValue] = useState<string | null>(null), { busy, error, act } = useAct(), on = line?.expiresOn;
  if (!product || !live) return null;
  const may = iMay('product.expiry'), past = isExpired(on), save = (to?: string) => act(() => run('product.expiry', { product: product.at.productId, ...(to ? { on: to } : {}) })).then((ok) => { if (ok) setValue(null); });
  return (
    <Fold label="Expiry date" tone={past ? 'bad' : undefined} says={!on ? 'None set' : past ? `Out of date since ${dayWords(on)}` : dayWords(on)} at={past}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p data-expiry={on ?? 'none'} className={cx('min-w-0 text-[13px]', past ? 'text-bad' : 'text-ink-2')}>{!on ? `Version ${live.version} doesn't expire.` : past ? `Version ${live.version} is out of date for readers: it expired on ${dayWords(on)}.` : `Version ${live.version} is current until ${dayWords(on)}. After that, readers see that it is out of date.`}</p>
        {may && value === null && <span className="flex gap-1.5"><Button size="sm" onClick={() => setValue(on ?? '')}>{on ? 'Change the date' : 'Set a date'}</Button>{on && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void save()}>Take it off</Button>}</span>}
      </div>
      {value !== null && <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); void save(value); }}><ExpiryField value={value} onChange={setValue} /><Button size="sm" type="submit" variant="primary" disabled={busy || !value || value === on}>Save the date</Button><Button size="sm" type="button" variant="ghost" disabled={busy} onClick={() => setValue(null)}>Cancel</Button></form>}
      {error && <Problem>{error}</Problem>}
    </Fold>
  );
}
