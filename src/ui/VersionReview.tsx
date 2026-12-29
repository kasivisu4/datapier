// What a checker gets to see of a draft that was submitted, and what stays on record of a version: the pre-flight checks,
// the columns, what changed, each spec with its SQL, and the sign-off. Made by DataPier (core/reviewArtifact.ts).
import { useEffect, useState, type ReactNode } from 'react';
import { reviewNow, useProducts } from '../app/products';
import { DEMO } from '../app/demo';
import { iMay, useAccount, useWorkspace } from '../app/person';
import { tileSpec, useApp } from '../app/store';
import { LOCAL, stores } from '../app/workspace';
import { layoutOfMetadata } from '../core/metadata';
import { MAX_NOTE, nothingNew, preflightWords, type PreflightLine, type ReviewArtifact, type Since, type SqlEvidence } from '../core/reviewArtifact';
import { SILVER_VIEW } from '../core/pack';
import type { FoundFlag } from '../core/flags';
import { formatSql } from '../core/sqlFormat';
import type { DraftVersion, SignOff, VersionReview } from '../core/stores';
import { chartYaml } from '../spec/chartYaml';
import { specYaml } from '../spec/specYaml';
import { run } from '../tools';
import { Dialog } from './Dialog';
import { bytes, int } from './format';
import { Button, cx } from './primitives';
import { field } from './startStyle';
import { day } from './Trust';
import { Problem, useAct } from './Welcome';

/** @guide products 15 Submit it for review
 * [[Submit for review…]] puts your draft before the Engineers. Add a release note if you like: what is new in this version. The dialog says what is uploaded already, what is added now, and who can read it.
 *
 * DataPier makes a **review** of the draft at that moment, which nobody writes or edits:
 *
 * - **Pre-flight checks**, each pass, warn or fail: assumed definitions, columns with many missing values, charts that don't work, failed checks of the data, and texts that may be about older data.
 * - **The columns** in it and the ones you left out, by name. The ones that may say who someone is stand out.
 * - **What changed** since the last version.
 * - **Every chart and question** with its spec and the SQL made from it.
 *
 * If you change the draft after that, submit it again: what is published is always what was submitted.
 */

/** @guide products 25 Ask for changes
 * An Engineer or Owner who finds something wrong clicks [[Request changes…]] and writes what to change: which chart, column or definition, and what is wrong with it. The draft goes back to who made it.
 *
 * They see the note in [[Explore]], over their own dashboard, and have two ways to fix it. Both keep the same Data Product:
 *
 * - **Fix the dashboard or the data, then [[Promote again…]]** What they tick takes the place of the draft, its data too. If someone else changed the draft meanwhile, it isn't overwritten.
 * - **[[Open the draft]]** to change its charts, words and definitions, and [[Save changes]]. [[Edit its data here]] opens its sources too: add a cleaning step, replace a file, or leave a column out.
 *
 * Then they submit it again. Checks of what changed have to be made again, and the note stays with the draft.
 */

/** The review of a draft or version, as it is stored. `key` asks again when it changes. */
export function useReview(product: string, version: number, key: unknown): { review: VersionReview | null; problem: string } {
  const [got, setGot] = useState<{ review: VersionReview | null; problem: string }>({ review: null, problem: '' });
  useEffect(() => {
    let alive = true;
    setGot({ review: null, problem: '' });
    stores().metadata.getReview(product, version).then((review) => alive && setGot({ review, problem: '' }), (e: Error) => alive && setGot({ review: null, problem: e.message }));
    return () => { alive = false; };
  }, [product, version, key]);
  return got;
}

const MARK = { pass: ['✓', 'text-good', 'Passed'], warn: ['!', 'text-warn', 'Warning'], fail: ['✕', 'text-bad', 'Failed'] } as const;
export function Preflight({ lines }: { lines: PreflightLine[] }) {
  return (
    <ul aria-label="Pre-flight checks" className="divide-y divide-line text-[13px]">
      {lines.map((l) => { const [mark, tone, says] = MARK[l.result]; return (
        <li key={l.id} data-preflight={`${l.id} ${l.result}`} className="flex gap-3 py-2"><span aria-label={says} className={cx('w-4 shrink-0', tone)}>{mark}</span><span className="min-w-0 flex-1">{preflightWords(l)}{!!l.items.length && <span className="block break-words text-[12px] text-muted">{l.items.join(', ')}{l.count > l.items.length && ` and ${l.count - l.items.length} more`}</span>}</span></li>
      ); })}
    </ul>
  );
}

const Part = ({ title, children }: { title: string; children: ReactNode }) => <div className="border-t border-line pt-3"><h3 className="text-[12px] font-medium text-ink-2">{title}</h3><div className="mt-1.5 text-[13px]">{children}</div></div>;
const some = (n: number, one: string) => `${int(n)} ${one}${n === 1 ? '' : 's'}`;
const FROM = { file: 'a file', link: 'a link', clickhouse: 'ClickHouse', share: 'a share link', product: 'a Data Product' } as const;

