// From Explore to a draft: choose what goes in, see exactly what leaves this browser and who can read it, then upload.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { madeFromThis, prepare, offerNow, useProducts, type Prepared } from '../app/products';
import { useWorkspace } from '../app/person';
import { DEMO } from '../app/demo';
import { LOCAL } from '../app/workspace';
import { tiles, useApp } from '../app/store';
import { firstChoice, missingFor, type Chosen, type Offer, type OfferedColumn, type OfferedPart } from '../spec/promote';
import { run } from '../tools';
import { bytes, int } from './format';
import { Problem, useAct } from './Welcome';
import { Button, cx } from './primitives';
import { field, linkMuted } from './startStyle';

/** @guide products 0 From a dashboard to a draft
 * A **Data Product** is a dashboard your workspace can rely on: checked by an Engineer, published with a version number, and read by everyone in the workspace. It starts as a draft you make from your own dashboard.
 *
 * 1. In [[Explore]], click [[Promote]].
 * 2. Name it, and tick the columns, charts, text and questions that go in. Everything else stays in your browser.
 * 3. Read what is uploaded and who can open it, then click [[Upload and make the draft]]. In a copy of DataPier that isn't connected to Supabase, nothing is uploaded: the button says [[Make the draft]], and the draft is gone when you reload.
 *
 * The columns you leave out stay in your browser. Their names are kept with the draft, for the Engineers who check it.
 *
 * Columns that may say who someone is, such as an email address, start unticked. Including one asks you to confirm it, and the workspace's log records how many you included. These are guesses from names and values, so look through the others too.
 *
 * Notes only for you start unticked too. Tick one to send it to the Engineers with the draft: it never shows on the dashboard.
 *
 * A chart or question that needs a column you leave out is left out as well, and says which column. A column the definitions or the dashboard's filters are worked out from can't be left out.
 */

/** @guide products 40 The next version
 * A published version never changes. To correct or refresh it, make the next one, and publish that when it has been checked. Readers see no change until then.
 *
 * - **Other charts, words or definitions:** open the published version and click [[Edit in a new version]]. It has the same data.
 * - **New data:** open the new file or query in [[Explore]] and click [[Promote]]. Choose the next version of your Data Product, then [[Only the data]]. The new data needs the same columns.
 */

/** @guide products 5 What is kept with it
 * The draft keeps where its data came from and when it was read. The address and the query are for you and the Engineers: readers never see them. DataPier reads them again only when an Engineer [refreshes the data](products#refresh), after showing them what it will read.
 *
 * Rows from a live ClickHouse connection are copied, so the draft keeps the same numbers whatever happens on the server.
 */

const KINDS: { kind: OfferedPart['kind']; label: string }[] = [{ kind: 'chart', label: 'Charts' }, { kind: 'words', label: 'Headings and text' }, { kind: 'question', label: 'Questions' }, { kind: 'note', label: 'Your notes, for the Engineer only' }];
const list = (names: string[]) => names.map((n) => `“${n}”`).join(', ');

export function PromoteDialog() {
  const open = useApp((s) => s.promoteOpen && s.built && s.phase === 'ready');
  return open ? <Promote onClose={() => useApp.setState({ promoteOpen: false, promoteTo: null })} /> : null;
}

