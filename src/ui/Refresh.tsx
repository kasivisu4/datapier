// One-click refresh on screen: the dialog that says what will be read, and what the refresh found over the new draft.
import { useEffect, useState } from 'react';
import { useProducts } from '../app/products';
import { askRefresh, sourceOfVersion, useRefresh, type RefreshSource } from '../app/refresh';
import { useApp } from '../app/store';
import { stores } from '../app/workspace';
import { run } from '../tools';
import { Dialog } from './Dialog';
import { int } from './format';
import { Button, cx } from './primitives';
import { Changed } from './VersionReview';
import { ACCEPTED_FILES } from '../core/dataFormat';
import { Problem, useAct } from './Welcome';

/** @guide products 45 Refresh
 * When next month's data arrives, an Engineer opens the published version and clicks [[Refresh data…]].
 *
 * - Data that came from a link or ClickHouse can be read again with [[Read it again]]. The dialog shows the address and the query first, and ClickHouse uses your own sign-in.
 * - For any data, choose the new file, or drop it on the dialog.
 *
 * DataPier makes a draft of the next version with the same charts, questions and definitions, and only the columns the last version had. It then checks it: the fixed checks, the data contract and every reviewed question. **What the refresh found** in [[Build]] sets the rows and the results beside the version readers have. A column that is gone, or changed kind, stops the refresh and nothing is stored. A broken contract is an error under [Flags](products#flags).
 *
 * A refresh never publishes. Submit and publish the draft as any other.
 */
export function RefreshDialog() {
  const id = useRefresh((s) => s.open);
  return id ? <Open key={id} id={id} /> : null;
}

function Open({ id }: { id: string }) {
  const file = useRefresh((s) => s.file), progress = useRefresh((s) => s.progress), title = useProducts((s) => s.lines.find((l) => l.id === id)?.title ?? 'Data Product');
  const [source, setSource] = useState<RefreshSource | null | undefined>(undefined), [problem, setProblem] = useState('');
  const { busy, error, act } = useAct();
  useEffect(() => { stores().metadata.getPublished(id).then((v) => setSource(sourceOfVersion(v)), (e: Error) => { setSource(null); setProblem(e.message); }); }, [id]);
  const go = (from: 'source' | 'file') => void act(() => run('product.refresh', { product: id, from })).then((ok) => ok && askRefresh(null));
  const choose = (f: File | undefined) => f && useRefresh.setState({ file: f });
  return (
    <Dialog title={`Refresh “${title}”`} busy={busy} onClose={() => askRefresh(null)} actions={<>
      <Button variant="ghost" disabled={busy} onClick={() => askRefresh(null)}>Cancel</Button>
      <Button variant="primary" disabled={busy || !file} onClick={() => go('file')}>Refresh from the file</Button>
    </>}>
      <p className="mt-2 text-[13px] text-ink-2">Makes a draft of the next version and checks it. Readers see no change until it is published.</p>
      {source && <div data-source className="mt-3 rounded-lg border border-line px-3 py-2.5 text-[13px]">
        <p className="font-medium">Where it came from</p>
        <p className="mt-1 break-all font-mono text-[12px]">{source.address}</p>
        {source.from === 'clickhouse' && <pre className="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-wash px-2.5 py-2 font-mono text-[12px]">{source.query}</pre>}
        <p className="mt-1.5 text-[12px] text-muted">{source.from === 'clickhouse' ? 'This query runs read-only, with your own sign-in. Read it first.' : 'Your browser downloads this address.'}</p>
        <Button size="sm" variant="primary" className="mt-2" disabled={busy} onClick={() => go('source')}>Read it again</Button>
      </div>}
      <label data-drop onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); if (!busy) choose(e.dataTransfer.files[0]); }}
        className="mt-3 block cursor-pointer rounded-lg border border-dashed border-edge px-3 py-4 text-center text-[13px] hover:bg-wash">
        {file ? <b className="font-medium">{file.name}</b> : 'Drop the new file here, or click to choose it'}
        <input type="file" accept={ACCEPTED_FILES} aria-label="New data file" className="sr-only" disabled={busy} onChange={(e) => choose(e.target.files?.[0])} />
      </label>
      {busy && <p role="status" className="mt-2 text-[12px] text-muted">{progress || 'Starting…'}</p>}
      {problem && <Problem>{problem}</Problem>}
      {error && <Problem>{error}</Problem>}
    </Dialog>
  );
}

const Row = ({ label, then, now }: { label: string; then?: number; now?: number }) => (now === undefined ? null : (
  <tr><th scope="row" className="py-1 pr-4 text-left font-normal text-ink-2">{label}</th><td className="py-1 pr-4 text-right tabular-nums">{then === undefined ? '—' : int(then)}</td><td className="py-1 text-right font-medium tabular-nums">{int(now)}</td></tr>
));

/** Over the draft a refresh made: what it found, beside what readers have. */
export function Refreshed() {
  const product = useApp((s) => s.product), r = useRefresh((s) => s.report);
  if (!r || product?.kind !== 'draft' || product.at.productId !== r.product || product.at.snapshots[0].sha256 !== r.sha256) return null;
  const lines: [boolean, string][] = [
    r.contract === null ? [true, 'No data contract to check'] : [!r.contract, r.contract ? `Data contract: ${r.contract} ${r.contract === 1 ? 'break' : 'breaks'}` : 'Data contract kept'],
    r.questions.ran ? [!r.questions.failed, r.questions.failed ? `${r.questions.failed} of ${r.questions.ran} reviewed questions no longer work` : `All ${r.questions.ran} reviewed ${r.questions.ran === 1 ? 'question' : 'questions'} ran`] : [true, 'No reviewed questions to run'],
    [!r.checks.failed, r.checks.failed || r.checks.warned ? `Checks of the data: ${r.checks.failed} failed, ${r.checks.warned} to look at` : 'Checks of the data passed'],
  ];
  return (
    <section aria-label="What the refresh found" className="card space-y-3 px-4 py-3.5">
      <div><h2 className="text-[13px] font-semibold">What the refresh found</h2><p className="mt-0.5 text-[12px] text-muted">{r.blocking ? `${r.blocking} ${r.blocking === 1 ? 'error keeps' : 'errors keep'} version ${r.version} from being published. See Flags.` : `Nothing here keeps version ${r.version} from being published.`}</p></div>
      <table className="text-[13px]"><thead><tr className="text-[12px] text-muted"><th /><th className="pr-4 text-right font-normal">Version {r.last.version}</th><th className="text-right font-normal">Draft</th></tr></thead>
        <tbody><Row label="Rows in the data" then={r.last.rows} now={r.rows} /><Row label="Rows in the charts" then={r.last.inCharts} now={r.inCharts} /></tbody></table>
      <ul className="text-[13px]">{lines.map(([ok, words]) => <li key={words} className="flex gap-3 py-0.5"><span aria-hidden className={cx('w-4 shrink-0', ok ? 'text-good' : 'text-bad')}>{ok ? '✓' : '✕'}</span>{words}</li>)}</ul>
      {r.since && <div className="border-t border-line pt-3 text-[13px]"><h3 className="text-[12px] font-medium text-ink-2">Changes since version {r.since.version}</h3><div className="mt-1.5"><Changed since={r.since} /></div></div>}
    </section>
  );
}
