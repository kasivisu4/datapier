// Build's first tab: is this data ready to stand behind? The dataset and what it feeds, the rows kept, what each
// number means, and what needs a look. They share a page because each explains the others.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useApp, usePack, useTiles } from '../app/store';
import { run } from '../tools';
import { isBlock } from '../core/layout';
import { optionLabel } from '../core/brief';
import { checksOf } from '../core/dataChecks';
import { leftOutSql, quoteIdent } from '../core/pack';
import type { BriefField } from '../core/types';
import { query } from '../engine/duckdb';
import { isChecked } from '../app/products';
import { assumedWords, isAssumed } from '../core/brief';
import { CheckIt, DraftChecks, useChecks } from './Checking';
import { ReviewOfVersion } from './VersionReview';
import { Button, cx } from './primitives';
import { int } from './format';

/** Put a query in the SQL tab and run it there. */
async function openInSql(sql: string) {
  await run('sql.setText', { sql });
  await run('layout.openPanel', { panel: 'sql' });
  await run('sql.run', { sql });
}

/** What a person should look at before anyone relies on the numbers: Checks that failed or warn, and charts the definitions don't cover. */
export function useFlags() {
  const checks = useApp((s) => s.checks);
  const brief = useApp((s) => s.history.present.brief);
  const profile = useApp((s) => s.profile);
  const pack = usePack();
  const tiles = useTiles();
  return useMemo(() => {
    const sqlOf = new Map(checksOf(pack, brief, profile).map((c) => [c.id, c.rows?.sql ?? c.sql]));
    return [
      ...(['failed', 'warning'] as const).flatMap((status) => checks.filter((c) => c.status === status).map((c) => ({ id: c.id, status, from: status === 'failed' ? 'Failed check' : 'Worth a look', label: c.label, detail: c.detail, examples: c.examples, sql: sqlOf.get(c.id) }))),
      ...tiles.flatMap((t) => (t.source.kind === 'sql' ? [{ id: t.id, status: null, examples: undefined, from: 'Outside the Brief', label: t.patch.title ?? 'SQL tile', detail: "The definitions don't cover this chart.", sql: t.source.sql }] : [])),
    ];
  }, [checks, tiles, pack, brief, profile]);
}

export const countFlags = (flags: ReturnType<typeof useFlags>) => ({ failed: flags.filter((f) => f.status === 'failed').length, warned: flags.filter((f) => f.status === 'warning').length });

