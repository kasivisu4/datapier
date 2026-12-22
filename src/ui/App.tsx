import { useEffect, useRef, useState, type ReactNode } from 'react';
import { connectModel, copyFromClickHouse, openShared, useApp } from '../app/store';
import { liveServer } from '../app/connection';
import { canShare, fetchShare, signOut, useAccount } from '../app/cloud';
import { shareIdIn } from '../core/share';
import { run } from '../tools';
import { PACKS } from '../domain';
import { PANELS, PERSONAS, type PersonaId } from '../core/personas';
import { trustOf } from '../llm/client';
import { useLog } from '../app/log';
import { cx, Segmented, Tag } from './primitives';
import { BriefPanel } from './BriefPanel';
import { HistoryDrawer } from './Chat';
import { CommandBar } from './CommandBar';
import { Dashboard } from './Dashboard';
import { PrivacyPanel, ProfilePanel, SummaryPanel } from './Panels';
import { SpecPanel } from './SpecPanel';
import { SqlExplorer } from './SqlExplorer';
import { Settings } from './Settings';
import { ClickHouseButton, ConnectionDialog } from './Connection';
import { ShareDialog } from './ShareDialog';
import { Start } from './Start';
import { LoadingDashboard } from './Sketch';
import { ErrorBoundary } from './ErrorBoundary';
import { LogsDrawer } from './Logs';
import { setTheme, THEMES, useTheme, type Theme } from '../app/theme';
import { connectAgents, disconnectAgents, useAgents } from '../app/agents';
import { reconnectRunner } from '../app/runner';
import { resumeTraining } from '../app/training';
import { Predictions } from './Predictions';
import { SetupCard, TrainingStrip } from './Setup';
import { version } from '../../package.json';

/** @guide home 0 Your data, with the working shown
 * DataPier turns a file into a dashboard in your browser. You can see what every number means, and change anything by hand, in words, or with Claude.
 *
 * [Make your first dashboard](start) [Connect Claude](agents)
 */

/** @guide start 40 Find your way around
 * The tabs at the top:
 *
 * {{panels}}
 *
 * The menu at the top right has the model, the settings and [[View as]], which only changes what opens first:
 *
 * {{personas}}
 */