export function Changed({ since: x }: { since: Since }) {
  const parts: [string, string[]][] = [
    ['Columns added', x.columns.added], ['Columns removed', x.columns.removed], ['Definitions changed', x.definitions],
    ['Shared measures added', x.measures?.added ?? []], ['Shared measures removed', x.measures?.removed ?? []], ['Shared measures changed', x.measures?.changed ?? []],
    ['Charts added', x.charts.added], ['Charts removed', x.charts.removed], ['Charts changed', x.charts.changed],
    ['Questions added', x.questions.added], ['Questions removed', x.questions.removed], ['Questions changed', x.questions.changed],
    ['Texts added', x.words.added], ['Texts removed', x.words.removed], ['Texts changed', x.words.changed],
  ];
  if (nothingNew(x)) return <p>Nothing: it is the same as version {x.version}.</p>;
  return (
    <ul className="space-y-1">
      <li>{x.newData ? 'New data' : 'The same data'}{x.filters && ', other filters on the dashboard'}</li>
      {parts.filter(([, l]) => l.length).map(([what, l]) => <li key={what} className="break-words">{what}: <span className="text-ink-2">{l.join(', ')}</span></li>)}
    </ul>
  );
}

const Columns = ({ list, empty }: { list: { name: string; personal?: true }[]; empty: string }) => (list.length
  ? <p className="break-words font-mono text-[12px] leading-5">{list.map((c, i) => <span key={c.name}>{i > 0 && ', '}{c.personal ? <mark data-pii className="rounded bg-warn-soft px-1 text-warn" title="It may say who someone is">{c.name}</mark> : c.name}</span>)}</p>
  : <p className="text-muted">{empty}</p>);

/** Each spec beside its SQL as it was submitted. Evidence: there is no way to run it from here. */
function Specs({ artifact, sql }: { artifact: ReviewArtifact; sql: SqlEvidence[] | null }) {
  const product = useApp((s) => s.product);
  if (!sql) return <p className="text-muted">The SQL was deleted with the data. Its hash is in the sign-off.</p>;
  const specOf = (kind: string, id: string) => {
    const m = product?.at.metadata;
    try {
      if (kind === 'question') { const q = m?.questions.find((x) => x.id === id); return q ? specYaml(JSON.parse(JSON.stringify(q.chart)) as Record<string, unknown>) : ''; }
      const t = m && layoutOfMetadata(m).tiles.find((x) => x.id === id);
      return t ? chartYaml(tileSpec(t)) : '';
    } catch { return ''; }
  };
  const code = 'max-h-56 overflow-auto whitespace-pre-wrap rounded-md border border-line bg-faint px-2.5 py-2 font-mono text-[11px] leading-relaxed text-ink-2';
  const row = (key: string, title: string, spec: string, text: string | undefined) => (
    <li key={key}><details><summary className="cursor-pointer py-1.5 hover:text-ink">{title}</summary><div className={cx('grid gap-2 pb-2', spec && 'lg:grid-cols-2')}>{spec && <pre className={code}>{spec}</pre>}<pre className={code}>{text ? formatSql(text) : "No SQL: it doesn't work on this data."}</pre></div></details></li>
  );
  return (
    <ul className="divide-y divide-line">
      {sql.filter((x) => x.kind === 'view').map((v, i) => row(`view ${v.id}`, v.id === SILVER_VIEW ? 'The cleaning query' : i > (sql.some((x) => x.id === SILVER_VIEW) ? 1 : 0) ? 'The rows after a filter' : 'The rows, after the definitions', '', v.sql))}
      {artifact.specs.map((p) => row(`${p.kind} ${p.id}`, `${p.kind === 'question' ? 'Question' : 'Chart'}: ${p.title}`, specOf(p.kind, p.id), sql.find((x) => x.kind === p.kind && x.id === p.id)?.sql))}
    </ul>
  );
}

export function SignOffLines({ signOff: s }: { signOff: SignOff }) {
  return (
    <dl data-sign-off className="grid gap-x-4 gap-y-1 text-[12px] sm:grid-cols-[110px_1fr] [&_dd]:min-w-0 [&_dd]:break-words [&_dt]:text-muted">
      <dt>Maker</dt><dd>{s.maker.name}</dd>
      <dt>Checker</dt><dd>{s.checker.name}, {day(s.at)}{s.selfVerified && <span className="text-warn"> · Checked their own work</span>}</dd>
      {s.releaseNote && <><dt>What is new</dt><dd className="whitespace-pre-wrap">{s.releaseNote}</dd></>}
      <dt>Data SHA-256</dt><dd className="font-mono text-[11px] leading-5">{s.snapshotSha256}</dd>
      <dt>SQL SHA-256</dt><dd className="font-mono text-[11px] leading-5">{s.sqlSha256}</dd>
    </dl>
  );
}