function Promote({ onClose }: { onClose: () => void }) {
  const [offer] = useState(offerNow);
  const sentBack = useProducts((s) => s.sentBack);
  // Something of yours that was sent back, made from this data, is what is being fixed, unless you say otherwise.
  const [first] = useState(() => { const { promoteTo } = useApp.getState(), of = promoteTo ? sentBack.filter((d) => d.productId === promoteTo) : sentBack.filter((d) => madeFromThis(d)); return of.length === 1 ? of[0] : undefined; });
  const [chosen, setChosen] = useState<Chosen>(() => {
    const s = useApp.getState(), start = firstChoice(offer), left = new Set(first?.origin?.leftOut?.map((c) => c.name));
    // What was left out of the draft stays out until it is ticked: a column, or a chart DataPier made. One of your own that isn't in it may be the fix.
    const had = new Set(first?.metadata.layout.tiles.map((t) => t.id)), out = new Set(first ? tiles().filter((t) => t.source.kind === 'brief' && !had.has(t.id)).map((t) => t.id) : []);
    return { title: first?.metadata.layout.header?.title || s.history.present.layout.header?.title || s.fileName.replace(/\.[^.]+$/, ''), columns: start.columns.filter((c) => !left.has(c)), parts: start.parts.filter((id) => !out.has(id)) };
  });
  const [next, setNextId] = useState(first?.productId ?? ''), [same, setSame] = useState(!first);
  const again = sentBack.some((d) => d.productId === next);
  // Fixing a draft usually changes the dashboard; the next version of what is published is usually new data.
  const setNext = (id: string) => { setNextId(id); setSame(!sentBack.some((d) => d.productId === id)); };
  /** Only the data is new: the charts and definitions stay the last version's. */
  const keeps = !!next && same;
  const [ready, setReady] = useState<Prepared | null>(null), [made, setMade] = useState<{ id: string; version: number } | null>(null), [progress, setProgress] = useState('');
  const { busy, error, act } = useAct();
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => { box.current?.showModal(); }, []);
  // Each step starts at its top, and is said to someone who can't see it.
  const heading = useRef<HTMLHeadingElement>(null);
  const step = made ? 'done' : ready ? 'check' : 'choose';
  useEffect(() => { heading.current?.focus(); }, [step]);

  const parts = chosen.parts.filter((id) => { const p = offer.parts.find((x) => x.id === id)!; return !missingFor(p, chosen.columns).length; });
  const undecided = keeps ? [] : offer.columns.filter((c) => c.locked && !chosen.columns.includes(c.name));
  const now: Chosen = { ...chosen, parts };
  const look = () => act(async () => { try { setReady(await prepare(keeps ? { sameAs: next } : now, setProgress, next || undefined)); return { ok: true }; } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; } finally { setProgress(''); } });
  const upload = () => act(async () => {
    const r = keeps ? await run('product.newData', { product: next }) : await run('product.promote', { title: now.title.trim(), columns: [...now.columns], parts: [...now.parts], ...(next ? { product: next } : {}) });
    if (r.ok) { const { productId, version } = r.result as { productId: string; version: number }; setMade({ id: productId, version }); }
    return r;
  });
  const called = keeps ? ready?.metadata.layout.header?.title ?? '' : now.title.trim();
  const title = made ? `“${called}” is a draft` : ready ? (LOCAL ? 'Check what goes in the draft' : 'Check what leaves this browser') : 'Promote to a Data Product';
  return (
    <dialog ref={box} aria-label={title} onCancel={(e) => { e.preventDefault(); if (!busy) onClose(); }} onClick={(e) => { if (e.target === box.current && step === 'done') onClose(); }}
      className="m-auto flex max-h-[min(860px,calc(100dvh-32px))] w-[calc(100vw-32px)] max-w-[880px] flex-col rounded-xl border border-line bg-panel p-0 text-ink shadow-xl backdrop:bg-black/30">
      <header className="flex shrink-0 items-baseline gap-3 border-b border-line px-6 py-4 max-sm:px-4">
        <h2 ref={heading} tabIndex={-1} className="min-w-0 flex-1 text-[16px] font-semibold outline-none">{title}</h2>
        {step !== 'done' && <span className="shrink-0 text-[12px] text-muted">Step {ready ? 2 : 1} of 2</span>}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5 max-sm:px-4">
        {made ? <Made version={made.version} again={again} /> : ready ? <Check ready={ready} offer={offer} chosen={keeps ? { title: called, columns: ready.metadata.datasets[0].columns.map((c) => c.name), parts: offer.parts.map((p) => p.id) } : now} /> : <Choose offer={offer} chosen={chosen} onChange={setChosen} next={next} onNext={setNext} same={same} onSame={setSame} />}
      </div>
      <footer className="shrink-0 border-t border-line px-6 py-3 max-sm:px-4">
        {error && <Problem>{error}</Problem>}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {step === 'choose' && <>
            <p className="mr-auto text-[12px] text-muted" role="status">{busy ? progress || 'Copying the columns in this browser…' : undecided.length ? `Decide about ${list(undecided.map((c) => c.name))} first` : LOCAL ? 'Nothing leaves this browser' : 'Nothing is uploaded yet'}</p>
            <Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button variant="primary" disabled={busy || (!keeps && (!chosen.title.trim() || !chosen.columns.length)) || !!undecided.length} onClick={() => void look()}>Continue</Button>
          </>}
          {step === 'check' && <>
            <Button variant="ghost" className="mr-auto" disabled={busy} onClick={() => setReady(null)}>Back</Button>
            <Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button variant="primary" disabled={busy} onClick={() => void upload()}>{LOCAL ? (busy ? 'Making it…' : 'Make the draft') : busy ? 'Uploading…' : 'Upload and make the draft'}</Button>
          </>}
          {made && <>
            <Button variant="ghost" onClick={onClose}>Stay in Explore</Button>
            <Button variant="primary" onClick={() => { onClose(); void run('product.openDraft', { product: made.id }); }}>Open the draft in Build</Button>
          </>}
        </div>
      </footer>
    </dialog>
  );
}

