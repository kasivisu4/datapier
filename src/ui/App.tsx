import { useEffect, useRef, useState, type ReactNode } from 'react';
import { connectModel, openShared, setChapter, useApp } from '../app/store';
import { canShare, fetchShare, signOut, useAccount } from '../app/cloud';
import { shareIdIn } from '../core/share';
import { run } from '../tools';
import { PACKS } from '../domain';
import { PANELS, PERSONAS, type PersonaId } from '../core/personas';
import { personaWasAsked, toolsFor } from '../core/chapters';
import { trustOf } from '../llm/client';
import { useLog } from '../app/log';
import { cx, Tag } from './primitives';
import { HistoryDrawer } from './Chat';
import { CommandBar } from './CommandBar';
import { Settings } from './Settings';
import { ClickHouseButton, ConnectionDialog } from './Connection';
import { ShareDialog } from './ShareDialog';
import { Start } from './Start';
import { LoadedDesk } from './Desk';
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
 * The tool rule has DataPier, Undo, Share, the model, and [[Tools]]. Panels open from Tools:
 *
 * {{panels}}
 *
 * Chapters under the file name are Input, Understand, Settle, Analyze, and Desk. [[View as]] only changes what opens first:
 *
 * {{personas}}
 */

export function App() {
  const phase = useApp((s) => s.phase);
  const chapter = useApp((s) => s.chapter);
  const fileName = useApp((s) => s.fileName);
  const progress = useApp((s) => s.progress);
  const loading = phase === 'loading';
  const showInput = phase === 'empty' || (phase === 'ready' && chapter === 'input');
  const built = useApp((s) => s.built);
  const [askPersona, setAskPersona] = useState(() => !personaWasAsked());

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
      if (!id || opening.current === id) return;
      opening.current = id;
      void openShared(() => fetchShare(id)).finally(() => { opening.current = null; });
    };
    open();
    window.addEventListener('hashchange', open);
    return () => window.removeEventListener('hashchange', open);
  }, []);

  return (
    <div className="flex h-full flex-col">
      <ToolRule />
      {askPersona && (
        <PersonaAsk
          onPick={(p) => {
            void run('layout.setPersona', { persona: p });
            setAskPersona(false);
          }}
        />
      )}

      {showInput ? (
        <Start />
      ) : loading ? (
        <main className="min-w-0 flex-1 overflow-y-auto p-4">
          <p className="mb-3 text-[22px] font-semibold">{fileName || 'Loading…'}</p>
          <LoadingDashboard progress={progress} />
        </main>
      ) : (
        <div className="flex min-h-0 flex-1">
          <main className="relative flex min-h-0 min-w-0 flex-1 flex-col">
            {openedShare && (
              <div className="border-b border-line bg-wash px-4 py-1.5 text-xs text-ink-2">
                <b className="font-medium text-ink">{openedShare}</b> was shared with you. Explore it freely: what you change stays on your screen.
              </div>
            )}
            {built && <ErrorBoundary label="Training"><TrainingStrip /></ErrorBoundary>}
            <ErrorBoundary label="Desk"><LoadedDesk /></ErrorBoundary>
            {built && <ErrorBoundary label="Model setup"><SetupCard /></ErrorBoundary>}
            {built && <ErrorBoundary label="Prompt"><CommandBar /></ErrorBoundary>}
          </main>
          <ErrorBoundary label="History"><HistoryDrawer /></ErrorBoundary>
        </div>
      )}
      <ErrorBoundary label="Logs"><LogsDrawer /></ErrorBoundary>
      <Settings />
      <ConnectionDialog />
      <ErrorBoundary label="Sharing"><ShareDialog /></ErrorBoundary>
    </div>
  );
}

/** 36px tool rule: DataPier · Undo · Share · model · Tools. File name lives in the mast, not here. */
function ToolRule() {
  const phase = useApp((s) => s.phase);
  const status = useApp((s) => s.llmStatus);
  const llm = useApp((s) => s.llm);
  const live = useApp((s) => !!s.profile?.live);

  return (
    <header className="flex h-9 shrink-0 items-center justify-between border-b border-line bg-panel px-4">
      <div className="flex items-center gap-1.5">
        <Mark />
        <span className="text-[14px] font-semibold">DataPier</span>
      </div>
      <div className="flex items-center gap-4 text-[13px] text-muted">
        {phase === 'ready' && <UndoButton />}
        {phase === 'ready' && canShare && <ShareButton live={live} />}
        {phase === 'empty' && <DocsLink>Docs</DocsLink>}
        <span className="inline-flex items-center gap-1.5">
          <span className={cx('inline-block h-1.5 w-1.5 rounded-full', status === 'ok' ? 'bg-good' : 'bg-edge')} />
          <span className={status === 'ok' ? 'text-ink-2' : ''}>{status === 'ok' ? llm.model : status === 'checking' ? 'Connecting…' : 'No model'}</span>
        </span>
        <ToolsMenu empty={phase === 'empty'} />
      </div>
    </header>
  );
}

