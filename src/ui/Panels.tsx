import { useEffect, useMemo, useState } from 'react';
import { useApp, usePack, useTiles } from '../app/store';
import { optionLabel } from '../core/brief';
import { describeForModel } from '../core/privacy';
import { query } from '../engine/duckdb';
import { getLastSent, onSent, trustOf, type SentLog } from '../llm/client';
import { buildSpec } from '../spec/buildSpec';
import { Button, Card, CheckBadge, StatusBadge, Tag } from './primitives';
import { int, money, pct } from './format';

export function SummaryPanel() {
  const brief = useApp((s) => s.history.present.brief);
  const version = useApp((s) => s.viewVersion);
  const checks = useApp((s) => s.checks);
  const built = useApp((s) => s.built);
  const pack = usePack();
  const summary = useMemo(() => pack.summary(brief), [pack, brief]);
  const [facts, setFacts] = useState<string[] | null>(null);

  useEffect(() => {
    let alive = true;
    void query(summary.sql, 'Summary panel')
      .then(([row]) => alive && setFacts(summary.sentences(row ?? {})))
      .catch((e) => alive && setFacts([`The summary could not be worked out: ${(e as Error).message}`]));
    return () => { alive = false; };
  }, [summary, version]);

  if (!facts) return null;
  const assumed = brief.order.map((id) => brief.fields[id]).filter((f) => f.affectsNumbers && f.status !== 'confirmed');
  const failed = checks.filter((c) => c.status === 'failed');

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Card title="In short">
        <ul className="list-disc space-y-2 pl-5 text-[14px] leading-relaxed">
          {facts.map((f) => <li key={f}>{f}</li>)}
        </ul>
      </Card>
      <Card title="Read with care">
        {assumed.length === 0 && failed.length === 0 ? (
          <p className="text-xs text-ink-2">Every definition that changes these numbers is confirmed, and no Check failed. Checks passing does not prove the numbers are right.</p>
        ) : (
          <ul className="space-y-1.5 text-xs">
            {assumed.map((f) => <li key={f.id} className="flex items-center gap-2"><StatusBadge status={f.status} /> {f.label}: {optionLabel(f)}</li>)}
            {failed.map((c) => <li key={c.id} className="flex items-center gap-2"><CheckBadge status="failed" /> {c.label}. {c.detail}</li>)}
            {!built && <li className="text-muted">The dashboard has not been built yet.</li>}
          </ul>
        )}
      </Card>
    </div>
  );
}