// ---------- Step 1 ----------

function Choose({ offer, chosen, onChange, next, onNext, same, onSame }: { offer: Offer; chosen: Chosen; onChange: (c: Chosen) => void; next: string; onNext: (id: string) => void; same: boolean; onSame: (same: boolean) => void }) {
  const published = useProducts((s) => s.lines).filter((l) => l.versions.length && !l.draft), sentBack = useProducts((s) => s.sentBack);
  const of = sentBack.find((d) => d.productId === next);
  const setColumns = (columns: string[]) => onChange({ ...chosen, columns });
  const setPart = (id: string, on: boolean) => onChange({ ...chosen, parts: on ? [...chosen.parts, id] : chosen.parts.filter((p) => p !== id) });
  return (
    <>
      <div className="flex flex-wrap gap-4">
        {!(next && same) && <label className="min-w-60 flex-1 text-[13px] font-medium">Name
          <input value={chosen.title} maxLength={200} onChange={(e) => onChange({ ...chosen, title: e.target.value })} className={cx(field, 'mt-1.5 font-normal')} />
        </label>}
        {!!(published.length || sentBack.length) && (
          <label className="min-w-60 flex-1 text-[13px] font-medium">Make it
            <select value={next} onChange={(e) => onNext(e.target.value)} className={cx(field, 'mt-1.5 cursor-pointer font-normal')}>
              <option value="">A new Data Product</option>
              {sentBack.map((d) => <option key={d.productId} value={d.productId}>The draft of {d.metadata.layout.header?.title || d.metadata.datasets[0].name} that was sent back</option>)}
              {published.map((l) => <option key={l.id} value={l.id}>The next version of {l.title}</option>)}
            </select>
          </label>
        )}
      </div>
      {of && <div data-sent-back-note className="mt-4 rounded-lg border border-line bg-wash px-3 py-2.5 text-[13px]"><p className="text-[12px] text-muted">{of.changes!.by.userId === of.author.userId ? 'You' : of.changes!.by.name} asked for</p><p className="mt-0.5 max-h-32 overflow-y-auto whitespace-pre-wrap break-words">{of.changes!.note}</p></div>}
      {next && (
        <fieldset className="mt-5 space-y-2 text-[13px]">
          <legend className="mb-1.5 font-semibold">What is new in it</legend>
          {[{ is: true, label: 'Only the data', about: `The charts, questions and definitions stay those of the ${of ? 'draft' : 'last version'}. What changed or is new has to be checked again.` }, { is: false, label: 'The whole dashboard', about: of ? 'What you tick here takes the place of the draft. What was changed only in the draft goes, such as a question kept in it.' : 'What you tick here takes the place of the last version.' }].map((o) => (
            <label key={o.label} className="flex cursor-pointer items-start gap-2.5"><input type="radio" name="new-in-it" checked={same === o.is} onChange={() => onSame(o.is)} className="mt-0.5 accent-[var(--color-button)]" /><span>{o.label}<span className="block text-[12px] text-muted">{o.about}</span></span></label>
          ))}
        </fieldset>
      )}
      {!(next && same) && <div className="mt-6 grid gap-x-8 gap-y-6 sm:grid-cols-2">
        <Columns columns={offer.columns} ticked={chosen.columns} onChange={setColumns} />
        <div className="min-w-0 space-y-5">
          {KINDS.map(({ kind, label }) => {
            const of = offer.parts.filter((p) => p.kind === kind);
            if (!of.length) return null;
            const inside = of.filter((p) => chosen.parts.includes(p.id) && !missingFor(p, chosen.columns).length).length;
            return (
              <fieldset key={kind} className="min-w-0">
                <legend className="text-[13px] font-semibold">{label} <span className="font-normal text-muted">{inside} of {of.length}</span></legend>
                <ul className="mt-1.5">{of.map((p) => {
                  const missing = missingFor(p, chosen.columns);
                  return <Tick key={p.id} label={p.title} on={chosen.parts.includes(p.id) && !missing.length} off={!!p.stays || !!missing.length} why={p.stays ?? (missing.length ? `Needs ${list(missing)}` : undefined)} onChange={(on) => setPart(p.id, on)} />;
                })}</ul>
              </fieldset>
            );
          })}
          <p className="text-[12px] leading-[1.5] text-muted">The conversation always stays in this browser, and so do notes you don't tick.</p>
        </div>
      </div>}
    </>
  );
}

