// What an Owner decides about what is published: who may read it, which versions still stand, and the record of all of
// it. In the workspace's section of the settings.
import { useCallback, useEffect, useState } from 'react';
import { loadProducts, useProducts } from '../app/products';
import { useWorkspace } from '../app/person';
import { stores } from '../app/workspace';
import type { AuditEvent } from '../core/audit';
import { eventWords, type Names } from '../core/auditWords';
import type { ProductLine, VersionLine } from '../core/stores';
import { run } from '../tools';
import { Button, cx, Tag } from './primitives';
import { field } from './startStyle';
import { day } from './Trust';
import { SignOffLines, useReview } from './VersionReview';
import { Problem, useAct } from './Welcome';

/** @guide workspace 30 What stays published
 * An Owner sees every version of every Data Product in [[Settings]], under [[Workspace]].
 *
 * - [[Withdraw]] takes a version away from readers. They get the one before, if there is one. It can't be brought back: publish it again as a new version.
 * - [[Delete data]] deletes a version's uploaded data, and the SQL kept with its review, for good. That it was published, when and by whom stays on record.
 * - [[Publish to public]] lets anyone who signs in to DataPier read the newest version, if they have its link. It is off until an Owner turns it on, and types the Data Product's name to confirm. Later versions are then public as they are published. [[Make private]] turns it off.
 * - [[Sign-off]] shows who submitted and who approved a version, its release note, and the fingerprints of its data and SQL. It stays when the data is deleted.
 *
 * Someone who has a version open keeps what is on their screen until they reload.
 */

type Asking = { what: 'withdraw' | 'purge'; version: number } | { what: 'public' } | { what: 'draft' } | null;

export function ProductsSettings() {
  const { lines, loaded, problem } = useProducts();
  useEffect(() => { void loadProducts(); }, []);
  return (
    <div>
      <h3 className="text-[13px] font-semibold">Data Products</h3>
      {problem ? <Problem>{problem}</Problem> : !lines.length && <p className="mt-2 text-[13px] text-muted">{loaded ? 'None yet. Promote a dashboard in Explore to make one.' : 'Loading…'}</p>}
      <ul className="mt-1 divide-y divide-line" aria-label="Data Products and their versions">{lines.map((l) => <Product key={l.id} line={l} />)}</ul>
    </div>
  );
}