export function App() {
  const phase = useApp((s) => s.phase);
  const persona = useApp((s) => s.persona);
  const panel = useApp((s) => s.panel);
  const fileName = useApp((s) => s.fileName);
  const loaded = useApp((s) => s.profile);
  const built = useApp((s) => s.built);
  const p = PERSONAS[persona];

  const [briefOpen, setBriefOpen] = useState(false);
  const progress = useApp((s) => s.progress);
  const loading = phase === 'loading';

  useEffect(() => {
    void connectModel();
    void reconnectRunner().then(resumeTraining);
  }, []);

  // A share link: opened on load, and when one is pasted into a tab that already has the app.
  const openedShare = useApp((s) => s.openedShare);
  const opening = useRef<string | null>(null);
  useEffect(() => {
    const open = () => {
      const id = shareIdIn(location.hash);
      // Once at a time: effects run twice in development, and two loads would fight over one table.
      if (!id || opening.current === id) return;
      opening.current = id;
      void openShared(() => fetchShare(id)).finally(() => { opening.current = null; });
    };
    open();
    window.addEventListener('hashchange', open);
    return () => window.removeEventListener('hashchange', open);
  }, []);

  return (
    <div className={cx('flex flex-col', phase === 'empty' ? 'start min-h-full' : 'h-full')}>
      <header className={cx('flex h-12 shrink-0 items-center gap-3 border-b border-line', phase === 'empty' ? 'sticky top-0 z-30 bg-surface px-6' : 'bg-panel px-4')}>
        <div className="flex shrink-0 items-center gap-2">
          <Logo size={phase === 'empty' ? 16 : 22} />
          <span className={phase === 'empty' ? 'text-[14px] font-medium tracking-[-0.011em]' : 'font-semibold tracking-tight'}>DataBrief</span>
          {phase === 'empty' && <span className="ml-3 text-[13px] text-muted max-sm:hidden">Local · nothing uploaded</span>}
        </div>
        {fileName && !loading && <span className="max-w-48 truncate text-xs text-muted" title={fileName}>{fileName}</span>}
        {loaded && !loading && <SourceBadge />}
        {loaded?.totalRows && !loading && (
          <span className="shrink-0 rounded bg-warn-soft px-1.5 py-0.5 text-[11px] text-warn" title="Only these rows were loaded. Every chart and number is about them, not the whole dataset.">
            First {loaded.rows.toLocaleString('en-US')} of {loaded.totalRows.toLocaleString('en-US')} rows
          </span>
        )}
        {phase !== 'empty' && (
          <nav className="mx-auto flex min-w-0 gap-0.5 overflow-x-auto" aria-label="Panels">
            {PANELS.map((t) => (
              <button
                key={t.id} disabled={loading} title={t.about}
                onClick={() => void run('layout.openPanel', { panel: t.id })}
                className={cx('cursor-pointer whitespace-nowrap rounded-md px-2.5 py-1 text-[13px] disabled:cursor-default disabled:opacity-50', (loading ? 'dashboard' : panel) === t.id ? 'bg-wash font-medium text-ink' : 'text-ink-2 hover:text-ink')}
              >
                {t.label}
              </button>
            ))}
          </nav>
        )}
        <div className={cx('flex shrink-0 items-center gap-2', phase === 'empty' && 'ml-auto')}>
          {phase === 'ready' && <UndoButton />}
          {phase === 'empty' && <a className="mr-3 text-[13px] text-muted hover:text-ink hover:underline hover:underline-offset-[3px]" href={`${import.meta.env.BASE_URL}docs/`} target="_blank" rel="noreferrer">Docs</a>}
          {canShare && phase === 'ready' && built && <ShareButton live={!!loaded?.live} />}
          <SettingsMenu />
        </div>
      </header>

      {phase === 'empty' ? (
        <Start />
      ) : loading ? (
        <div className="flex min-h-0 flex-1">
          <div aria-hidden className="flex w-11 shrink-0 items-start justify-center border-r border-line bg-panel py-3 text-[11px] font-semibold text-muted"><span className="[writing-mode:vertical-rl]">Brief</span></div>
          <main className="min-w-0 flex-1 overflow-y-auto p-4"><LoadingDashboard progress={progress} /></main>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <BriefRail open={briefOpen} onToggle={() => setBriefOpen(!briefOpen)} />
          <main className="relative flex min-h-0 min-w-0 flex-1 flex-col">
            {openedShare && (
              <div className="border-b border-line bg-accent-soft px-4 py-1.5 text-xs text-ink-2">
                <b className="font-medium text-ink">{openedShare}</b> was shared with you. Explore it freely: what you change stays on your screen.
              </div>
            )}
            {persona !== 'analyst' && (
              <div className="border-b border-line bg-wash px-4 py-1.5 text-xs text-ink-2">
                {p.label} view: {p.description} Every tab and number is the same for everyone.
              </div>
            )}
            {built && <ErrorBoundary label="Training"><TrainingStrip /></ErrorBoundary>}
            <div className={cx('min-h-0 flex-1 overflow-y-auto p-4', built && 'pb-40')}>
              <ErrorBoundary key={panel} label="This panel">
                {panel === 'summary' && <SummaryPanel />}
                {panel === 'dashboard' && <Dashboard />}
                {panel === 'sql' && <SqlExplorer />}
                {panel === 'spec' && <SpecPanel />}
                {panel === 'profile' && <ProfilePanel />}
                {panel === 'privacy' && <PrivacyPanel />}
              </ErrorBoundary>
            </div>
            {built && panel === 'dashboard' && <ErrorBoundary label="Model setup"><SetupCard /></ErrorBoundary>}
            {built && <ErrorBoundary label="Prompt"><CommandBar /></ErrorBoundary>}
          </main>
          <ErrorBoundary label="Conversation"><HistoryDrawer /></ErrorBoundary>
        </div>
      )}
      <ErrorBoundary label="Logs"><LogsDrawer /></ErrorBoundary>
      <Settings />
      <ConnectionDialog />
      <ErrorBoundary label="Sharing"><ShareDialog /></ErrorBoundary>
    </div>
  );
}

