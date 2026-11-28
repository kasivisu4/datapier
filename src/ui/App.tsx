import { useEffect } from 'react';
import { connectModel, useApp } from '../app/store';
import { run } from '../tools';
import { PACKS } from '../domain';
import { PERSONAS, type PanelId, type PersonaId } from '../core/personas';
import type { QuestionMode } from '../core/types';
import { cx, Segmented } from './primitives';
import { BriefPanel } from './BriefPanel';
import { Chat } from './Chat';
import { Dashboard } from './Dashboard';
import { PrivacyPanel, ProfilePanel, SpecPanel, SummaryPanel, TrustPanel } from './Panels';
import { SqlExplorer } from './SqlExplorer';
import { Settings, ModelPill } from './Settings';
import { Start } from './Start';
import { ErrorBoundary } from './ErrorBoundary';
import { LogsButton, LogsDrawer } from './Logs';

const TABS: { id: PanelId; label: string }[] = [
  { id: 'summary', label: 'Summary' },
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'trust', label: 'Trust' },
  { id: 'sql', label: 'SQL explorer' },
  { id: 'spec', label: 'Mosaic spec' },
  { id: 'profile', label: 'Profile' },
  { id: 'privacy', label: 'Privacy' },
];

export function App() {
  const phase = useApp((s) => s.phase);
  const persona = useApp((s) => s.persona);
  const panel = useApp((s) => s.panel);
  const mode = useApp((s) => s.mode);
  const fileName = useApp((s) => s.fileName);
  const packId = useApp((s) => s.packId);
  const p = PERSONAS[persona];

  useEffect(() => {
    void connectModel();
  }, []);

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line bg-panel px-4">
        <div className="flex items-center gap-2">
          <Logo />
          <span className="font-semibold tracking-tight">DataPier</span>
        </div>
        {fileName && <span className="truncate text-xs text-muted">/ {fileName}</span>}
        <div className="ml-auto flex items-center gap-3">
          {phase === 'ready' && (
            <>
              <label className="flex items-center gap-2 text-xs text-ink-2" title="The Domain pack decides the Definitions, charts and questions. The core knows no domain.">
                Domain pack
                <select value={packId} onChange={(e) => void run('brief.switchPack', { pack: e.target.value })} className="h-7 cursor-pointer rounded-md border border-line bg-panel px-1.5 text-xs">
                  {PACKS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                </select>
              </label>
              <label className="flex items-center gap-2 text-xs text-ink-2">
                View as
                <Segmented<PersonaId> label="View as" value={persona} onChange={(persona) => void run('layout.setPersona', { persona })} options={Object.values(PERSONAS).map((x) => ({ id: x.id, label: x.label, title: x.description }))} />
              </label>
              <label className="flex items-center gap-2 text-xs text-ink-2">
                Questions
                <Segmented<QuestionMode>
                  label="Question mode"
                  value={mode}
                  onChange={(m) => void run('questions.setMode', { mode: m })}
                  options={[
                    { id: 'hybrid', label: 'Hybrid', title: 'Up to 3 questions about what changes the numbers' },
                    { id: 'auto', label: 'Auto', title: 'No questions; everything stays assumed' },
                    { id: 'grill', label: 'Grill', title: 'Ask about every unsettled field' },
                  ]}
                />
              </label>
            </>
          )}
          <UndoButton />
          <LogsButton />
          <ModelPill />
        </div>
      </header>

      {phase !== 'ready' ? (
        <Start />
      ) : (
        <div className={cx('grid min-h-0 flex-1', p.showBrief && p.showChat ? 'grid-cols-[300px_minmax(0,1fr)_360px]' : p.showBrief ? 'grid-cols-[300px_minmax(0,1fr)]' : p.showChat ? 'grid-cols-[minmax(0,1fr)_360px]' : 'grid-cols-[minmax(0,1fr)]')}>
          {p.showBrief && <aside className="min-h-0 overflow-y-auto border-r border-line bg-panel"><ErrorBoundary label="Brief"><BriefPanel /></ErrorBoundary></aside>}
          <main className="flex min-h-0 flex-col">
            {persona !== 'analyst' && (
              <div className="border-b border-line bg-accent-soft px-4 py-1.5 text-xs text-[#1c4f8f]">
                {p.label} layout: {p.description} It is only a starting layout. Every tab and number is the same for everyone.
              </div>
            )}
            <nav className="flex shrink-0 gap-1 overflow-x-auto border-b border-line px-3 pt-2">
              {TABS.map((t) => (
                <button
                  key={t.id}
                  onClick={() => void run('layout.openPanel', { panel: t.id })}
                  className={cx('-mb-px cursor-pointer whitespace-nowrap rounded-t-md border-b-2 px-3 py-1.5 text-[13px]', panel === t.id ? 'border-accent font-medium text-ink' : 'border-transparent text-ink-2 hover:text-ink')}
                >
                  {t.label}
                </button>
              ))}
            </nav>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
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
          </main>
          {p.showChat && <aside className="min-h-0 border-l border-line bg-panel"><ErrorBoundary label="Chat"><Chat /></ErrorBoundary></aside>}
        </div>
      )}
      <ErrorBoundary label="Logs"><LogsDrawer /></ErrorBoundary>
      <Settings />
    </div>
  );
}

function Logo() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden>
      <rect x="2" y="2" width="20" height="20" rx="5" fill="#2a78d6" />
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
