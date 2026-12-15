import { useAgents } from '../app/agents';
import { useEffect, useMemo, useState } from 'react';
import { useApp, usePack, useTiles } from '../app/store';
import { run } from '../tools';
import { optionLabel } from '../core/brief';
import { describeForModel } from '../core/privacy';
import { query } from '../engine/duckdb';
import { getLastSent, onSent, trustOf, type SentLog } from '../llm/client';
import { buildSpec } from '../spec/buildSpec';
import { Button, Card, CheckBadge, StatusBadge, Tag } from './primitives';
import { int, money, pct } from './format';

/** What the numbers say, then what they rest on: the Checks and the definitions, those needing a look first. Which column plays which role is in Profile. */
export function SummaryPanel() {
  const brief = useApp((s) => s.history.present.brief);
  const version = useApp((s) => s.viewVersion);
  const checks = useApp((s) => s.checks);
  const pack = usePack();
  const tiles = useTiles();
  const sqlTiles = tiles.filter((t) => t.source.kind === 'sql');
  const { charts } = useMemo(() => buildSpec(pack, brief, tiles, 800), [pack, brief, tiles]);
  const summary = useMemo(() => pack.summary(brief), [pack, brief]);
  const [facts, setFacts] = useState<string[] | null>(null);

  useEffect(() => {
    let alive = true;
    void query(summary.sql, 'Summary panel')
      .then(([row]) => alive && setFacts(summary.sentences(row ?? {})))
      .catch((e) => alive && setFacts([`The summary could not be worked out: ${(e as Error).message}`]));
    return () => { alive = false; };
  }, [summary, version]);

  const fields = brief.order.map((id) => brief.fields[id]);
  const definitions = fields.filter((f) => f.kind !== 'role');
  const unsettled = fields.filter((f) => f.affectsNumbers && f.status !== 'confirmed');
  const columns = unsettled.filter((f) => f.kind === 'role').length;
  const failed = checks.filter((c) => c.status === 'failed');
  const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
  const care = [
    failed.length > 0 && `${many(failed.length, 'check')} failed`,
    unsettled.length > columns && `${many(unsettled.length - columns, 'definition')} not confirmed`,
  ].filter(Boolean).join(', ');

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <Card title="In short">
        <ul className="min-h-20 list-disc space-y-2 pl-5 text-[14px] leading-relaxed">
          {facts?.map((f) => <li key={f}>{f}</li>)}
        </ul>
        {(care || columns > 0) && (
          <p className="mt-3 border-t border-line pt-3 text-xs text-warn">
            Read with care: {care}{care && columns > 0 && ', '}
            {columns > 0 && <button className="cursor-pointer underline decoration-dotted underline-offset-2" onClick={() => void run('layout.openPanel', { panel: 'profile' })}>{many(columns, 'column match', 'column matches')} not confirmed</button>}.
          </p>
        )}
      </Card>
      <Card title="Checks" right={<span className="text-[11px] text-muted">Tools, no model. Passing is not proof.</span>}>
        {checks.length === 0 ? <p className="text-xs text-muted">Checks run when the dashboard is built.</p> : (
          <ul className="space-y-2">
            {[...failed, ...checks.filter((c) => c.status !== 'failed')].map((c) => (
              <li key={c.id} className="flex items-start gap-2 text-xs">
                <CheckBadge status={c.status} />
                <div><div className="font-medium">{c.label}</div>{c.detail && <div className="text-ink-2">{c.detail}</div>}</div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {definitions.length > 0 && (
        <Card title="What the numbers mean" right={<span className="text-[11px] text-muted">Change these in the Brief</span>}>
          <div className="overflow-x-auto">
            <table className="w-full text-xs [&_td]:py-2">
              <thead className="text-left text-muted">
                <tr><th className="py-1 font-medium">Field</th><th className="font-medium">Value</th><th className="font-medium">Status</th><th className="font-medium">Set by</th><th className="font-medium">Used by</th></tr>
              </thead>
              <tbody>
                {[...definitions.filter((f) => unsettled.includes(f)), ...definitions.filter((f) => !unsettled.includes(f))].map((f) => {
                  const users = charts.filter((c) => c.uses.includes(f.id)).map((c) => c.title);
                  return (
                    <tr key={f.id} className="border-t border-line align-top">
                      <td className="pr-2 font-medium">{f.label}</td>
                      <td className="pr-2">{optionLabel(f)}</td>
                      <td className="pr-2"><StatusBadge status={f.status} /></td>
                      <td className="pr-2 text-ink-2">{f.source === 'user' ? 'You' : f.source === 'model' ? 'Model' : f.source === 'rule' ? 'Rule' : '–'}{f.reason && f.source !== 'user' ? <div className="text-[11px] text-muted">{f.reason}</div> : null}</td>
                      <td className="text-ink-2">{users.join(', ') || '–'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      {sqlTiles.length > 0 && (
        <Card title="Outside the Brief" right={<span className="text-[11px] text-muted">SQL tiles: the definitions above don't cover them</span>}>
          <ul className="space-y-2 text-xs">
            {sqlTiles.map((t) => (
              <li key={t.id}><div className="flex items-center gap-2 font-medium"><CheckBadge status="nobrief" /> {t.patch.title ?? 'SQL tile'}</div><pre className="mt-1 overflow-x-auto rounded bg-faint p-2 font-mono text-[11px]">{t.source.kind === 'sql' ? t.source.sql : ''}</pre></li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

export function ProfilePanel() {
  const profile = useApp((s) => s.profile);
  const brief = useApp((s) => s.history.present.brief);
  if (!profile) return null;
  // The Brief's column fields: what each column is used as.
  const roles = brief.order.map((id) => brief.fields[id]).filter((f) => f.kind === 'role');
  const missing = roles.filter((f) => f.value == null);
  return (
    <Card title={`${profile.fileName}: ${profile.totalRows ? `first ${int(profile.rows)} of ${int(profile.totalRows)}` : int(profile.rows)} rows, ${profile.columns.length} columns`} right={<span className="text-[11px] text-muted">Change what a column is used as in the Brief</span>}>
      <table className="w-full text-xs tabular-nums [&_td]:py-2">
        <thead className="text-left text-muted"><tr><th className="py-1 font-medium">Column</th><th className="font-medium">Used as</th><th className="font-medium">Type</th><th className="font-medium">Null</th><th className="font-medium">Distinct</th><th className="font-medium">Range / top values</th></tr></thead>
        <tbody>
          {profile.columns.map((c) => (
            <tr key={c.name} className="border-t border-line align-top">
              <td className="pr-2 font-mono">{c.name}</td>
              <td className="pr-2">
                {roles.filter((f) => f.value === c.name).map((f) => (
                  <div key={f.id} className="flex flex-wrap items-center gap-1.5" title={f.reason}>{f.label} <StatusBadge status={f.status} /></div>
                ))}
              </td>
              <td className="pr-2 text-ink-2">{c.type}</td>
              <td className="pr-2">{c.nullPct.toFixed(1)}%</td>
              <td className="pr-2">{int(c.distinct)}</td>
              <td className="text-ink-2">{c.top ? c.top.slice(0, 5).map((t) => `${t.value} (${int(t.n)})`).join(', ') : `${c.min} … ${c.max}`}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {missing.length > 0 && <p className="mt-3 text-xs text-ink-2">No column set for: {missing.map((f) => f.label).join(', ')}. Choose one in the Brief.</p>}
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
  const agents = useAgents();
  const trust = trustOf(llm);
  const preview = profile ? describeForModel(profile, { trust, shareValues: llm.shareValues }) : '';
  return (
    <div className="space-y-4">
      <Card title="Where your data goes">
        <ul className="space-y-1.5 text-xs text-ink-2">
          <li>The file is read by DuckDB inside this tab. It is uploaded only if you make a share link: that stores a copy with Supabase, an online database service. Anyone with the link can open it until you delete the link, and the owner of this site can see it too.</li>
          <li>
            Model: <b className="text-ink">{llm.model || 'none'}</b> at <code className="rounded bg-wash px-1">{llm.baseUrl}</code>{' '}
            <Tag tone={trust === 'local' ? 'accent' : 'warn'}>{trust === 'local' ? 'Local' : 'Cloud'}</Tag>
          </li>
          <li>
            {trust === 'local'
              ? 'A local model sees column names, types, statistics and top values, and up to 20 rows of a query it runs.'
              : llm.shareValues
                ? 'You allowed this cloud model to see statistics and top values, and up to 20 rows of a query it runs.'
                : 'This cloud model sees column names and types, and counts of rows and missing or distinct values. It sees no values.'}
          </li>
          {agents.on && <li>AI agents: <b className="text-ink">{Object.values(agents.connected).join(', ') || 'none connected'}</b>. {agents.share ? 'You let them see values from your data, including rows their queries return.' : 'They see column names, types and counts, but no values.'} Most agents send what they see to a company’s servers.</li>}
        </ul>
      </Card>
      <Card title="What a model sees about this dataset"><pre className="overflow-x-auto whitespace-pre-wrap font-mono text-[11px] text-ink-2">{preview}</pre></Card>
      <Card title="Last message sent">
        {sent ? (
          <div className="space-y-2">
            <p className="text-[11px] text-muted">{new Date(sent.at).toLocaleTimeString()} · {sent.model} · {sent.trust}</p>
            {sent.messages.map((m, i) => (
              <div key={i}><div className="text-[11px] font-medium uppercase text-muted">{m.role}</div><pre className="overflow-x-auto whitespace-pre-wrap rounded bg-faint p-2 font-mono text-[11px]">{m.content}</pre></div>
            ))}
          </div>
        ) : <p className="text-xs text-muted">Nothing sent yet.</p>}
      </Card>
    </div>
  );
}