function PersonaAsk({ onPick }: { onPick: (p: PersonaId) => void }) {
  return (
    <div className="flex h-7 items-center gap-1 border-b border-line bg-panel px-4 text-[12px] text-muted">
      View as
      <span className="mx-0.5 text-edge">·</span>
      {Object.values(PERSONAS).map((p, i) => (
        <span key={p.id} className="inline-flex items-center">
          {i > 0 && <span className="mx-0.5 text-edge">·</span>}
          <button
            type="button"
            title={p.description}
            onClick={() => onPick(p.id)}
            className="cursor-pointer font-medium text-ink underline underline-offset-2"
          >
            {p.label}
          </button>
        </span>
      ))}
    </div>
  );
}

function ToolsMenu({ empty }: { empty?: boolean }) {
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
  const toolPanel = useApp((s) => s.toolPanel);
  const ordered = toolsFor(persona);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const openTool = (panel: typeof ordered[number]) => {
    setOpen(false);
    if (panel === 'dashboard') {
      useApp.setState({ toolPanel: null, panel: 'dashboard' });
      setChapter('desk');
      return;
    }
    void run('layout.openPanel', { panel });
  };

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className={cx('cursor-pointer', open ? 'text-ink underline underline-offset-2' : 'hover:text-ink')}
      >
        Tools
      </button>
      {open && (
        <div className="absolute right-0 top-8 z-40 w-[360px] rounded-[6px] border border-line bg-panel py-1.5 text-[13px] shadow-[var(--shadow-float)]">
          {!empty && phase === 'ready' && ordered.map((id) => {
            const t = PANELS.find((p) => p.id === id)!;
            return (
              <button
                key={id}
                type="button"
                title={t.about}
                onClick={() => openTool(id)}
                className={cx(
                  'grid h-8 w-full cursor-pointer grid-cols-[112px_1fr] items-center px-3 text-left hover:bg-wash',
                  toolPanel === id && 'font-medium',
                )}
              >
                <span className="text-muted">Panel</span>
                <span>{t.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            className="grid h-8 w-full cursor-pointer grid-cols-[112px_1fr] items-center px-3 text-left hover:bg-wash"
            onClick={() => { setOpen(false); useApp.setState({ historyOpen: true }); }}
          >
            <span className="text-muted">History</span>
            <span>History</span>
          </button>
          <button
            type="button"
            className="grid h-8 w-full cursor-pointer grid-cols-[112px_1fr] items-center px-3 text-left hover:bg-wash"
            onClick={() => { setOpen(false); useLog.setState({ open: !logsOpen }); }}
          >
            <span className="text-muted">Logs</span>
            <span>{logsOpen ? 'Hide logs' : 'Show logs'} <span className="tabular-nums text-muted">{logCount}</span></span>
          </button>
          <div className="my-1 border-t border-line" />
          <button
            type="button"
            className="grid h-8 w-full cursor-pointer grid-cols-[112px_1fr] items-center px-3 text-left hover:bg-wash"
            onClick={() => { setOpen(false); useApp.setState({ settingsOpen: true }); }}
          >
            <span className="text-muted">Model</span>
            <span className="truncate">{status === 'ok' ? llm.model : 'Connect a model…'}{status === 'ok' && <Tag tone={trustOf(llm) === 'local' ? 'accent' : 'warn'}>{trustOf(llm)}</Tag>}</span>
          </button>
          {phase === 'ready' && (
            <>
              <div className="grid h-8 grid-cols-[112px_1fr] items-center px-3">
                <span className="text-muted">Data pack</span>
                <select value={packId} onChange={(e) => void run('brief.switchPack', { pack: e.target.value })} className="h-7 cursor-pointer rounded border border-line bg-panel px-1.5">
                  {PACKS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
                </select>
              </div>
              <div className="grid h-8 grid-cols-[112px_1fr] items-center px-3">
                <span className="text-muted">View as</span>
                <div className="flex gap-2">
                  {Object.values(PERSONAS).map((x) => (
                    <button
                      key={x.id}
                      type="button"
                      title={x.description}
                      onClick={() => void run('layout.setPersona', { persona: x.id })}
                      className={cx('cursor-pointer', persona === x.id ? 'font-medium text-ink underline underline-offset-2' : 'text-muted hover:text-ink')}
                    >
                      {x.label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
          <div className="grid h-8 grid-cols-[112px_1fr] items-center px-3">
            <span className="text-muted">ClickHouse</span>
            <ClickHouseButton onOpen={() => setOpen(false)} />
          </div>
          <div className="grid h-8 grid-cols-[112px_1fr] items-center px-3">
            <span className="text-muted">Theme</span>
            <div className="flex gap-2">
              {THEMES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTheme(t.id as Theme)}
                  className={cx('cursor-pointer', theme === t.id ? 'font-medium text-ink' : 'text-muted hover:text-ink')}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
          <AgentsRow />
          <Predictions />
          {canShare && <AccountRow onLinks={() => { setOpen(false); useApp.setState({ shareOpen: true }); }} />}
          <p className="border-t border-line px-3 pt-2 text-[12px] text-muted"><DocsLink>Docs</DocsLink> · <DocsLink at="versions.html">Version {version}</DocsLink></p>
        </div>
      )}
    </div>
  );
}

function AgentsRow() {
  const { on, share, connected } = useAgents();
  const names = Object.values(connected);
  return (
    <div className="px-3 py-2">
      <div className="grid grid-cols-[112px_1fr] gap-2">
        <span className="text-muted">MCP</span>
        <div className="space-y-1 text-[12px]">
          <label className="flex cursor-pointer items-center gap-1.5"><input type="checkbox" checked={on} onChange={(e) => (e.target.checked ? connectAgents() : disconnectAgents())} />Let AI agents use this tab (MCP)</label>
          {on && <label className="flex cursor-pointer items-center gap-1.5"><input type="checkbox" checked={share} onChange={(e) => useAgents.setState({ share: e.target.checked })} />Show them values from my data</label>}
          <p className="text-muted" role="status">
            {!on ? 'Off. ' : names.length ? <><span className="text-good">● Connected:</span> {names.join(', ')}. </> : 'Waiting for an agent. '}
            <DocsLink at="guide/agents.html">How</DocsLink>
          </p>
        </div>
      </div>
    </div>
  );
}

function AccountRow({ onLinks }: { onLinks: () => void }) {
  const user = useAccount((s) => s.user);
  return (
    <div className="grid h-8 grid-cols-[112px_1fr] items-center px-3">
      <span className="text-muted">Sharing</span>
      <span>
        <button type="button" className="cursor-pointer underline underline-offset-2" onClick={onLinks}>{user ? 'Your links' : 'Sign in'}</button>
        {user && <button type="button" className="ml-2 cursor-pointer text-muted" onClick={() => void signOut()}>Sign out</button>}
      </span>
    </div>
  );
}

/** 16px ink square with a paper slot — favicon mark, not a 22px app icon. */
function Mark() {
  return (
    <span className="relative block h-4 w-4 shrink-0 rounded-[2px] bg-ink" aria-hidden>
      <span className="absolute bottom-[3px] left-[6px] top-[3px] w-[3px] bg-surface" />
    </span>
  );
}

const DocsLink = ({ at = '', children }: { at?: string; children: ReactNode }) => (
  <a className="text-ink underline underline-offset-2 hover:text-ink" href={`${import.meta.env.BASE_URL}docs/${at}`} target="_blank" rel="noreferrer">{children}</a>
);

function ShareButton({ live }: { live: boolean }) {
  return (
    <button
      type="button"
      onClick={() => useApp.setState({ shareOpen: true })}
      disabled={live}
      title={live ? 'A Live dataset can\'t be shared yet: its rows are in ClickHouse. Copy them into the browser first.' : 'Make a link that opens this dashboard'}
      className="cursor-pointer text-ink disabled:cursor-default disabled:opacity-40"
    >
      Share
    </button>
  );
}

function UndoButton() {
  const canUndo = useApp((s) => s.history.past.length > 0);
  return (
    <button
      type="button"
      disabled={!canUndo}
      onClick={() => void run('history.undo', {})}
      title="Undo the last change to the Brief or the dashboard"
      className={cx('cursor-pointer disabled:cursor-default', canUndo ? 'text-ink' : 'text-muted')}
    >
      Undo
    </button>
  );
}
