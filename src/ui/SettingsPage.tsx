// Everything that isn't used every minute, on a page of its own: the model, the data, privacy, how it looks, agents.
// Its sections are SETTINGS in core/workspaces.ts; the menu on the left lists them and leads to each.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { goBack, useApp } from '../app/store';
import { canShare } from '../app/cloud';
import { clearSaved, useAutosave } from '../app/autosave';
import { DEMO } from '../app/demo';
import { connectAgents, disconnectAgents, useAgents } from '../app/agents';
import { useLog } from '../app/log';
import { PALETTES, setTheme, THEMES, usePalette, useTheme, type Theme } from '../app/theme';
import { MODES } from '../core/questions';
import type { QuestionMode } from '../core/types';
import { SETTINGS, type SettingsId } from '../core/workspaces';
import { PACKS } from '../domain';
import { trustOf } from '../llm/client';
import { run } from '../tools';
import { version } from '../../package.json';
import { ClickHouseButton } from './Connection';
import { PrivacyPanel } from './Panels';
import { Predictions } from './Predictions';
import { Button, cx, Segmented, Tag } from './primitives';
import { WorkspaceSettings } from './Workspace';

export const SAVED_WORDS = { saving: 'Saving…', saved: 'Saved in this browser', partly: 'Saved without the data', failed: 'Not saved', cleared: 'Not saved' } as const;

/** The model's state as a dot, and in words. */
export function useModelState() {
  const status = useApp((s) => s.llmStatus), model = useApp((s) => s.llm.model);
  return { status, dot: status === 'ok' ? 'bg-good' : status === 'checking' ? 'bg-muted animate-pulse' : 'bg-hint', words: status === 'ok' ? model : status === 'checking' ? 'Connecting…' : 'No model' };
}

/** @guide start 44 Settings
 * [[Settings]] is at the bottom of the menu on the left. It unfolds into its sections, and each opens on a page of its own:
 *
 * {{settings}}
 *
 * The theme is just under it. Press Esc to go back to where you were.
 */
export function SettingsPage({ at }: { at: SettingsId }) {
  const page = useRef<HTMLDivElement>(null);
  // The first one goes to the very top, with the page's own title over it.
  useEffect(() => { page.current?.querySelector(at === SETTINGS[0].id ? 'header' : `[data-settings="${at}"]`)?.scrollIntoView({ block: at === SETTINGS[0].id ? 'end' : 'start' }); }, [at]);
  const ready = useApp((s) => s.phase === 'ready');
  const sections: Record<SettingsId, ReactNode> = {
    workspace: <WorkspaceSettings />,
    model: <><ModelRow />{ready && <ModeRow />}</>,
    data: <>{ready && <PackRow />}<Row label="Open data"><Button size="sm" onClick={() => useApp.setState({ choosing: true, settings: null })}>Open other data…</Button></Row><SavedRow /></>,
    clickhouse: <Row label="Connection" hint="Copy a query's rows into this tab, or keep them on the server."><div className="flex w-72 max-w-full"><ClickHouseButton onOpen={() => {}} /></div></Row>,
    privacy: <PrivacyPanel folded />,
    appearance: <><Row label="Theme"><Segmented<Theme> label="Theme" value={useTheme((s) => s.theme)} onChange={setTheme} options={THEMES} /></Row><PaletteRow /></>,
    agents: <><AgentsRow /><Predictions /></>,
    sharing: canShare ? <LinksRow /> : <p className="text-[13px] text-muted">{DEMO ? 'Links need an account. Sign in to make one.' : "Sharing isn't set up on this site."}</p>,
    logs: <LogsRow />,
  };
  return (
    <div ref={page} className="mx-auto w-full max-w-[720px] px-6 pb-24 pt-6 max-sm:px-4">
      <header className="flex items-center justify-between">
        <h1 className="text-[20px] font-semibold tracking-[-0.015em]">Settings</h1>
        <Button size="sm" onClick={goBack} title="Back to where you were (Esc)">Done</Button>
      </header>
      {SETTINGS.map((s) => (
        <section key={s.id} data-settings={s.id} aria-label={s.label} className="scroll-mt-4 border-b border-line py-6 last:border-b-0">
          <h2 className="text-[16px] font-semibold tracking-[-0.01em]">{s.label}</h2>
          <p className="mb-4 mt-0.5 text-[12px] text-muted">{s.about}</p>
          <div className="space-y-4">{sections[s.id]}</div>
        </section>
      ))}
      <p className="text-[12px] text-muted"><DocsLink>Docs</DocsLink> · <DocsLink at="versions.html">Version {version}</DocsLink></p>
    </div>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[120px_minmax(0,1fr)] items-start gap-x-4 text-[13px] max-sm:grid-cols-1 max-sm:gap-y-1.5">
      <span className="pt-1 text-ink-2">{label}</span>
      <div className="min-w-0"><div className="flex min-h-7 flex-wrap items-center gap-2">{children}</div>{hint && <p className="mt-1 text-[12px] text-muted">{hint}</p>}</div>
    </div>
  );
}
const SELECT = 'h-8 w-72 max-w-full cursor-pointer rounded-md border border-line bg-panel px-2 text-[13px]';
const DocsLink = ({ at = '', children }: { at?: string; children: ReactNode }) => <a className="text-ink-2 underline decoration-dotted underline-offset-2 hover:text-ink" href={`${import.meta.env.BASE_URL}docs/${at}`} target="_blank" rel="noreferrer">{children}</a>;