export function ReviewPanel() {
  const checks = useApp((s) => s.checks);
  const profile = useApp((s) => s.profile);
  const brief = useApp((s) => s.history.present.brief);
  const tiles = useTiles();
  const flags = useFlags();
  const checking = useChecks(), product = useApp((s) => s.product);
  if (!profile) return null;
  const charts = tiles.filter((t) => !isBlock(t)).length;
  const { failed, warned } = countFlags(flags);
  const passed = checks.filter((c) => c.status === 'passed');
  const fields = brief.order.map((id) => brief.fields[id]);
  const definitions = fields.filter((f) => f.kind !== 'role');
  const assumed = fields.filter((f) => isAssumed(f, isChecked(product, f.id))), columns = assumed.filter((f) => f.kind === 'role').length;
  const waiting = checking ? fields.filter((f) => f.value !== null && !isChecked(product, f.id)).length : 0;

  return (
    <div className="space-y-4">
      {product?.kind === 'published' && <p data-read-only className="text-[13px] text-ink-2">Version {product.at.version} is published, so nothing here can be changed. To correct it, click <b className="font-medium text-ink">Edit in a new version</b>.</p>}
      <ReviewOfVersion />
      <section aria-label="Datasets" className="card flex items-center gap-6 px-4 py-3 max-sm:flex-col max-sm:items-stretch max-sm:gap-3">
        <div className="w-40 shrink-0">
          <h2 className="text-[13px] font-semibold">Datasets</h2>
          <p className="mt-0.5 text-[12px] text-muted">1 main</p>
        </div>
        <div className="flex min-w-0 max-w-[520px] flex-1 items-start justify-between gap-4 rounded-lg border border-ink px-4 py-2.5">
          <div className="min-w-0">
            <p className="truncate text-[13px] font-medium">{profile.fileName} · main</p>
            <p className="mt-0.5 text-[12px] text-muted">Feeds {charts === 1 ? 'the only chart' : `all ${charts} charts`}{profile.totalRows ? ` · only the first ${int(profile.rows)} of ${int(profile.totalRows)} rows` : ''}</p>
          </div>
          {checks.length > 0 && <CheckState failed={failed} warned={warned} />}
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <RowsKept />
        <Section title="2. Definitions">
          <div className="[&>div:first-child]:border-t-0 [&>div:first-child]:pt-0">{definitions.map((f) => <DefinitionRow key={f.id} field={f} />)}</div>
          <p className={cx('text-[12px] text-muted', definitions.length > 0 && 'border-t border-line pt-3')}>
            <span data-assumed>{assumed.length ? `${assumedWords(assumed.length)}${columns ? `, ${columns === assumed.length ? '' : `${columns} of them `}${columns === 1 ? 'a column match' : 'column matches'}` : ''}. ` : 'Nothing is assumed. '}</span>{waiting > 0 && `${waiting} still to check. `}
            <button className="cursor-pointer text-ink underline decoration-edge underline-offset-2 hover:decoration-ink" onClick={() => void run('layout.openPanel', { panel: 'profile' })}>Open Schema</button>
          </p>
        </Section>
      </div>

      <Section title="3. Flags">
        {!checks.length ? <p className="text-[12px] text-muted">Checks run when the dashboard is built.</p> : !flags.length && <p className="text-[12px] text-muted">Nothing to look at. Passing is not proof.</p>}
        {flags.length > 0 && (
          <ul className="space-y-2">
            {flags.map((f) => (
              <li key={f.id} className={cx('flex items-center gap-4 rounded-lg border border-l-4 border-line px-3 py-2 max-sm:flex-wrap max-sm:gap-y-1', f.status === 'failed' ? 'border-l-bad!' : 'border-l-warn!')}>
                <span className="w-40 shrink-0 text-[12px] text-muted max-sm:w-full">{f.from}</span>
                <p className="min-w-0 flex-1 text-[13px]">{f.label}{f.detail && <span className="block text-[12px] text-muted">{f.detail}</span>}{f.examples && <span data-examples className="block break-words text-[12px] text-ink-2">For example: {f.examples}</span>}</p>
                {f.sql && <Button size="sm" onClick={() => void openInSql(f.sql!)}>Open in SQL</Button>}
              </li>
            ))}
          </ul>
        )}
        {passed.length > 0 && (
          <details className="mt-3">
            <summary className="inline-block cursor-pointer list-none text-[12px] text-muted hover:text-ink"><span className="text-good">✓</span> {passed.length} {passed.length === 1 ? 'check' : 'checks'} passed <span aria-hidden>▾</span></summary>
            <ul className="mt-2 space-y-1.5 text-[12px]">
              {passed.map((c) => <li key={c.id}>{c.label}{c.detail && <span className="text-muted"> · {c.detail}</span>}</li>)}
            </ul>
          </details>
        )}
      </Section>
      <DraftChecks />
    </div>
  );
}

export const warnedWords = (n: number) => `${n} ${n === 1 ? 'warning' : 'warnings'}`;
export function CheckState({ failed, warned }: { failed: number; warned: number }) {
  return failed
    ? <span className="shrink-0 text-[12px] font-medium text-bad">{failed} failed {failed === 1 ? 'check' : 'checks'}</span>
    : warned ? <span className="shrink-0 text-[12px] font-medium text-warn">{warnedWords(warned)}</span>
    : <span className="shrink-0 text-[12px] font-medium text-good">✓ Checks passed</span>;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section aria-label={title} className="card px-4 py-3.5"><h2 className="mb-3 text-[13px] font-semibold">{title}</h2>{children}</section>;
}

