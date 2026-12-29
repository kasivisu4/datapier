import { useEffect, useRef, useState } from 'react';
import { connectModel, goBack, isGuest, letGo, loadDataset, openShared, openWorkspace, useApp } from '../app/store';
import { fetchShare } from '../app/cloud';
import { startFilterLink } from '../app/filterLink';
import './exportScreen';
import { DownloadSaid } from './Blocks';
import { startAutosave } from '../app/autosave';
import { DEMO } from '../app/demo';
import { PACKS } from '../domain';
import { openPublished, useProducts } from '../app/products';
import { productIdIn, shareIdIn } from '../core/share';
import { run } from '../tools';
import { useLog } from '../app/log';
import { useWorkspace } from '../app/person';
import { startWorkspaces } from '../app/workspace';
import { reconnectRunner } from '../app/runner';
import { resumeTraining } from '../app/training';
import { cx } from './primitives';
import { Brief } from './Brief';
import { BriefPanel } from './BriefPanel';
import { LeaveDemoDialog } from './LeaveDemo';
import { HistoryDrawer } from './Chat';
import { CommandBar } from './CommandBar';
import { Dashboard } from './Dashboard';
import { PrivacyPanel, SchemaPanel } from './Panels';
import { ReviewPanel } from './Review';
import { SpecPanel } from './SpecPanel';
import { SqlExplorer } from './SqlExplorer';
import { Settings } from './Settings';
import { SettingsPage } from './SettingsPage';
import { ConnectionDialog } from './Connection';
import { BriefHome } from './BriefHome';
import { PromoteDialog } from './Promote';
import { ProductBar, SentBack } from './Product';
import { RefreshDialog } from './Refresh';
import { ShareDialog } from './ShareDialog';
import { Start } from './Start';
import { LoadingDashboard } from './Sketch';
import { ErrorBoundary } from './ErrorBoundary';
import { LogsDrawer } from './Logs';
import { Icon } from './icons';
import { DatasetsPanel } from './Datasets';
import { SourcesDialog } from './Sources';
import { BuildTabs, MenuButton, Rail, WorkspaceLine } from './Shell';
import { SetupCard, TrainingStrip } from './Setup';
import { startDiscussion } from '../app/discussion';
import { DiscussionDrawer } from './Discussion';
import { Welcome } from './Welcome';

/** @guide home 0 Your data, with the working shown
 * DataPier turns a file into a dashboard in your browser. You can see what every number means, and change anything by hand, in words, or with Claude.
 *
 * [Make your first dashboard](start) [Connect Claude](agents)
 */

/** @guide start 40 Find your way around
 * Three workspaces, in the menu on the left. All three show the same data and the same definitions.
 *
 * {{workspaces}}
 *
 * Build has a tab for each job:
 *
 * {{panels}}
 *
 * The model and every other setting are under [[Settings]], at the bottom of that menu.
 */

/** @guide start 42 Show only the charts
 * [[Full screen]], at the top of Explore, puts every menu and bar away, for thinking or for sharing your screen on a call. What is assumed or a draft still says so. Press Esc to leave.
 *
 * In Brief, [[Present]] does the same in larger type. Click a chart, or press → and ←, to light up one at a time.
 */

/** Everyone signs in first, in every workspace, or tries the demo. */
export function App() {
  const ready = useWorkspace((s) => s.status === 'ready');
  useEffect(startWorkspaces, []);
  return ready ? <Inside /> : <Welcome />;
}