function ModelRow() {
  const { status, dot, words } = useModelState();
  const llm = useApp((s) => s.llm);
  return (
    <Row label="Connected to" hint="Questions, and changes in your own words, need a model. One on this computer is best: nothing leaves it.">
      <span className={cx('h-2 w-2 rounded-full', dot)} /><span className="truncate">{words}</span>
      {status === 'ok' && <Tag tone={trustOf(llm) === 'local' ? 'accent' : 'warn'}>{trustOf(llm)}</Tag>}
      <Button size="sm" onClick={() => useApp.setState({ settingsOpen: true })}>{status === 'ok' ? 'Change…' : 'Connect a model…'}</Button>
    </Row>
  );
}

function ModeRow() {
  const mode = useApp((s) => s.mode);
  return (
    <Row label="Questions" hint={MODES.find((m) => m.id === mode)?.title}>
      <select value={mode} aria-label="Question mode" onChange={(e) => void run('questions.setMode', { mode: e.target.value as QuestionMode })} className={SELECT}>{MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select>
    </Row>
  );
}

function PackRow() {
  const packId = useApp((s) => s.packId);
  return (
    <Row label="Data pack" hint="Decides the definitions, charts and questions.">
      <select value={packId} aria-label="Data pack" onChange={(e) => void run('brief.switchPack', { pack: e.target.value })} className={SELECT}>{PACKS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
    </Row>
  );
}

/** What this browser keeps so that a reload loses nothing, and the way to remove it. */
function SavedRow() {
  const { status, why, account } = useAutosave();
  const [sure, setSure] = useState(false);
  if (status === 'off' || DEMO) return null;
  const kept = status === 'saved' || status === 'partly' || status === 'saving';
  return (
    <Row label="Saved work" hint={[why || (kept ? 'Your data, definitions, charts and questions stay in this browser, so a reload loses nothing. Passwords are never saved.' : 'Nothing is kept. Saving starts again with the next data you open.'), kept && (account ? `Your account doesn't have the last changes: ${account}` : 'Your account keeps the dashboard without its data.')].filter(Boolean).join(' ')}>
      <span>{SAVED_WORDS[status]}</span>
      {kept && (sure
        ? <><span>Delete it from this browser and your account?</span><Button size="sm" variant="danger" onClick={() => { setSure(false); void clearSaved(); }}>Delete</Button><Button size="sm" variant="ghost" onClick={() => setSure(false)}>Keep</Button></>
        : <Button size="sm" onClick={() => setSure(true)}>Clear saved work…</Button>)}
    </Row>
  );
}

/** The chart palettes, each in its own colors: data-palette sets them for the swatches as it does for the page. */
function PaletteRow() {
  const palette = usePalette((s) => s.palette);
  return (
    <Row label="Palette">
      <div role="radiogroup" aria-label="Palette" className="grid w-full max-w-md grid-cols-2 gap-2">
        {PALETTES.map((p) => (
          <button key={p.id} role="radio" aria-checked={palette === p.id} title={p.about} onClick={() => void run('theme.palette', { palette: p.id })} className={cx('cursor-pointer rounded-lg border p-2 text-left', palette === p.id ? 'border-ink' : 'border-line hover:border-edge')}>
            <span aria-hidden data-palette={p.id} className="flex h-4 overflow-hidden rounded"><i className="flex-1 bg-chart-1" /><i className="flex-1 bg-chart-2" /><i className="flex-1 bg-chart-3" /><i className="flex-1 bg-chart-4" /></span>
            <span className={cx('mt-1 block text-[12px]', palette === p.id ? 'text-ink' : 'text-muted')}>{p.label}</span>
          </button>
        ))}
      </div>
    </Row>
  );
}

/** MCP: whether agents on this computer may use this tab, what they may see, and who is connected. */
function AgentsRow() {
  const { on, share, connected } = useAgents();
  const names = Object.values(connected);
  return (
    <Row label="This tab">
      <div className="space-y-1.5">
        <label className="flex cursor-pointer items-center gap-2"><input type="checkbox" checked={on} onChange={(e) => (e.target.checked ? connectAgents() : disconnectAgents())} />Let AI agents use this tab (MCP)</label>
        {on && <label className="flex cursor-pointer items-center gap-2"><input type="checkbox" checked={share} onChange={(e) => useAgents.setState({ share: e.target.checked })} />Show them values from my data</label>}
        <p className="text-[12px] text-muted" role="status">
          {!on ? 'Claude and others can read and change the dashboard. ' : names.length ? <><span className="text-good">● Connected:</span> {names.join(', ')}. </> : 'Waiting for an agent. '}
          <DocsLink at="guide/agents.html">How to connect one</DocsLink>
        </p>
      </div>
    </Row>
  );
}

function LinksRow() {
  return <Row label="Share links" hint="Each is a copy of a dashboard and its data, for anyone with the link who signs in."><Button size="sm" onClick={() => useApp.setState({ shareOpen: true })}>Your links</Button></Row>;
}

function LogsRow() {
  const open = useLog((s) => s.open), count = useLog((s) => s.entries.length);
  return (
    <Row label="Requests" hint="Press ⌘ or Ctrl + J anywhere to open them.">
      <Button size="sm" onClick={() => useLog.setState({ open: !open })}>{open ? 'Hide logs' : 'Show logs'} <span className="tabular-nums text-muted">{count}</span></Button>
    </Row>
  );
}