/** Everything behind the version as one file, for an audit. */
function PacketButtons() {
  const { busy, error, act } = useAct();
  return (
    <div role="group" aria-label="Compliance packet" className="flex flex-wrap items-center gap-1.5"><span className="text-[12px] text-muted">Compliance packet</span>
      {(['json', 'pdf'] as const).map((as) => <Button key={as} size="sm" disabled={busy} title={as === 'json' ? 'Save it as a file for another system' : 'Print it, or save it as a PDF'} onClick={() => void act(() => run('product.packet', { as }))}>{as.toUpperCase()}</Button>)}
      {error && <Problem>{error}</Problem>}
    </div>
  );
}

/** In Build's review, over what is open. */
export function ReviewOfVersion() {
  const product = useApp((s) => s.product);
  const me = useAccount((s) => s.user?.id), current = useWorkspace((s) => s.current);
  // Not for readers, nor in someone else's public version.
  if (!product || !iMay('draft.read', { own: product.at.author.userId === me }) || (product.kind === 'published' && product.at.workspaceId !== current?.id)) return null;
  return product.kind === 'published' || product.at.submitted ? <Stored key={`${product.at.productId} ${product.at.version} ${product.kind}`} /> : null;
}
function Stored() {
  const product = useApp((s) => s.product)!, { at } = product;
  const { review, problem } = useReview(at.productId, at.version, product.kind === 'draft' ? product.at.submission?.at : '');
  const a = review?.artifact;
  // Published before there were any.
  if (review && !a) return <section aria-label="Review of this version" className="card flex flex-wrap items-center gap-3 px-4 py-3.5"><p className="min-w-0 flex-1 text-[12px] text-muted">Version {at.version} was published before DataPier made reviews.</p><PacketButtons /></section>;
  return (
    <section aria-label="Review of this version" className="card space-y-3 px-4 py-3.5">
      <div className="flex flex-wrap items-start gap-3"><div className="min-w-0 flex-1"><h2 className="text-[13px] font-semibold">Review of version {at.version}</h2><p className="mt-0.5 text-[12px] text-muted">Made by DataPier when it was submitted{product.kind === 'draft' ? `, by ${product.at.submission?.by.name ?? 'its maker'}` : ''}. Nobody can edit it.</p></div><PacketButtons /></div>
      {problem ? <Problem>{problem}</Problem> : !a ? <p role="status" className="text-[12px] text-muted">Loading…</p> : <>
        {product.kind === 'draft' && product.at.submission?.releaseNote && <Part title="What is new"><p className="whitespace-pre-wrap">{product.at.submission.releaseNote}</p></Part>}
        {review.signOff && <Part title="Sign-off"><SignOffLines signOff={review.signOff} /></Part>}
        <Part title="Pre-flight checks"><Preflight lines={a.preflight} /></Part>
        <Part title="Data">
          <p>{a.data.name}: {int(a.data.rows)} rows of {some(a.columns.length, 'column')}{a.data.totalRows ? `, the first of ${int(a.data.totalRows)}` : ''}{a.data.from && a.data.at && `. Read from ${FROM[a.data.from]} on ${day(a.data.at)}`}</p>
          <p className="mt-1 break-all text-[12px] text-muted">SHA-256 <span className="font-mono text-[11px]">{a.data.sha256}</span></p>
        </Part>
        {a.steps && <Part title="Rows at each step"><p>{int(a.steps.raw)} in the file{a.steps.silver !== undefined && `, ${int(a.steps.silver)} after cleaning`}, {int(a.steps.brief)} in the charts{a.steps.by.length > 0 && a.steps.brief < (a.steps.silver ?? a.steps.raw) && <span className="text-ink-2">. Left out by a confirmed definition: {a.steps.by.join(', ')}</span>}</p></Part>}
        <Part title={`Columns in it (${a.columns.length})`}><Columns list={a.columns} empty="None" /></Part>
        <Part title={a.leftOut ? `Columns left out (${a.leftOut.length})` : 'Columns left out'}><Columns list={a.leftOut ?? []} empty={a.leftOut ? 'None' : 'Not recorded: the draft was made before they were.'} /></Part>
        {a.since && <Part title={`Changes since version ${a.since.version}`}><Changed since={a.since} /></Part>}
        <Part title="Specs and their SQL"><Specs artifact={a} sql={review.sql} /></Part>
      </>}
    </section>
  );
}

// ---------- The maker, and the way back ----------

const Note = ({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (v: string) => void; placeholder: string }) => (
  <label className="mt-4 block text-[13px] font-medium">{label}<textarea value={value} maxLength={MAX_NOTE} rows={3} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className={cx(field, 'mt-1.5 h-20! py-2 font-normal')} /></label>
);