const MANY = 14;
function Columns({ columns, ticked, onChange }: { columns: OfferedColumn[]; ticked: readonly string[]; onChange: (c: string[]) => void }) {
  const [find, setFind] = useState(''), [asking, setAsking] = useState('');
  const personal = columns.filter((c) => c.personal), others = columns.filter((c) => !c.personal);
  const shown = others.filter((c) => c.name.toLowerCase().includes(find.trim().toLowerCase()));
  const set = (name: string, on: boolean) => onChange(on ? [...ticked, name] : ticked.filter((c) => c !== name));
  const every = shown.filter((c) => !c.locked), all = every.every((c) => ticked.includes(c.name));
  return (
    <fieldset className="relative min-w-0">
      <legend className="text-[13px] font-semibold">Columns <span className="font-normal text-muted">{ticked.length} of {columns.length}</span></legend>
      {!!personal.length && (
        <div className="mt-2 rounded-lg border border-line bg-warn-soft px-3 py-2.5">
          <p className="text-[12px] font-medium text-ink">These may say who someone is</p>
          <ul className="mt-1">{personal.map((c) => (
            <Tick key={c.name} label={c.name} mono on={ticked.includes(c.name)} why={[`May be ${c.personal}`, c.locked].filter(Boolean).join('. ')} onChange={(on) => (on ? setAsking(c.name) : set(c.name, false))}>
              {asking === c.name && (
                <div role="alert" className="mb-1 ml-6 text-[12px] text-ink">
                  <p>Everyone who can open this will be able to read every value of “{c.name}”. Your choice is recorded.</p>
                  <div className="mt-2.5 flex gap-2"><Button size="sm" variant="danger" onClick={() => { set(c.name, true); setAsking(''); }}>Include it</Button><Button size="sm" variant="ghost" onClick={() => setAsking('')}>Leave it out</Button></div>
                </div>
              )}
            </Tick>
          ))}</ul>
        </div>
      )}
      {every.length > 1 && <button type="button" className={cx(linkMuted, 'absolute right-0 top-0')} onClick={() => { const names = every.map((c) => c.name); onChange(all ? ticked.filter((c) => !names.includes(c)) : [...new Set([...ticked, ...names])]); }}>{all ? 'Untick all' : 'Tick all'}</button>}
      {others.length > MANY && <input type="search" aria-label="Find a column" placeholder="Find a column" value={find} onChange={(e) => setFind(e.target.value)} className={cx(field, 'mt-2')} />}
      <ul className={cx('mt-1.5', others.length > MANY && 'max-h-96 overflow-y-auto')}>{shown.map((c) => <Tick key={c.name} label={c.name} mono on={ticked.includes(c.name)} off={!!c.locked} why={c.locked} onChange={(on) => set(c.name, on)} />)}</ul>
    </fieldset>
  );
}