/** The Brief: open beside the canvas, or folded into a narrow rail that still shows how settled it is. */
function BriefRail({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const brief = useApp((s) => s.history.present.brief);
  const fields = brief.order.map((id) => brief.fields[id]);
  const count = (st: string) => fields.filter((f) => f.status === st).length;
  const unsettled = fields.filter((f) => f.affectsNumbers && f.status !== 'confirmed').length;
  if (open) {
    return (
      <aside className="relative w-[300px] shrink-0 overflow-y-auto border-r border-line bg-panel">
        <button onClick={onToggle} className="absolute right-2 top-3 z-10 cursor-pointer rounded px-1.5 text-xs text-muted hover:bg-wash hover:text-ink" aria-label="Fold the Brief" title="Fold the Brief">⟨</button>
        <ErrorBoundary label="Brief"><BriefPanel /></ErrorBoundary>
      </aside>
    );
  }
  return (
    <button
      onClick={onToggle} title="Open the Brief: what the numbers mean"
      className="flex w-11 shrink-0 cursor-pointer flex-col items-center gap-2 border-r border-line bg-panel py-3 text-[11px] text-ink-2 hover:bg-faint"
    >
      <span className="font-semibold text-ink [writing-mode:vertical-rl]">Brief</span>
      <span className="tabular-nums text-good" title="Confirmed">{count('confirmed')}✓</span>
      {count('assumed') > 0 && <span className="tabular-nums text-warn" title="Assumed">{count('assumed')}◐</span>}
      {count('open') > 0 && <span className="tabular-nums text-muted" title="Open">{count('open')}○</span>}
      {unsettled > 0 && <span className="mt-auto h-2 w-2 rounded-full bg-warn" title="Some numbers rest on assumptions" />}
    </button>
  );
}

/** Everything that isn't used every minute: model, data pack, view, logs. */
function SettingsMenu() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const phase = useApp((s) => s.phase);
  const packId = useApp((s) => s.packId);
  const persona = useApp((s) => s.persona);
  const status = useApp((s) => s.llmStatus);
  const llm = useApp((s) => s.llm);
  const theme = useTheme((s) => s.theme);
  const logsOpen = useLog((s) => s.open);
  const logCount = useLog((s) => s.entries.length);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  const dot = status === 'ok' ? 'bg-good' : status === 'checking' ? 'bg-muted animate-pulse' : 'bg-warn';
  return (
    <div ref={box} className="relative">
      <button
        onClick={() => setOpen(!open)} aria-expanded={open} title="Settings: model, data pack, view, theme, logs"
        className={cx('group flex cursor-pointer items-center gap-1.5', phase === 'empty' ? 'h-8 text-[13px]' : 'h-7 rounded-md border border-line px-2.5 text-xs text-ink-2 hover:bg-wash')}
      >
        <span className={cx('rounded-full', phase === 'empty' ? 'h-1.5 w-1.5' : 'h-2 w-2', dot)} />
        <span className={cx('truncate', phase === 'empty' ? 'max-w-45 max-sm:max-w-28 font-mono text-[12px] text-muted group-hover:text-ink' : 'max-w-32')}>{status === 'ok' ? llm.model : status === 'checking' ? 'Connecting…' : 'No model'}</span>
        <span aria-hidden className={cx(phase === 'empty' && 'text-[10px] text-hint')}>▾</span>
      </button>
      {open && (
        <div className="absolute right-0 top-9 z-40 max-h-[calc(100vh-56px)] w-90 space-y-3 overflow-y-auto rounded-xl border border-line bg-panel p-3 text-xs shadow-xl">
          <Row label="Model">
            <button className="flex flex-1 cursor-pointer items-center gap-1.5 rounded-md border border-line px-2 py-1 text-left hover:bg-wash" onClick={() => { setOpen(false); useApp.setState({ settingsOpen: true }); }}>
              <span className={cx('h-2 w-2 rounded-full', dot)} />
              <span className="flex-1 truncate">{status === 'ok' ? llm.model : 'Connect a model…'}</span>
              {status === 'ok' && <Tag tone={trustOf(llm) === 'local' ? 'accent' : 'warn'}>{trustOf(llm)}</Tag>}
            </button>
          </Row>
          {phase === 'ready' && (
            <>
              <Row label="Data pack" hint="Decides the definitions, charts and questions.">
                <select value={packId} onChange={(e) => void run('brief.switchPack', { pack: e.target.value })} className="h-7 flex-1 cursor-pointer rounded-md border border-line bg-panel px-1.5">
                  {PACKS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
                </select>
              </Row>
              <Row label="View as" hint="A starting layout only. Every number is the same for everyone.">
                <Segmented<PersonaId> label="View as" value={persona} onChange={(x) => void run('layout.setPersona', { persona: x })} options={Object.values(PERSONAS).map((x) => ({ id: x.id, label: x.label, title: x.description }))} />
              </Row>
            </>
          )}
          <Row label="ClickHouse" hint="Copy a query's rows into this tab.">
            <ClickHouseButton onOpen={() => setOpen(false)} />
          </Row>
          <Row label="Theme"><Segmented<Theme> label="Theme" value={theme} onChange={setTheme} options={THEMES} /></Row>
          <AgentsRow />
          <Predictions />
          {canShare && <AccountRow onLinks={() => { setOpen(false); useApp.setState({ shareOpen: true }); }} />}
          <Row label="Logs" hint="Every request to the model and DuckDB (⌘/Ctrl + J).">
            <button className={cx('cursor-pointer rounded-md border px-2 py-1', logsOpen ? 'border-accent bg-accent-soft text-accent' : 'border-line hover:bg-wash')} onClick={() => { setOpen(false); useLog.setState({ open: !logsOpen }); }}>
              {logsOpen ? 'Hide logs' : 'Show logs'} <span className="tabular-nums text-muted">{logCount}</span>
            </button>
          </Row>
          <p className="border-t border-line pt-2 text-muted"><DocsLink>Docs</DocsLink> · <DocsLink at="versions.html">Version {version}</DocsLink></p>
        </div>
      )}
    </div>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div>
      <div className="flex items-center gap-2">
        <span className="w-16 shrink-0 text-ink-2">{label}</span>
        {children}
      </div>
      {hint && <p className="ml-[72px] mt-0.5 text-[10px] text-muted">{hint}</p>}
    </div>
  );
}

function Logo({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <rect x="2" y="2" width="20" height="20" rx="5" fill="var(--color-ink)" />
      <path d="M6 16h12M8 16V9M12 16V6.5M16 16v-4.5" stroke="var(--color-on-ink)" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

const DocsLink = ({ at = '', children }: { at?: string; children: ReactNode }) => <a className="text-ink-2 underline decoration-dotted underline-offset-2 hover:text-ink" href={`${import.meta.env.BASE_URL}docs/${at}`} target="_blank" rel="noreferrer">{children}</a>;

/** MCP: whether agents on this computer may use this tab, what they may see, and who is connected. */
function AgentsRow() {
  const { on, share, connected } = useAgents();
  const names = Object.values(connected);
  return (
    <Row label="AI agents">
      <div className="flex-1 space-y-1">
        <label className="flex cursor-pointer items-center gap-1.5"><input type="checkbox" checked={on} onChange={(e) => (e.target.checked ? connectAgents() : disconnectAgents())} />Let AI agents use this tab (MCP)</label>
        {on && <label className="flex cursor-pointer items-center gap-1.5"><input type="checkbox" checked={share} onChange={(e) => useAgents.setState({ share: e.target.checked })} />Show them values from my data</label>}
        <p className="text-[10px] text-muted" role="status">
          {!on ? 'Claude and others can read and change the dashboard. ' : names.length ? <><span className="text-good">● Connected:</span> {names.join(', ')}. </> : 'Waiting for an agent. '}
          <DocsLink at="guide/agents.html">How to connect one</DocsLink>
        </p>
      </div>
    </Row>
  );
}

function AccountRow({ onLinks }: { onLinks: () => void }) {
  const user = useAccount((s) => s.user);
  return (
    <Row label="Sharing" hint={user ? `Signed in as ${user.name}.` : 'You only need an account to make links, not to open them.'}>
      <button className="cursor-pointer rounded-md border border-line px-2 py-1 hover:bg-wash" onClick={onLinks}>{user ? 'Your links' : 'Sign in'}</button>
      {user && <button className="cursor-pointer rounded-md px-2 py-1 text-ink-2 hover:text-ink" onClick={() => void signOut()}>Sign out</button>}
    </Row>
  );
}

/**
 * Where the rows are: Live (in ClickHouse, every chart a query there) or Loaded (in this browser), and how many.
 * A Live dataset offers to copy its rows in, for what only works on Loaded data.
 */
function SourceBadge() {
  const profile = useApp((s) => s.profile);
  const liveSql = useApp((s) => s.liveSql);
  const [open, setOpen] = useState(false);
  if (!profile) return null;
  const rows = profile.rows.toLocaleString('en-US');
  if (!profile.live) {
    return <span className="shrink-0 rounded bg-wash px-1.5 py-0.5 text-[11px] text-ink-2" title="The rows are in this browser. Every chart and number runs here.">Loaded{profile.totalRows ? '' : ` · ${rows} rows`}</span>;
  }
  return (
    <span className="relative shrink-0">
      <button
        onClick={() => setOpen(!open)} aria-expanded={open}
        title={`The rows stay in ClickHouse (${liveServer()}). Every chart and number is a read-only query there.`}
        className="cursor-pointer rounded bg-good-soft px-1.5 py-0.5 text-[11px] font-medium text-good"
      >
        ● Live · {rows} rows
      </button>
      {open && (
        <div className="absolute left-0 top-7 z-40 w-72 rounded-lg border border-line bg-panel p-3 text-xs shadow-lg">
          <p>The rows stay in ClickHouse at {liveServer()}. Each chart, number and answer is a read-only query there.</p>
          <p className="mt-2 text-muted">Sharing needs the rows in this browser. Copy them in to share, or to keep working without the server.</p>
          <button
            className="mt-2 h-7 cursor-pointer rounded-md bg-accent px-2.5 font-medium text-on-ink hover:opacity-85"
            onClick={() => { setOpen(false); void copyFromClickHouse(liveSql); }}
          >
            Copy these rows into the browser
          </button>
        </div>
      )}
    </span>
  );
}

function ShareButton({ live }: { live: boolean }) {
  return (
    <button
      onClick={() => useApp.setState({ shareOpen: true })} disabled={live}
      title={live ? 'A Live dataset can\'t be shared yet: its rows are in ClickHouse. Copy them into the browser first (the Live badge).' : 'Make a link that opens this dashboard'}
      className="h-7 shrink-0 cursor-pointer rounded-md bg-accent px-2.5 text-xs font-medium text-on-ink hover:opacity-85 disabled:cursor-default disabled:opacity-40"
    >
      Share
    </button>
  );
}

function UndoButton() {
  const canUndo = useApp((s) => s.history.past.length > 0);
  return (
    <button
      disabled={!canUndo}
      onClick={() => void run('history.undo', {})}
      title="Undo the last change to the Brief or the dashboard"
      className="h-7 shrink-0 cursor-pointer whitespace-nowrap rounded-md border border-line bg-panel px-2.5 text-xs text-ink-2 hover:text-ink disabled:cursor-default disabled:opacity-40"
    >
      ↶ Undo
    </button>
  );
}