/** Says what is uploaded and who reads it before it is submitted, with what the checker will see first. */
export function SubmitDialog({ draft, onClose }: { draft: DraftVersion; onClose: () => void }) {
  const team = useWorkspace((s) => s.current?.name), rows = useApp((s) => s.profile?.rows ?? 0), open = useProducts((s) => s.lines.find((l) => l.id === draft.productId)?.public);
  const [note, setNote] = useState(draft.submission?.releaseNote ?? ''), [artifact, setArtifact] = useState<ReviewArtifact | null>(null), [found, setFound] = useState<FoundFlag[]>([]), [problem, setProblem] = useState('');
  const { busy, error, act } = useAct();
  useEffect(() => { reviewNow().then((r) => { setArtifact(r.artifact); setFound(r.flags); }, (e: Error) => setProblem(e.message)); }, []);
  const [{ columns }] = draft.metadata.datasets, left = artifact?.leftOut?.length ?? 0;
  return (
    <Dialog wide title={`Submit version ${draft.version} for review`} busy={busy} onClose={onClose} actions={<>
      <Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={busy || !artifact} onClick={() => void act(() => run('product.submit', { ...(note.trim() ? { releaseNote: note } : {}) })).then((ok) => ok && onClose())}>{busy ? 'Submitting…' : 'Submit for review'}</Button>
    </>}>
      <Note label={`What changed in v${draft.version} (optional)`} value={note} onChange={setNote} placeholder="Read by the Engineers, and kept with the version" />
      <h3 className="mt-4 text-[13px] font-medium">What the checker sees first</h3>
      {artifact ? <Preflight lines={artifact.preflight} /> : !problem && <p role="status" className="mt-1 text-[12px] text-muted">Looking the draft over in this browser…</p>}
      {artifact && !!found.length && <>
        <h3 className="mt-3 text-[13px] font-medium">Flags it will have</h3>
        <ul aria-label="Flags it will have" className="mt-1 divide-y divide-line text-[13px]">{found.map((f) => <li key={`${f.kind} ${f.item}`} className="flex gap-3 py-2"><span aria-label={f.severity === 'error' ? 'Error' : 'Warning'} className={cx('w-4 shrink-0', f.severity === 'error' ? 'text-bad' : 'text-warn')}>{f.severity === 'error' ? '✕' : '!'}</span><span className="min-w-0 flex-1 break-words">{f.title}<span className="block text-[12px] text-muted">{f.detail}{f.severity === 'error' && ' It keeps the version from being published until it is fixed or an Owner overrides it.'}</span></span></li>)}</ul>
      </>}
      {problem && <Problem>{problem}</Problem>}
      <div data-disclosure className="mt-3 space-y-1.5 border-t border-line pt-3 text-[13px] leading-[1.55] text-ink-2">
        {LOCAL ? <p>{DEMO ? 'This is the demo' : "This copy of DataPier isn't connected to Supabase"}, so nothing is uploaded.</p> : <>
          <p><b className="font-medium text-ink">Uploaded already:</b> {int(rows)} rows of {some(columns.length, 'column')} ({bytes(draft.snapshots[0].bytes)}), with the charts, text and questions{left ? `, and the names of the ${some(left, 'column')} you left out` : ''}.</p>
          <p><b className="font-medium text-ink">Uploaded now:</b> your note, and this review: names, titles, counts of rows, the flags above, and the SQL of each chart and question. The SQL can name a value you filter by. No rows are uploaded again.</p>
          <p><b className="font-medium text-ink">Who can read it:</b> you, and the Engineers and Owners of {team}. Once it is published, {open ? 'anyone who signs in and has the link' : `everyone in ${team}`} can read the data and the dashboard, but not this review.</p>
        </>}
      </div>
      {error && <Problem>{error}</Problem>}
    </Dialog>
  );
}

export function RequestChangesDialog({ draft, onClose }: { draft: DraftVersion; onClose: () => void }) {
  const [note, setNote] = useState(''), { busy, error, act } = useAct();
  return (
    <Dialog title="Request changes" busy={busy} onClose={onClose} actions={<>
      <Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={busy || !note.trim()} onClick={() => void act(() => run('product.requestChanges', { note })).then((ok) => ok && onClose())}>{busy ? 'Sending it back…' : 'Send it back'}</Button>
    </>}>
      <p className="mt-2 text-[13px] text-ink-2">The draft goes back to {draft.author.name}, with your note. They can change its charts, its words and its data right in the draft, or promote it again, and submit it again.</p>
      <Note label="What should change?" value={note} onChange={setNote} placeholder="Which chart, column or definition, and what is wrong with it. Read by who made the draft, and the Engineers" />
      {error && <Problem>{error}</Problem>}
    </Dialog>
  );
}