function Product({ line }: { line: ProductLine }) {
  const [asking, setAsking] = useState<Asking>(null), [said, setSaid] = useState('');
  const { busy, error, act } = useAct();
  const live = line.versions.filter((v) => v.state === 'published');
  const change = async (doing: () => Promise<{ ok: boolean; error?: string }>, done: string) => { setSaid(''); const ok = await act(doing); if (ok) { setAsking(null); setSaid(done); } return ok; };
  const purge = async (version: number) => {
    let kept = 0;
    if (await change(async () => { const r = await run('product.purge', { product: line.id, version }); if (r.ok) kept = (r.result as { filesKept: number }).filesKept; return r; }, '')) setSaid(kept ? `Version ${version} can't be opened any more. Its file stays, because another version uses it.` : `The data of version ${version} was deleted.`);
  };
  const ask = (a: Asking) => { setSaid(''); setAsking(a); };
  const no = <Button size="sm" variant="ghost" disabled={busy} onClick={() => setAsking(null)}>Cancel</Button>;
  return (
    <li aria-label={line.title} className="py-3 text-[13px]">
      <div className="flex min-h-8 flex-wrap items-center gap-2">
        <span className="min-w-0 truncate font-medium">{line.title}</span>{line.public && <Tag tone="warn">Public</Tag>}
        <span className="ml-auto">{line.public
          ? <Button size="sm" variant="ghost" disabled={busy} onClick={() => void change(() => run('product.setPublic', { product: line.id, public: false }), 'Only this workspace can read it now.')}>Make private</Button>
          : !!live.length && asking?.what !== 'public' && <Button size="sm" variant="ghost" disabled={busy} onClick={() => ask({ what: 'public' })}>Publish to public…</Button>}</span>
      </div>
      {asking?.what === 'public' && <GoPublic line={line} busy={busy} onYes={(name) => void change(() => run('product.setPublic', { product: line.id, public: true, name }), 'It is public. Send people its link, under Copy link when it is open.')} no={no} />}
      <ul aria-label={`Versions of ${line.title}`}>
        {line.draft && (
          <Row name="Draft" says={`Of version ${line.draft.version}, by ${line.draft.author.name}${line.draft.submitted ? '. In review' : line.draft.returned ? '. Changes asked for' : ''}`}>
            {asking?.what !== 'draft' && <Button size="sm" variant="ghost" disabled={busy} aria-label={`Delete the draft of ${line.title}`} onClick={() => ask({ what: 'draft' })}>Delete draft</Button>}
            {asking?.what === 'draft' && <Sure words="Delete this draft and its uploaded data? This can't be undone."><Button size="sm" variant="danger" disabled={busy} onClick={() => void change(() => run('product.deleteDraft', { product: line.id }), 'The draft was deleted.')}>Delete draft</Button>{no}</Sure>}
          </Row>
        )}
        {line.versions.map((v) => <Version key={v.version} v={v} next={live.find((x) => x.version < v.version)} newest={live[0]?.version === v.version} product={line.id} title={line.title} asking={asking} busy={busy} onAsk={ask} no={no}
          onWithdraw={() => void change(() => run('product.withdraw', { product: line.id, version: v.version }), `Version ${v.version} was withdrawn.`)}
          onPurge={() => void purge(v.version)} />)}
      </ul>
      {said && <p role="status" className="mt-1 text-ink-2">{said}</p>}
      {error && <Problem>{error}</Problem>}
    </li>
  );
}

const Row = ({ name, says, faded, children }: { name: string; says: string; faded?: boolean; children?: React.ReactNode }) => (
  <li className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1"><span className={cx('w-10 shrink-0 tabular-nums', faded ? 'text-muted' : 'text-ink-2')}>{name}</span><span className="min-w-40 flex-1 text-[12px] text-muted">{says}</span>{children}</li>
);
const Sure = ({ words, children }: { words: string; children: React.ReactNode }) => <div role="alert" className="mb-2 w-full rounded-lg border border-line p-3"><p>{words}</p><div className="mt-2 flex gap-2">{children}</div></div>;