export function TrustPanel() {
  const brief = useApp((s) => s.history.present.brief);
  const checks = useApp((s) => s.checks);
  const tiles = useTiles();
  const sqlTiles = tiles.filter((t) => t.source.kind === 'sql');
  const pack = usePack();
  const { charts } = useMemo(() => buildSpec(pack, brief, tiles, 800), [pack, brief, tiles]);
  return (
    <div className="space-y-4">
      <Card title="Brief fields">
        <table className="w-full text-xs">
          <thead className="text-left text-muted">
            <tr><th className="py-1 font-medium">Field</th><th className="font-medium">Value</th><th className="font-medium">Status</th><th className="font-medium">Set by</th><th className="font-medium">Used by</th></tr>
          </thead>
          <tbody>
            {brief.order.map((id) => {
              const f = brief.fields[id];
              const users = charts.filter((c) => c.uses.includes(id)).map((c) => c.title);
              return (
                <tr key={id} className="border-t border-line align-top">
                  <td className="py-1.5 pr-2 font-medium">{f.label}</td>
                  <td className="pr-2">{optionLabel(f)}</td>
                  <td className="pr-2"><StatusBadge status={f.status} /></td>
                  <td className="pr-2 text-ink-2">{f.source === 'user' ? 'You' : f.source === 'model' ? 'Model' : f.source === 'rule' ? 'Rule' : '–'}{f.reason && f.source !== 'user' ? <div className="text-[11px] text-muted">{f.reason}</div> : null}</td>
                  <td className="text-ink-2">{users.join(', ') || '–'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
      <Card title="Checks" right={<span className="text-[11px] text-muted">Tools, no model. Passing is not proof.</span>}>
        {checks.length === 0 ? <p className="text-xs text-muted">Checks run when the dashboard is built.</p> : (
          <ul className="space-y-2">
            {checks.map((c) => (
              <li key={c.id} className="flex items-start gap-2 text-xs">
                <CheckBadge status={c.status} />
                <div><div className="font-medium">{c.label}</div>{c.detail && <div className="text-ink-2">{c.detail}</div>}</div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title="Outside the Brief">
        {sqlTiles.length === 0 ? <p className="text-xs text-muted">Nothing. SQL tiles you pin from the SQL explorer appear here.</p> : (
          <ul className="space-y-2 text-xs">
            {sqlTiles.map((t) => (
              <li key={t.id}><div className="flex items-center gap-2 font-medium"><CheckBadge status="nobrief" /> {t.patch.title ?? 'SQL tile'}</div><pre className="mt-1 overflow-x-auto rounded bg-[#f6f5f1] p-2 font-mono text-[11px]">{t.source.kind === 'sql' ? t.source.sql : ''}</pre></li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

export function SpecPanel() {
  const brief = useApp((s) => s.history.present.brief);
  const tiles = useTiles();
  const pack = usePack();
  const { spec } = useMemo(() => buildSpec(pack, brief, tiles, 900), [pack, brief, tiles]);
  const text = JSON.stringify(spec, null, 2);
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    Object.assign(document.createElement('a'), { href: url, download: 'datapier-dashboard.mosaic.json' }).click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <p className="flex-1 text-xs text-ink-2">
          Generated from the Brief and the Layout every time either changes. You can export and edit it, but edits never flow back into the Brief, and an edited spec is no longer covered by it. Charts read the <code className="rounded bg-[#f0efea] px-1">{pack.viewName}</code> view, which the Brief compiles to SQL.
        </p>
        <Button size="sm" onClick={download}>Export JSON</Button>
      </div>
      <pre className="overflow-auto rounded-lg border border-line bg-panel p-4 font-mono text-[11.5px] leading-relaxed">{text}</pre>
    </div>
  );
}

export function ProfilePanel() {
  const profile = useApp((s) => s.profile);
  if (!profile) return null;
  return (
    <Card title={`${profile.fileName}: ${int(profile.rows)} rows, ${profile.columns.length} columns`} right={<span className="text-[11px] text-muted">Profiled by a Tool, no model</span>}>
      <table className="w-full text-xs tabular-nums">
        <thead className="text-left text-muted"><tr><th className="py-1 font-medium">Column</th><th className="font-medium">Type</th><th className="font-medium">Null</th><th className="font-medium">Distinct</th><th className="font-medium">Range / top values</th></tr></thead>
        <tbody>
          {profile.columns.map((c) => (
            <tr key={c.name} className="border-t border-line align-top">
              <td className="py-1.5 pr-2 font-mono">{c.name}</td>
              <td className="pr-2 text-ink-2">{c.type}</td>
              <td className="pr-2">{c.nullPct.toFixed(1)}%</td>
              <td className="pr-2">{int(c.distinct)}</td>
              <td className="text-ink-2">{c.top ? c.top.slice(0, 5).map((t) => `${t.value} (${int(t.n)})`).join(', ') : `${c.min} … ${c.max}`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

export function PrivacyPanel() {
  const llm = useApp((s) => s.llm);
  const profile = useApp((s) => s.profile);
  const [sent, setSent] = useState<SentLog | null>(getLastSent());
  useEffect(() => {
    const off = onSent(setSent);
    return () => void off();
  }, []);
  const trust = trustOf(llm);
  const preview = profile ? describeForModel(profile, { trust, shareValues: llm.shareValues }) : '';
  return (
    <div className="space-y-4">
      <Card title="Where your data goes">
        <ul className="space-y-1.5 text-xs text-ink-2">
          <li>The file is read by DuckDB inside this tab. It is never uploaded.</li>
          <li>
            Model: <b className="text-ink">{llm.model || 'none'}</b> at <code className="rounded bg-[#f0efea] px-1">{llm.baseUrl}</code>{' '}
            <Tag tone={trust === 'local' ? 'accent' : 'warn'}>{trust === 'local' ? 'Local' : 'Cloud'}</Tag>
          </li>
          <li>
            {trust === 'local'
              ? 'A local model sees column names, types, statistics and top values. Rows are never sent.'
              : llm.shareValues
                ? 'You allowed this cloud model to see statistics and top values. Rows are never sent.'
                : 'This cloud model sees column names and types only.'}
          </li>
          <li>Query results stay in the browser. The model writes SQL; it does not read the answers.</li>
        </ul>
      </Card>
      <Card title="What a model sees about this dataset"><pre className="overflow-x-auto whitespace-pre-wrap font-mono text-[11px] text-ink-2">{preview}</pre></Card>
      <Card title="Last message sent">
        {sent ? (
          <div className="space-y-2">
            <p className="text-[11px] text-muted">{new Date(sent.at).toLocaleTimeString()} · {sent.model} · {sent.trust}</p>
            {sent.messages.map((m, i) => (
              <div key={i}><div className="text-[11px] font-medium uppercase text-muted">{m.role}</div><pre className="overflow-x-auto whitespace-pre-wrap rounded bg-[#f6f5f1] p-2 font-mono text-[11px]">{m.content}</pre></div>
            ))}
          </div>
        ) : <p className="text-xs text-muted">Nothing sent yet.</p>}
      </Card>
    </div>
  );
}
