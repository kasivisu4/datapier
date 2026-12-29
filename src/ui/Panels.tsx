import { useEffect, useState, type ReactNode } from 'react';
import { useAgents } from '../app/agents';
import { useApp, usePack } from '../app/store';
import { distinctWords } from '../core/distinct';
import { describeForModel } from '../core/privacy';
import { columnsFor, kindOf } from '../domain/shared';
import { getLastSent, onSent, trustOf, type SentLog } from '../llm/client';
import { PersonalNote, PiiBadge, usePersonal } from './Personal';
import { Card, Tag } from './primitives';
import { DefinitionRow } from './Review';
import { int } from './format';

/** Every column as it was read, then which of them the numbers use: the only place outside the definitions panel to change that. */
export function SchemaPanel() {
  const profile = useApp((s) => s.profile);
  const brief = useApp((s) => s.history.present.brief);
  const pack = usePack(), { here: personal } = usePersonal();
  if (!profile) return null;
  const roles = brief.order.map((id) => brief.fields[id]).filter((f) => f.kind === 'role');
  const options = (id: string) => columnsFor(pack.roles.find((r) => r.id === id)?.kind ?? 'any', profile.columns).map((c) => ({ id: c.name, label: c.name, detail: kindOf(c.type) })).map((o) => (personal.has(o.id) ? { ...o, label: `${o.label} (PII)` } : o)).sort((a, b) => Number(personal.has(a.id)) - Number(personal.has(b.id)));
  return (
    <div className="space-y-4">
      <Card title={`${profile.fileName}: ${profile.totalRows ? `first ${int(profile.rows)} of ${int(profile.totalRows)}` : int(profile.rows)} rows, ${profile.columns.length} columns`}>
        <PersonalNote className="mb-3" />
        <div className="overflow-x-auto">
          <table className="w-full text-xs tabular-nums [&_td]:py-2 [&_td]:pr-4 [&_th]:pr-4">
            <thead className="text-left text-muted"><tr><th className="py-1 font-medium">Column</th><th className="font-medium">Used as</th><th className="font-medium">Type</th><th className="text-right font-medium">Missing</th><th className="text-right font-medium">Distinct</th><th className="font-medium">Range or top values</th></tr></thead>
            <tbody>
              {profile.columns.map((c) => (
                <tr key={c.name} className="border-t border-line align-top">
                  <td className="font-mono">{c.name}{personal.has(c.name) && <PiiBadge why={personal.get(c.name)!} />}</td>
                  <td>{roles.filter((f) => f.value === c.name).map((f) => f.label).join(', ')}</td>
                  <td className="text-ink-2">{c.type}</td>
                  <td className="text-right">{c.nullPct.toFixed(1)}%</td>
                  <td className="text-right"><span title={c.approx ? 'An estimate: counting every one takes too long on this many rows' : undefined}>{distinctWords(c)}</span></td>
                  <td className="text-ink-2">{c.top ? c.top.slice(0, 5).map((t) => `${t.value} (${int(t.n)})`).join(', ') : `${c.min} … ${c.max}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      {roles.length > 0 && (
        <Card title="Columns the numbers use">
          <div className="grid gap-x-8 pt-1 md:grid-cols-2">{roles.map((f) => <DefinitionRow key={f.id} field={{ ...f, options: options(f.id) }} />)}</div>
        </Card>
      )}
    </div>
  );
}

/** Which model is connected, where it runs and what it sees. The address in the settings is only where one was looked for. */
export function ModelLines() {
  const llm = useApp((s) => s.llm), status = useApp((s) => s.llmStatus), trust = trustOf(llm);
  if (status !== 'ok' || !llm.model) return <li>Model: <b className="text-ink">{status === 'checking' ? 'looking for one…' : 'none connected'}</b></li>;
  return (
    <>
      <li>
        Model: <b className="text-ink">{llm.model}</b> at <code className="rounded bg-wash px-1">{llm.baseUrl}</code>{' '}
        <Tag tone={trust === 'local' ? 'accent' : 'warn'}>{trust === 'local' ? 'Local' : 'Cloud'}</Tag>
      </li>
      <li>
        {trust === 'local'
          ? 'A local model sees column names, types, statistics and top values, and up to 20 rows of a query it runs.'
          : llm.shareValues
            ? 'You allowed this cloud model to see statistics and top values, and up to 20 rows of a query it runs.'
            : 'This cloud model sees column names and types, and counts of rows and missing or distinct values. It sees no values.'}
      </li>
    </>
  );
}

/** `folded`: in the settings, what a model sees word for word is one click away. */
export function PrivacyPanel({ folded = false }: { folded?: boolean }) {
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
          <li>The file is read by DuckDB inside this tab. It is uploaded only if you promote it, with the columns you tick and for your workspace, save it to the workspace as a dataset, with all of it and for you and the Engineers, or make a share link, with all of it and for anyone who has the link. Each stores a copy with Supabase, an online database service, where the owner of this site can see it too.</li>
          <ModelLines />
          {agents.on && <li>AI agents: <b className="text-ink">{Object.values(agents.connected).join(', ') || 'none connected'}</b>. {agents.share ? 'You let them see values from your data, including rows their queries return.' : 'They see column names, types and counts, but no values.'} Most agents send what they see to a company’s servers.</li>}
        </ul>
      </Card>
      <Fold on={folded} title="What a model sees, word for word">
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
      </Fold>
    </div>
  );
}

const Fold = ({ on, title, children }: { on: boolean; title: string; children: ReactNode }) => (on
  ? <details className="group/fold"><summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 text-[13px] text-ink-2 hover:text-ink"><span aria-hidden className="transition-transform duration-150 group-open/fold:rotate-90">▸</span>{title}</summary><div className="mt-3 space-y-4">{children}</div></details>
  : <>{children}</>);
