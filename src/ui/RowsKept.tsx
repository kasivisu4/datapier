// The rows at each step: in the file, after the cleaning query when there is one, and in the charts. What goes at each
// step, why, and the rows themselves a click away, in this browser.
import { useEffect, useState } from 'react';
import { countSteps, useLast } from '../app/products';
import { useApp, usePack } from '../app/store';
import { dropped, share, type Steps } from '../core/flags';
import { leftOutSql, SILVER_VIEW, sourceOf } from '../core/pack';
import { MAX_SILVER } from '../core/silver';
import { run } from '../tools';
import { Fold } from './Fold';
import { int } from './format';
import { openInSql } from './openInSql';
import { Button } from './primitives';
import { Problem, useAct } from './Welcome';

const START = 'SELECT *\nFROM raw\nWHERE ';

/** The rows at each step, counted again when the definitions or the data change. */
export function useSteps(): { steps: Steps | null; failed: string } {
  const pack = usePack(), brief = useApp((s) => s.history.present.brief), version = useApp((s) => s.viewVersion), product = useApp((s) => s.product), last = useLast((s) => s.last);
  // A changed definition rebuilds the view a moment later, and only then is there anything new to count. Confirming one changes just the words.
  const agreed = pack.viewFilters.map((id) => brief.fields[id]?.status).join();
  const [steps, setSteps] = useState<Steps | null>(null), [failed, setFailed] = useState('');
  useEffect(() => {
    let alive = true;
    countSteps(last).then((s) => { if (alive) { setSteps(s); setFailed(''); } }, (e: Error) => { if (alive) setFailed(e.message); });
    return () => { alive = false; };
  }, [pack, version, agreed, product, last]);
  return { steps, failed };
}

export function RowsKept({ steps, failed, open, onOpen }: ReturnType<typeof useSteps> & { open?: boolean; onOpen: (open: boolean) => void }) {
  const pack = usePack(), profile = useApp((s) => s.profile)!, brief = useApp((s) => s.history.present.brief), product = useApp((s) => s.product);
  const raw = profile.rows, d = steps && dropped(steps), columns = profile.columns.map((c) => c.name);
  const bars = [{ label: 'In the file', n: raw }, ...(brief.silver ? [{ label: 'After cleaning', n: steps?.silver ?? null }] : []), { label: 'In the charts', n: steps?.brief ?? null }];
  const most = Math.max(raw, steps?.silver ?? 0, steps?.brief ?? 0);
  const show = (sql: string, label: string) => !profile.live && <button aria-label={label} className="cursor-pointer whitespace-nowrap font-medium text-ink underline decoration-edge underline-offset-2 hover:decoration-ink" onClick={() => void openInSql(sql)}>Show the rows left out</button>;
  const gone = d ? d.byCleaning + d.byBrief : 0;
  return (
    <Fold id="rows-kept" label="Rows kept at each step" tone={failed ? 'bad' : d && (d.byCleaning || d.added || (d.byBrief && !d.explained)) ? 'warn' : undefined} says={failed ? "Couldn't be counted" : !steps || !d ? 'Counting…' : [`${int(steps.brief)} of ${int(raw)}`, gone && `${int(gone)} left out`, d.added && `${int(d.added)} more than the file has`].filter(Boolean).join(' · ')} at={!!failed || !!(d && (d.added || d.byCleaning || d.byBrief))} open={open} onOpen={onOpen}>
      <dl className="max-w-2xl space-y-3 text-[13px]">
        {bars.map((b) => (
          <div key={b.label} data-step={b.label} className="flex items-center gap-3">
            <dt className="w-24 shrink-0">{b.label}</dt>
            <span aria-hidden className="h-5 min-w-0 flex-1"><span className="block h-full rounded bg-edge" style={{ width: `${b.n == null || !most ? 0 : (b.n / most) * 100}%` }} /></span>
            <dd className="w-20 shrink-0 text-right tabular-nums">{b.n == null ? '…' : int(b.n)}</dd>
          </div>
        ))}
      </dl>
      {failed ? <p role="alert" className="mt-4 text-[12px] text-bad">The rows could not be counted: {failed}</p> : steps && d && (
        <div className="mt-4 space-y-1.5 text-[12px]">
          {d.byCleaning > 0 && <p className="text-warn">{int(d.byCleaning)} rows left out ({share(d.byCleaning, raw)}) by the cleaning query{' '}{show(leftOutSql(SILVER_VIEW, columns), 'Show the rows the cleaning query leaves out')}</p>}
          {d.added > 0 && <p className="text-warn">{int(d.added)} rows more than the file has ({share(d.added, raw)}): the cleaning query repeats some</p>}
          {!d.byCleaning && !d.added && brief.silver && <p className="text-muted">The cleaning query keeps as many rows as the file has.</p>}
          {d.byBrief > 0 ? <p className={d.explained || !product ? 'text-ink-2' : 'text-warn'}>{int(d.byBrief)} rows left out ({share(d.byBrief, raw)}){steps.filters.length ? ` by “${steps.filters.map((f) => f.label).join('”, “')}”${d.explained ? '' : ', which nobody has confirmed'}` : ', no definition explains it'}{' '}{show(leftOutSql(pack.viewName, columns, sourceOf(brief)), 'Show the rows the definitions leave out')}</p>
            : !brief.silver && <p className="text-muted">Every row is used.</p>}
        </div>
      )}
      {!profile.live && <Cleaning published={product?.kind === 'published'} />}
    </Fold>
  );
}

function Cleaning({ published }: { published: boolean }) {
  const silver = useApp((s) => s.history.present.brief.silver), [text, setText] = useState<string | null>(null), { busy, error, act } = useAct();
  if (published && !silver) return null;
  const save = () => act(() => run('brief.clean', { sql: text!.trim() })).then((ok) => { if (ok) setText(null); });
  if (text === null) return (
    <div className="mt-4 border-t border-line pt-3 text-[12px]">
      {silver && <pre aria-label="The cleaning query" className="mb-2 max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-wash px-2.5 py-2 font-mono text-[12px]">{silver}</pre>}
      {!published && <div className="flex flex-wrap gap-2"><Button size="sm" onClick={() => setText(silver ?? START)}>{silver ? 'Change it' : 'Add a cleaning query'}</Button>{silver && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act(() => run('brief.clean', {}))}>Take it away</Button>}</div>}
      {error && <Problem>{error}</Problem>}
    </div>
  );
  return (
    <form className="mt-4 border-t border-line pt-3 text-[12px]" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <label className="block font-medium">Cleaning query<textarea autoFocus spellCheck={false} rows={5} maxLength={MAX_SILVER} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); if (text.trim() && !busy) void save(); } }} className="mt-1 w-full rounded-md border border-edge bg-transparent px-2.5 py-2 font-mono text-[12px] font-normal focus:border-select focus:outline-none" /></label>
      <p className="mt-1 text-muted">It reads <code className="font-mono">raw</code>, the file, and gives back the same columns. The definitions, charts and checks then read what it gives.</p>
      {error && <Problem>{error}</Problem>}
      <div className="mt-2 flex gap-2"><Button size="sm" type="submit" variant="primary" disabled={busy || !text.trim()}>{busy ? 'Running it…' : 'Use it'}</Button><Button size="sm" type="button" variant="ghost" disabled={busy} onClick={() => setText(null)}>Cancel</Button></div>
    </form>
  );
}