const STATE = { published: '', withdrawn: 'Withdrawn', purged: 'Withdrawn, and its data deleted' } as const;
function Version({ v, next, newest, product, title, asking, busy, onAsk, onWithdraw, onPurge, no }: { v: VersionLine; next?: VersionLine; newest: boolean; product: string; title: string; asking: Asking; busy: boolean; onAsk: (a: Asking) => void; onWithdraw: () => void; onPurge: () => void; no: React.ReactNode }) {
  const [signed, setSigned] = useState(false);
  const mine = asking && 'version' in asking && asking.version === v.version ? asking.what : null;
  const then = !newest ? '' : next ? ` They get version ${next.version} instead.` : ' Nothing of it is left to read.';
  return (
    <Row name={`v${v.version}`} faded={v.state !== 'published'} says={[STATE[v.state], `Published by ${v.publishedBy.name}, ${day(v.publishedAt)}`].filter(Boolean).join('. ')}>
      <Button size="sm" variant="ghost" aria-expanded={signed} aria-label={`Sign-off of version ${v.version} of ${title}`} onClick={() => setSigned(!signed)}>Sign-off</Button>
      {!mine && v.state === 'published' && <Button size="sm" variant="ghost" disabled={busy} aria-label={`Withdraw version ${v.version} of ${title}`} onClick={() => onAsk({ what: 'withdraw', version: v.version })}>Withdraw</Button>}
      {!mine && v.state !== 'purged' && <Button size="sm" variant="ghost" disabled={busy} aria-label={`Delete the data of version ${v.version} of ${title}`} onClick={() => onAsk({ what: 'purge', version: v.version })}>Delete data</Button>}
      {signed && <Signed product={product} version={v.version} state={v.state} />}
      {mine === 'withdraw' && <Sure words={`Take version ${v.version} away from readers?${then} This can't be undone.`}><Button size="sm" variant="danger" disabled={busy} onClick={onWithdraw}>Withdraw</Button>{no}</Sure>}
      {mine === 'purge' && <Sure words={`Delete the data of version ${v.version} for good, and its SQL? The sign-off stays.${v.state === 'published' ? ` Readers can't open it any more.${then}` : ''} This can't be undone.`}><Button size="sm" variant="danger" disabled={busy} onClick={onPurge}>Delete data</Button>{no}</Sure>}
    </Row>
  );
}

function Signed({ product, version, state }: { product: string; version: number; state: string }) {
  const { review, problem } = useReview(product, version, state);
  return <div className="mb-2 w-full rounded-lg border border-line p-3">{problem ? <Problem>{problem}</Problem> : !review ? <p role="status" className="text-[12px] text-muted">Loading…</p> : review.signOff ? <SignOffLines signOff={review.signOff} /> : <p className="text-[12px] text-muted">None: it was published before there were any.</p>}</div>;
}

/** Says what will be seen, from the version itself, before it is public. */
function GoPublic({ line, busy, onYes, no }: { line: ProductLine; busy: boolean; onYes: (name: string) => void; no: React.ReactNode }) {
  const [typed, setTyped] = useState('');
  const [seen, setSeen] = useState<{ version: number; columns: string[]; personal: string[]; charts: number; questions: number } | null>(null), [problem, setProblem] = useState('');
  useEffect(() => {
    stores().metadata.getPublished(line.id).then((p) => {
      const columns = p.metadata.datasets.flatMap((d) => d.columns);
      setSeen({ version: p.version, columns: columns.map((c) => c.name), personal: columns.filter((c) => c.personal).map((c) => c.name), charts: p.metadata.layout.tiles.filter((t) => t.source.kind === 'brief' || t.source.kind === 'chart').length, questions: p.metadata.questions.length });
    }, (e: Error) => setProblem(e.message));
  }, [line.id]);
  const n = (k: number, one: string) => `${k} ${one}${k === 1 ? '' : 's'}`;
  return (
    <form role="alert" className="my-2 rounded-lg border border-line p-3" onSubmit={(e) => { e.preventDefault(); onYes(typed); }}>
      <p className="font-medium">Let anyone read {line.title}?</p>
      {problem ? <Problem>{problem}</Problem> : !seen ? <p className="mt-1 text-muted">Looking up what they will see…</p> : <>
        <p className="mt-1 text-ink-2">Anyone who signs in to DataPier and has the link will see version {seen.version}, its {n(seen.charts, 'chart')} and {n(seen.questions, 'question')}, the names of who checked it, and every row of {n(seen.columns.length, 'column')}: {seen.columns.join(', ')}. Later versions are public as you publish them.</p>
        {!!seen.personal.length && <p className="mt-1 text-warn">{seen.personal.join(', ')} may say who someone is.</p>}
        <p className="mt-1 text-ink-2">You can make it private again, but not take back what was read.</p>
        <label className="mt-2 block font-medium">Type its name, {line.title}, to confirm<input autoFocus autoComplete="off" aria-label="Name of the Data Product" value={typed} onChange={(e) => setTyped(e.target.value)} className={cx(field, 'mt-1.5 font-normal')} /></label>
      </>}
      <div className="mt-2 flex gap-2"><Button size="sm" type="submit" variant="danger" disabled={busy || !seen || typed.trim() !== line.title.trim()}>Publish to public</Button>{no}</div>
    </form>
  );
}

// ---------- The audit log ----------

const PAGE = 50;
/** @guide workspace 40 The audit log
 * Everything done in the workspace leaves a line in the [[Audit log]]: who, in which role, what and when. Nobody can change or delete a line, and none holds a value from your data. Only an Owner sees it.
 */
export function AuditLog({ workspace }: { workspace: string }) {
  const [open, setOpen] = useState(false), [events, setEvents] = useState<AuditEvent[]>([]), [names, setNames] = useState<Names>({ people: {}, products: {} }), [done, setDone] = useState(false);
  const lines = useProducts((s) => s.lines);
  const { busy, error, act } = useAct();
  const older = useCallback((from: AuditEvent[]) => act(async () => {
    try {
      const m = stores().metadata, [page, members] = await Promise.all([m.auditLog(workspace, { before: from.at(-1)?.seq ?? Number.MAX_SAFE_INTEGER, limit: PAGE }), m.listMembers(workspace)]);
      setNames((n) => ({ ...n, people: Object.fromEntries(members.map((x) => [x.userId, x.name])) }));
      setEvents([...from, ...page.reverse()]); setDone(page.length < PAGE);
      return { ok: true };
    } catch (e) { return { ok: false, error: (e as Error).message }; }
  }), [workspace]);
  const products = Object.fromEntries(lines.map((l) => [l.id, l.title]));
  return (
    <div>
      <div className="flex items-center justify-between"><h3 className="text-[13px] font-semibold">Audit log</h3><Button size="sm" variant="ghost" aria-expanded={open} onClick={() => { setOpen(!open); if (!open) { setEvents([]); void older([]); } }}>{open ? 'Hide' : 'Show'}</Button></div>
      {!open && <p className="text-[12px] text-muted">Who did what here, and when. Nobody can change it.</p>}
      {open && <ol aria-label="Audit log, newest first" className="mt-2 max-h-96 divide-y divide-line overflow-y-auto rounded-lg border border-line px-3">
        {events.map((e) => { const w = eventWords(e, { ...names, products }); return (
          <li key={e.seq} className="flex flex-wrap items-baseline gap-x-3 py-2 text-[13px]"><span className="w-28 shrink-0 text-[12px] tabular-nums text-muted">{new Date(e.at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span><span className="min-w-48 flex-1">{w.what}{w.more && <span className="block text-[12px] text-muted">{w.more}</span>}</span></li>
        ); })}
        {!done && !!events.length && <li className="py-2"><Button size="sm" variant="ghost" disabled={busy} onClick={() => void older(events)}>Show older</Button></li>}
      </ol>}
      {open && busy && !events.length && <p className="text-[13px] text-muted" role="status">Loading…</p>}
      {error && <Problem>{error}</Problem>}
    </div>
  );
}

/** @guide workspace 50 Delete the workspace
 * [[Delete this workspace…]] removes it for everyone, with its Data Products, drafts and uploaded data. You type its name to confirm. Its audit log is kept, closed.
 */
export function DeleteWorkspace() {
  const name = useWorkspace((s) => s.current?.name ?? '');
  const [asking, setAsking] = useState(false), [typed, setTyped] = useState('');
  const { busy, error, act } = useAct();
  if (!asking) return <Button size="sm" variant="danger" onClick={() => setAsking(true)}>Delete this workspace…</Button>;
  return (
    <form role="alert" className="w-full rounded-lg border border-line p-3 text-[13px]" onSubmit={(e) => { e.preventDefault(); void act(() => run('people.deleteWorkspace', { name: typed.trim() })); }}>
      <p>Everyone loses {name}: its Data Products, its drafts and their uploaded data. This can't be undone.</p>
      <label className="mt-2 block font-medium">Type its name to confirm<input autoFocus autoComplete="off" aria-label="Name of the workspace" value={typed} onChange={(e) => setTyped(e.target.value)} className={cx(field, 'mt-1.5 font-normal')} /></label>
      {error && <Problem>{error}</Problem>}
      <div className="mt-3 flex gap-2"><Button size="sm" type="submit" variant="danger" disabled={busy || typed.trim() !== name}>{busy ? 'Deleting…' : 'Delete workspace'}</Button><Button size="sm" variant="ghost" disabled={busy} onClick={() => { setAsking(false); setTyped(''); }}>Keep it</Button></div>
    </form>
  );
}