/** The file's rows beside the rows the charts use, and which definition leaves the others out. */
function RowsKept() {
  const pack = usePack();
  const profile = useApp((s) => s.profile)!;
  const brief = useApp((s) => s.history.present.brief);
  const version = useApp((s) => s.viewVersion);
  const [kept, setKept] = useState<number | null>(null);
  const [failed, setFailed] = useState('');
  useEffect(() => {
    let alive = true;
    void query(`SELECT count(*) AS n FROM ${quoteIdent(pack.viewName)}`, 'Count the rows the charts use')
      .then(([r]) => { if (alive) { setKept(Number(r?.n ?? 0)); setFailed(''); } })
      .catch((e: Error) => alive && setFailed(e.message));
    return () => { alive = false; };
  }, [pack, version]);
  const raw = profile.rows, out = kept == null ? 0 : raw - kept;
  const share = raw ? (out / raw) * 100 : 0;
  const by = pack.viewFilters.map((id) => brief.fields[id]).filter(Boolean);
  const bars = [{ label: 'In the file', n: raw }, { label: 'In the charts', n: kept }];
  return (
    <Section title="1. Rows kept at each step">
      <dl className="space-y-3 text-[13px]">
        {bars.map((b) => (
          <div key={b.label} className="flex items-center gap-3">
            <dt className="w-24 shrink-0">{b.label}</dt>
            <span aria-hidden className="h-5 min-w-0 flex-1"><span className="block h-full rounded bg-edge" style={{ width: `${b.n == null || !raw ? 0 : (b.n / raw) * 100}%` }} /></span>
            <dd className="w-20 shrink-0 text-right tabular-nums">{b.n == null ? '…' : int(b.n)}</dd>
          </div>
        ))}
      </dl>
      {failed ? <p role="alert" className="mt-4 text-[12px] text-bad">The rows could not be counted: {failed}</p> : kept != null && (
        <div className="mt-4 text-[12px]">
          {out <= 0 ? <p className="text-muted">Every row is used.</p> : by.length
            ? <p className="text-ink-2">{int(out)} rows left out ({share.toFixed(1)}%) by “{by.map((f) => f.label).join('”, “')}”</p>
            : <p className="text-warn">{int(out)} rows left out ({share.toFixed(1)}%), no definition explains it</p>}
          {out > 0 && !profile.live && <button className="mt-1.5 cursor-pointer font-medium text-ink underline decoration-edge underline-offset-2 hover:decoration-ink" onClick={() => void openInSql(leftOutSql(pack.viewName, profile.columns.map((c) => c.name)))}>Show the rows left out</button>}
        </div>
      )}
    </Section>
  );
}

/** A definition or a column match: what it is, the choice, where the choice came from, and Confirm while it is only assumed. In a published version it is only read. */
export function DefinitionRow({ field: f }: { field: BriefField }) {
  const checks = useChecks(), published = useApp((s) => s.product?.kind === 'published'), checked = useApp((s) => isChecked(s.product, f.id));
  const from = f.source === 'model' ? 'Model' : f.source === 'rule' ? 'Rule' : 'You';
  return (
    <div className="flex items-start gap-3 border-t border-line py-2.5">
      <div className="min-w-0 flex-1">
        <p className="text-[13px]">{f.label}</p>
        {published ? <p className="mt-0.5 py-0.5 text-[12px] text-muted">{f.value == null ? 'Not set' : optionLabel(f)}</p> : <select
          aria-label={f.label} value={f.value ?? ''} title={f.reason && f.status !== 'confirmed' ? `${from}: ${f.reason}` : optionLabel(f)}
          onChange={(e) => void run('brief.set', { field: f.id, value: e.target.value })}
          className="-ml-1 mt-0.5 max-w-full cursor-pointer truncate rounded border border-transparent [field-sizing:content] bg-transparent py-0.5 text-[12px] text-muted hover:border-line hover:text-ink"
        >
          {f.value == null && <option value="">Not set</option>}
          {f.options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>}
        {f.note && <p className="mt-1 text-[12px] text-warn">{f.note}</p>}
      </div>
      {published ? <span data-state className={cx('flex h-7 items-center text-[12px]', checked || f.status === 'confirmed' ? 'text-good' : 'text-muted')}>{checked ? '✓ Checked' : f.status === 'confirmed' ? '✓ Confirmed' : f.value == null ? 'Not set' : 'Assumed'}</span>
        : checks ? <CheckIt kind="definition" item={f.id} label={f.label} /> : f.status === 'assumed' ? <Button size="sm" aria-label={`Confirm ${f.label}`} onClick={() => void run('brief.confirm', { field: f.id })}>Confirm</Button>
        : <span className={cx('flex h-7 items-center text-[12px]', f.status === 'confirmed' ? 'text-good' : 'text-muted')}>{f.status === 'confirmed' ? '✓ Confirmed' : 'Not set'}</span>}
    </div>
  );
}
