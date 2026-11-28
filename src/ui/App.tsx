import { useEffect, useRef, useState, type ReactNode } from 'react';
import { connectModel, useApp } from '../app/store';
import { run } from '../tools';
import { PACKS } from '../domain';
import { PERSONAS, type PanelId, type PersonaId } from '../core/personas';
import { trustOf } from '../llm/client';
import { useLog } from '../app/log';
import { cx, Segmented, Tag } from './primitives';
import { BriefPanel } from './BriefPanel';
import { HistoryDrawer } from './Chat';
import { CommandBar } from './CommandBar';
import { Dashboard } from './Dashboard';
import { PrivacyPanel, ProfilePanel, SpecPanel, SummaryPanel, TrustPanel } from './Panels';
import { SqlExplorer } from './SqlExplorer';
import { Settings } from './Settings';
import { Start } from './Start';
import { ErrorBoundary } from './ErrorBoundary';
import { LogsDrawer } from './Logs';

const TABS: { id: PanelId; label: string }[] = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'summary', label: 'Summary' },
  { id: 'trust', label: 'Trust' },
  { id: 'sql', label: 'SQL' },
  { id: 'profile', label: 'Profile' },
  { id: 'spec', label: 'Spec' },
  { id: 'privacy', label: 'Privacy' },
];

export function App() {
  const phase = useApp((s) => s.phase);
  const persona = useApp((s) => s.persona);
  const panel = useApp((s) => s.panel);
  const fileName = useApp((s) => s.fileName);
  const built = useApp((s) => s.built);
  const p = PERSONAS[persona];

  // The Brief is open while you answer questions, and folds into a rail once the dashboard is built.
  const [briefOpen, setBriefOpen] = useState(true);
  useEffect(() => setBriefOpen(!built && p.showBrief), [built, p.showBrief]);

  useEffect(() => {
    void connectModel();
  }, []);

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line bg-panel px-4">
        <div className="flex shrink-0 items-center gap-2">
          <Logo />
          <span className="font-semibold tracking-tight">DataPier</span>
        </div>
        {fileName && <span className="max-w-48 truncate text-xs text-muted" title={fileName}>{fileName}</span>}
        {phase === 'ready' && (
          <nav className="mx-auto flex min-w-0 gap-0.5 overflow-x-auto" aria-label="Panels">
            {TABS.map((t) => (
              <button
                key={t.id}
                onClick={() => void run('layout.openPanel', { panel: t.id })}
                className={cx('cursor-pointer whitespace-nowrap rounded-md px-2.5 py-1 text-[13px]', panel === t.id ? 'bg-[#eeede8] font-medium text-ink' : 'text-ink-2 hover:text-ink')}
              >
                {t.label}
              </button>
            ))}
          </nav>
        )}
        <div className={cx('flex shrink-0 items-center gap-2', phase !== 'ready' && 'ml-auto')}>
          {phase === 'ready' && <UndoButton />}
          <SettingsMenu />
        </div>
      </header>

      {phase !== 'ready' ? (
        <Start />
      ) : (
        <div className="flex min-h-0 flex-1">
          <BriefRail open={briefOpen} onToggle={() => setBriefOpen(!briefOpen)} />
          <main className="relative flex min-h-0 min-w-0 flex-1 flex-col">
            {persona !== 'analyst' && (
              <div className="border-b border-line bg-[#f4f3ef] px-4 py-1.5 text-xs text-ink-2">
                {p.label} view: {p.description} Every tab and number is the same for everyone.
              </div>
            )}
            <div className={cx('min-h-0 flex-1 overflow-y-auto p-4', built && 'pb-40')}>
              <ErrorBoundary key={panel} label="This panel">
                {panel === 'summary' && <SummaryPanel />}
                {panel === 'dashboard' && <Dashboard />}
                {panel === 'trust' && <TrustPanel />}
                {panel === 'sql' && <SqlExplorer />}
                {panel === 'spec' && <SpecPanel />}
                {panel === 'profile' && <ProfilePanel />}
                {panel === 'privacy' && <PrivacyPanel />}
              </ErrorBoundary>
            </div>
            {built && <ErrorBoundary label="Prompt"><CommandBar /></ErrorBoundary>}
          </main>
          <ErrorBoundary label="Conversation"><HistoryDrawer /></ErrorBoundary>
        </div>
      )}
      <ErrorBoundary label="Logs"><LogsDrawer /></ErrorBoundary>
      <Settings />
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
        <button onClick={onToggle} className="absolute right-2 top-3 z-10 cursor-pointer rounded px-1.5 text-xs text-muted hover:bg-[#f0efea] hover:text-ink" aria-label="Fold the Brief" title="Fold the Brief">⟨</button>
        <ErrorBoundary label="Brief"><BriefPanel /></ErrorBoundary>
      </aside>
    );
  }
  return (
    <button
      onClick={onToggle} title="Open the Brief: what the numbers mean"
      className="flex w-11 shrink-0 cursor-pointer flex-col items-center gap-2 border-r border-line bg-panel py-3 text-[11px] text-ink-2 hover:bg-[#f7f6f2]"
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
        onClick={() => setOpen(!open)} aria-expanded={open} title="Settings: model, data pack, view, logs"
        className="flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-line px-2.5 text-xs text-ink-2 hover:bg-[#f4f3ef]"
      >
        <span className={cx('h-2 w-2 rounded-full', dot)} />
        <span className="max-w-32 truncate">{status === 'ok' ? llm.model : status === 'checking' ? 'Connecting…' : 'No model'}</span>
        <span aria-hidden>▾</span>
      </button>
      {open && (
        <div className="absolute right-0 top-9 z-40 w-80 space-y-3 rounded-xl border border-line bg-panel p-3 text-xs shadow-xl">
          <Row label="Model">
            <button className="flex flex-1 cursor-pointer items-center gap-1.5 rounded-md border border-line px-2 py-1 text-left hover:bg-[#f4f3ef]" onClick={() => { setOpen(false); useApp.setState({ settingsOpen: true }); }}>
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
          <Row label="Logs" hint="Every request to the model and DuckDB (⌘/Ctrl + J).">
            <button className={cx('cursor-pointer rounded-md border px-2 py-1', logsOpen ? 'border-accent bg-accent-soft text-accent' : 'border-line hover:bg-[#f4f3ef]')} onClick={() => { setOpen(false); useLog.setState({ open: !logsOpen }); }}>
              {logsOpen ? 'Hide logs' : 'Show logs'} <span className="tabular-nums text-muted">{logCount}</span>
            </button>
          </Row>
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

function Logo() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden>
      <rect x="2" y="2" width="20" height="20" rx="5" fill="#1d1d1b" />
      <path d="M6 16h12M8 16V9M12 16V6.5M16 16v-4.5" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
    </svg>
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