function Inside() {
  const phase = useApp((s) => s.phase);
  const choosing = useApp((s) => s.choosing);
  const workspace = useApp((s) => s.workspace);
  const panel = useApp((s) => s.panel);
  const settings = useApp((s) => s.settings);
  const [dock, setDock] = useState<HTMLElement | null>(null);
  /** Where Explore puts its trust and its ⋯ menu: on the workspace's own line. */
  const [status, setStatus] = useState<HTMLElement | null>(null), [more, setMore] = useState<HTMLElement | null>(null);
  const focus = useApp((s) => s.focus);
  const built = useApp((s) => s.built);
  const progress = useApp((s) => s.progress);
  const [menu, setMenu] = useState(false);
  const [definitions, setDefinitions] = useState(false);
  const loading = phase === 'loading';
  const picking = phase === 'empty' || (choosing && !loading);
  /** Focus mode puts the menus away, but never while choosing data. */
  const hidden = focus && !picking;
  /** Brief: the dashboard as a page to read, with questions and answers beside it. */
  const reading = workspace === 'brief';

  useEffect(startDiscussion, []);
  // Before the link below opens anything, which may rewrite the address.
  useEffect(startFilterLink, []);

  useEffect(() => {
    void connectModel();
    void reconnectRunner().then(resumeTraining);
  }, []);

  // A share link: opened on load, and when one is pasted into a tab that already has the app.
  const openedShare = useApp((s) => s.openedShare), guest = useApp((s) => !!s.openedShare || s.product?.kind === 'draft'), own = useApp((s) => !isGuest(s));
  const opening = useRef<string | null>(null);
  useEffect(() => {
    const open = () => {
      const product = productIdIn(location.hash);
      if (product && opening.current !== product) {
        opening.current = product;
        return void openPublished(product).catch((e: Error) => useApp.setState((s) => (s.phase === 'empty' ? { error: e.message } : {}))).finally(() => { opening.current = null; });
      }
      const id = shareIdIn(location.hash);
      // Once at a time: effects run twice in development, and two loads would fight over one table.
      if (!id || opening.current === id) return;
      opening.current = id;
      void openShared(() => fetchShare(id)).finally(() => { opening.current = null; });
    };
    // Work saved in this browser comes back, unless a link was opened to see something else.
    const link = shareIdIn(location.hash) ?? productIdIn(location.hash);
    void startAutosave(!link);
    const [pack] = PACKS.filter((p) => p.samples.length);
    if (DEMO && useApp.getState().phase === 'empty') void loadDataset({ name: pack.samples[0].fileName, url: pack.samples[0].url }, pack.id);
    open();
    window.addEventListener('hashchange', open);
    return () => window.removeEventListener('hashchange', open);
  }, []);

  // A Viewer with nothing of their own open starts where there is something to read.
  const reads = useWorkspace((s) => s.current?.role === 'viewer'), published = useProducts((s) => s.lines.some((l) => l.versions.some((v) => v.state === 'published')));
  useEffect(() => { if (reads && published && useApp.getState().phase === 'empty') openWorkspace('brief'); }, [reads, published]);

  // Esc goes back one step: let go of a chart and close its options, leave the settings or Focus mode, then fold Brief's answers.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open], [role="dialog"]') || useLog.getState().open) return;
      const s = useApp.getState();
      if (s.selectedTile && !s.settings) letGo();
      else goBack();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="flex h-full flex-col">
        <div className="flex min-h-0 flex-1">
          {!hidden && <ErrorBoundary label="Menu"><Rail picking={picking} over={menu} onClose={() => setMenu(false)} /></ErrorBoundary>}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {/* No data to name yet: only a phone needs a line, for the menu the rail is folded into. */}
            {!hidden && (picking || loading || settings) && (
              <div className="flex h-11 shrink-0 items-center gap-2 px-4 sm:hidden">
                <MenuButton onMenu={() => setMenu(true)} />
                <span className="text-[13px] font-medium">{settings ? 'Settings' : loading ? 'Loading…' : reading ? 'Brief' : 'Explore'}</span>
                {picking && !reading && !settings && <span className="ml-auto text-[12px] text-muted">Nothing uploaded</span>}
              </div>
            )}
            {hidden && (
              <button onClick={() => void run('layout.focus', { on: false })} title="Back to the menus (Esc)" className="fixed right-4 top-3 z-30 flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-line bg-panel px-3 text-[12px] text-ink-2 hover:text-ink">
                <Icon name="leave" size={14} />{reading ? 'Stop presenting' : 'Leave full screen'}
              </button>
            )}
            {settings && !loading ? (
              <main className="min-h-0 flex-1 overflow-y-auto"><ErrorBoundary label="Settings"><SettingsPage at={settings} /></ErrorBoundary></main>
            ) : picking ? (
              <main className="min-h-0 flex-1 overflow-y-auto">{phase === 'empty' && reading ? <ErrorBoundary label="Brief"><BriefHome /></ErrorBoundary> : <><ErrorBoundary label="Sent back"><SentBack /></ErrorBoundary><ErrorBoundary label="Your data"><Start /></ErrorBoundary></>}</main>
            ) : loading ? (
              <main className="min-h-0 flex-1 overflow-y-auto p-4"><LoadingDashboard progress={progress} /></main>
            ) : (
              <div className="flex min-h-0 flex-1">
                {!focus && definitions && workspace === 'explore' && <DefinitionsAside onClose={() => setDefinitions(false)} />}
                <main className={cx('relative flex min-h-0 min-w-0 flex-1 flex-col', reading && 'bg-reading')}>
                  {!hidden && <WorkspaceLine onMenu={() => setMenu(true)} status={setStatus} more={setMore} />}
                  {!focus && <ErrorBoundary label="Data Product"><ProductBar /></ErrorBoundary>}
                  {workspace === 'explore' && !focus && own && <ErrorBoundary label="Sent back"><SentBack /></ErrorBoundary>}
                  {openedShare && !focus && (
                    <div className="border-b border-line bg-accent-soft px-4 py-1.5 text-xs text-ink-2">
                      <b className="font-medium text-ink">{openedShare}</b> was shared with you. Explore it freely: what you change stays on your screen.
                    </div>
                  )}
                  {built && !focus && <ErrorBoundary label="Training"><TrainingStrip /></ErrorBoundary>}
                  {reading ? <ErrorBoundary label="Brief"><Brief /></ErrorBoundary> : (
                    <div className={cx('min-h-0 flex-1 overflow-y-auto', panel === 'dashboard' ? cx('px-6 max-sm:px-4', guest && !focus ? 'pt-4' : 'pt-1', built && 'pb-40') : 'px-6 pb-10 pt-1 max-sm:px-4')}>
                      {workspace === 'build' && <BuildTabs />}
                      <ErrorBoundary key={panel} label="This panel">
                        {panel === 'summary' && <ReviewPanel />}
                        {panel === 'dashboard' && <Dashboard dock={dock} status={status} more={more} onDefinitions={() => setDefinitions(!definitions)} />}
                        {panel === 'datasets' && <DatasetsPanel />}
                        {panel === 'sql' && <SqlExplorer />}
                        {panel === 'spec' && <SpecPanel />}
                        {panel === 'profile' && <SchemaPanel />}
                        {panel === 'privacy' && <PrivacyPanel />}
                      </ErrorBoundary>
                    </div>
                  )}
                  {built && panel === 'dashboard' && !reading && <ErrorBoundary label="Model setup"><SetupCard /></ErrorBoundary>}
                  {built && !reading && <ErrorBoundary label="Prompt"><CommandBar /></ErrorBoundary>}
                </main>
                {/* A chart's options go here, beside the page that scrolls (ChartInspector). */}
                <div ref={setDock} className="contents" />
                {!reading && <ErrorBoundary label="Conversation"><HistoryDrawer /></ErrorBoundary>}
                <ErrorBoundary label="Discussion"><DiscussionDrawer /></ErrorBoundary>
              </div>
            )}
          </div>
        </div>
      <ErrorBoundary label="Logs"><LogsDrawer /></ErrorBoundary>
      <Settings />
      <ConnectionDialog />
      <ErrorBoundary label="Sharing"><ShareDialog /></ErrorBoundary>
      <ErrorBoundary label="Data sources"><SourcesDialog /></ErrorBoundary>
      <ErrorBoundary label="Promote"><PromoteDialog /></ErrorBoundary>
      <ErrorBoundary label="Refresh"><RefreshDialog /></ErrorBoundary>
      <LeaveDemoDialog />
      <DownloadSaid />
    </div>
  );
}

/** What the numbers mean, beside Explore's canvas. It opens from Draft, on the line at the top. In Build, the review has them. */
function DefinitionsAside({ onClose }: { onClose: () => void }) {
  return (
    <aside aria-label="Definitions" className="relative w-[300px] shrink-0 overflow-y-auto border-r border-line bg-panel max-sm:fixed max-sm:inset-0 max-sm:z-40 max-sm:w-full">
      <button onClick={onClose} className="absolute right-2 top-3 z-10 cursor-pointer rounded px-1.5 text-xs text-muted hover:bg-wash hover:text-ink" aria-label="Fold the definitions" title="Fold the definitions">⟨</button>
      <ErrorBoundary label="Definitions"><BriefPanel /></ErrorBoundary>
    </aside>
  );
}