function Tick({ label, on, off, why, mono, onChange, children }: { label: string; on: boolean; /** It can't be changed, and `why` says so. */ off?: boolean; why?: string; mono?: boolean; onChange: (on: boolean) => void; children?: ReactNode }) {
  return (
    <li>
      <label className={cx('flex items-start gap-2.5 rounded-md py-1.5 text-[13px]', off ? 'cursor-default' : 'cursor-pointer')}>
        <input type="checkbox" checked={on} disabled={off} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[var(--color-button)]" />
        <span className="min-w-0 flex-1"><span className={cx('block break-words', mono && 'font-mono text-[12px] leading-5', off && !on && 'text-muted')}>{label}</span>{why && <span className="block text-[12px] text-muted">{why}</span>}</span>
      </label>
      {children}
    </li>
  );
}

// ---------- Step 2 ----------

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="grid gap-x-6 gap-y-1 py-3.5 sm:grid-cols-[132px_1fr]"><dt className="text-[13px] font-medium">{label}</dt><dd className="min-w-0 text-[13px] leading-[1.55] text-ink-2">{children}</dd></div>
);
const some = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

function Check({ ready, offer, chosen }: { ready: Prepared; offer: Offer; chosen: Chosen }) {
  const team = useWorkspace((s) => s.current?.name);
  const { metadata: m, rows, file, origin, leftOut } = ready, [{ columns, pulled }] = m.datasets;
  const charts = m.layout.tiles.filter((t) => t.datasetId).length, words = m.layout.tiles.length - charts;
  const away = useMemo(() => (ready.origin.leftOut ?? offer.columns.filter((c) => !chosen.columns.includes(c.name))).map((c) => c.name), [ready, offer, chosen]);
  const unticked = offer.parts.filter((p) => !p.stays && p.kind !== 'note' && !chosen.parts.includes(p.id) && !leftOut.some((l) => l.id === p.id)).map((p) => p.title);
  const titled = (id: string) => offer.parts.find((p) => p.id === id)?.title ?? id;
  const personal = columns.filter((c) => c.personal).map((c) => c.name);
  return (
    <dl className="divide-y divide-line">
      {ready.replaces && <Row label="Takes the place of"><p>The draft of version {ready.replaces.version} that was sent back to you, with its data. It stays the same Data Product, and has to be submitted again.</p></Row>}
      <Row label={LOCAL ? 'In the draft' : 'Uploaded'}>
        <p className="font-medium text-ink">{int(rows)} rows of {some(columns.length, 'column')} · {bytes(file.length)} compressed</p>
        <p className="mt-1 break-words font-mono text-[12px]">{columns.map((c) => c.name).join(', ')}</p>
        {pulled?.totalRows && <p className="mt-1 text-warn">These are the first {int(rows)} of {int(pulled.totalRows)} rows.</p>}
        {!!personal.length && <p className="mt-1 text-warn">{list(personal)} may say who someone is.</p>}
        <p className="mt-1">{[some(charts, 'chart'), words ? some(words, 'heading or text', 'headings and texts') : '', m.questions.length ? some(m.questions.length, 'question') : ''].filter(Boolean).join(', ')}, and what the numbers mean</p>
      </Row>
      {m.silver && <Row label="Cleaning query"><pre className="max-h-32 overflow-auto whitespace-pre-wrap rounded-md bg-wash px-2.5 py-2 font-mono text-[12px]">{m.silver}</pre><p className="mt-1">It goes with the draft and runs again for everyone who opens it, so whoever can read the version can read it. Look for a name or an address in it.</p></Row>}
      <Row label="Who can read it">
        {LOCAL ? <p>Only you. {DEMO ? 'This is the demo' : "This copy of DataPier isn't connected to Supabase"}, so nothing is uploaded: the draft stays in this tab, and is gone when you reload.</p> : <>
        <p><b className="font-medium text-ink">Now:</b> you, and the Engineers and Owners of {team}. Viewers can't open a draft.</p>
        <p className="mt-1"><b className="font-medium text-ink">Once an Engineer publishes it:</b> everyone in {team}, all {int(rows)} rows.</p>
        <p className="mt-1">It is stored with Supabase, an online database service. The owner of this site can reach it there.</p>
        </>}
      </Row>
      <Row label={LOCAL ? 'Left out' : 'Stays here'}>
        {away.length || unticked.length || leftOut.length ? <>
          {!!away.length && <p>{some(away.length, 'column')}: <span className="break-words font-mono text-[12px]">{away.join(', ')}</span></p>}
          {!!away.length && !LOCAL && <p data-names className="mt-1">Only {away.length === 1 ? 'its name is' : 'their names are'} uploaded, and whether {away.length === 1 ? 'it' : 'each'} may say who someone is, so that the Engineers see what isn't in it.</p>}
          {!!unticked.length && <p className="mt-1">{list(unticked)}</p>}
          {leftOut.map((l) => <p key={l.id} className="mt-1">“{titled(l.id)}”. {l.why}</p>)}
        </> : null}
        <p className={away.length || unticked.length || leftOut.length ? 'mt-1' : undefined}>{offer.parts.some((p) => p.kind === 'note' && !chosen.parts.includes(p.id)) ? 'Your notes, the' : 'The'} conversation, and {m.silver ? 'any other ' : ''}SQL you wrote.</p>
      </Row>
      {(origin.address || origin.query || origin.notes) && (
        <Row label="For Engineers only">
          {origin.address && <p>Where the data came from: <span className="break-all font-mono text-[12px]">{origin.address}</span></p>}
          {origin.query && <pre className="mt-1.5 max-h-32 overflow-auto whitespace-pre-wrap rounded-md bg-wash px-2.5 py-2 font-mono text-[12px]">{origin.query}</pre>}
          {(origin.address || origin.query) && <p className="mt-1">It is kept for reference and never run. Passwords and keys aren't kept.</p>}
          {origin.notes && <p className="mt-1.5 max-h-32 overflow-auto whitespace-pre-wrap">Your notes: {origin.notes}</p>}
        </Row>
      )}
    </dl>
  );
}

function Made({ version, again }: { version: number; again: boolean }) {
  return (
    <div className="space-y-2 text-[13px] leading-[1.55] text-ink-2">
      {again && <p>It took the place of the draft that was sent back. Open it and submit it for review again.</p>}
      <p>It will be version {version} once you submit it for review and an Engineer publishes it. Until then only you, the Engineers and the Owners can open it.</p>
      <p>Your own dashboard is as you left it. What you change there doesn't reach the draft: open the draft to change it, submit it for review, or delete it with its data.</p>
    </div>
  );
}
