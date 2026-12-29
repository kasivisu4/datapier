// The frame around every workspace: the rail on the left, with the settings at its foot, and each workspace's first line,
// with the data's name and the actions on it. No band across the top: one shell.
import { useState } from 'react';
import { copyFromClickHouse, isGuest, useApp } from '../app/store';
import { liveServer, useConnection } from '../app/connection';
import { canShare } from '../app/cloud';
import { useAutosave } from '../app/autosave';
import { DEMO } from '../app/demo';
import { askToLeaveDemo } from '../app/leavingDemo';
import { iMay, roleIn, seesBuild, useWorkspace } from '../app/person';
import { openBrief } from '../app/products';
import { run } from '../tools';
import { SourcesButton } from './Sources';
import { SETTINGS, WORKSPACES } from '../core/workspaces';
import { setTheme, THEMES, useTheme } from '../app/theme';
import { Icon } from './icons';
import { Mark, Wordmark } from './People';
import { countFlags, useFlags, warnedWords } from './Review';
import { SAVED_WORDS, useModelState } from './SettingsPage';
import { cx, useDismiss } from './primitives';
import { ProductsNav } from './Product';
import { Bell } from './Bell';
import { DiscussButton } from './Discussion';
import { ViewingNow } from './Presence';
import { AccountLine } from './Workspace';

const RAIL_KEY = 'datapier.rail', SETTINGS_KEY = 'datapier.settings';
/** Open where there is room for it, until the person folds or opens it. */
const railStart = () => { const kept = localStorage.getItem(RAIL_KEY); return kept ? kept === 'open' : window.innerWidth >= 1024; };

const ITEM = 'flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-[13px] transition-colors duration-[120ms] disabled:cursor-default disabled:opacity-50';
const QUIET = 'text-ink-2 hover:bg-wash hover:text-ink';

/** Where to go: the three workspaces, published data, the settings and the theme. 240px wide, with the name and the line under it; folded to icons, the mark stands for both. On a phone it opens over the page. */
export function Rail({ picking, over, onClose }: { /** No data is open yet, or other data is being chosen: that is part of Explore. */ picking: boolean; over: boolean; onClose: () => void }) {
  const [open, setOpen] = useState(railStart);
  const place = useApp((s) => s.workspace);
  const settings = useApp((s) => s.settings);
  const empty = useApp((s) => s.phase === 'empty');
  const buildHome = useApp((s) => s.buildHome);
  const workspace = settings ? null : picking && !buildHome && !(empty && place !== 'explore') ? 'explore' : place;
  const loading = useApp((s) => s.phase === 'loading');
  const theme = useTheme((s) => s.theme);
  const saved = useAutosave((s) => s.status), own = useApp((s) => !isGuest(s));
  const role = useWorkspace(roleIn);
  const wide = open || over;
  const fold = () => { localStorage.setItem(RAIL_KEY, open ? 'folded' : 'open'); setOpen(!open); };
  const next = THEMES[(THEMES.findIndex((t) => t.id === theme) + 1) % THEMES.length];
  return (
    <>
      {over && <div className="fixed inset-0 z-40 bg-black/30 sm:hidden" onClick={onClose} />}
      <aside className={cx('flex shrink-0 flex-col overflow-y-auto border-r border-line bg-rail p-2 transition-[width] duration-150 ease-out', over ? 'fixed inset-y-0 left-0 z-50 w-[240px]' : cx('max-sm:hidden', open ? 'w-[240px]' : 'w-14'))}>
        <div className={cx('flex h-8 shrink-0 items-center', wide ? 'pl-2.5 pr-1.5' : 'mb-3 justify-center')}>
          {wide ? <span className="flex-1 text-[19px] leading-none"><Wordmark /></span> : <Mark size={22} label="DataPier" />}
          {open && !over && <button className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-wash hover:text-ink" onClick={fold} aria-label="Fold the menu" title="Fold the menu"><Icon name="fold" /></button>}
        </div>
        {/* zinc-500 and zinc-400. Tailwind's dark: follows the computer's theme, not the one chosen here; light-dark() does. */}
        {wide && <p className="mb-3.5 mt-[3px] shrink-0 whitespace-nowrap border-b border-line/80 pb-3.5 pl-2.5 text-[10px] font-medium uppercase leading-[12px] tracking-[0.085em] text-[color:light-dark(var(--color-zinc-500),var(--color-zinc-400))]">Data to decisions</p>}
        <nav aria-label="Workspaces" className="space-y-0.5">
          {WORKSPACES.filter((w) => w.id !== 'build' || seesBuild(role)).map((w) => (
            <button
              key={w.id} disabled={loading} title={wide ? w.about : `${w.label}: ${w.about}`} aria-label={w.label} aria-current={workspace === w.id ? 'page' : undefined}
              onClick={() => {
                onClose();
                if (picking) { useConnection.setState({ step: 'closed' }); useApp.setState({ choosing: false, error: null, datasetChoice: null, settings: null }); }
                if (w.id === 'brief') void openBrief();
                else if (w.id === 'build' && place === 'build' && !empty) useApp.setState({ buildHome: true });
                else void run('layout.openWorkspace', { workspace: w.id });
              }}
              className={cx(ITEM, workspace === w.id ? 'border border-line bg-panel font-medium text-ink' : cx('border border-transparent', QUIET))}
            >
              <Icon name={w.id} />{wide && w.label}
            </button>
          ))}
        </nav>
        <div className={wide ? 'mt-6' : 'mt-4 border-t border-line pt-3'}>
          <ProductsNav wide={wide} onGo={onClose} />
        </div>
        <div className="mt-auto space-y-0.5 pt-6">
          <Bell wide={wide} item={cx(ITEM, QUIET)} onGo={onClose} />
          <SettingsNav wide={wide} onGo={onClose} />
          <button className={cx(ITEM, QUIET)} onClick={() => setTheme(next.id)} aria-label={`Theme: ${THEMES.find((t) => t.id === theme)!.label}. Change to ${next.label}`} title={`Change to ${next.label}`}>
            <Icon name="theme" />{wide && <>Theme <span className="ml-auto text-[12px] text-muted">{THEMES.find((t) => t.id === theme)!.label}</span></>}
          </button>
          {wide && DEMO && <p className="flex items-center justify-between gap-2 px-2.5 pb-1.5 pt-1 text-[12px] text-muted">Nothing here is kept<button className="cursor-pointer font-medium text-ink underline decoration-edge underline-offset-[3px] hover:decoration-ink" title="Ends the demo" onClick={askToLeaveDemo}>Sign in</button></p>}
          {wide && !DEMO && own && saved !== 'off' && <p className="px-2.5 pb-1.5 pt-1 text-[12px] text-muted" role="status">{SAVED_WORDS[saved]}</p>}
          <AccountLine wide={wide} onGo={onClose} />
          {!wide && <button className={cx(ITEM, QUIET)} onClick={fold} aria-label="Open the menu" title="Open the menu"><Icon name="fold" /></button>}
        </div>
      </aside>
    </>
  );
}

/** The settings, folded into one line that says whether a model is connected. Its sections open on their page. Folded to icons, the icon goes there directly. */
function SettingsNav({ wide, onGo }: { wide: boolean; onGo: () => void }) {
  const at = useApp((s) => s.settings);
  const { dot, words } = useModelState();
  const [open, setOpen] = useState(() => localStorage.getItem(SETTINGS_KEY) === 'open');
  const go = (section: (typeof SETTINGS)[number]['id']) => { onGo(); void run('layout.openSettings', { section }); };
  if (!wide) return (
    <button className={cx(ITEM, 'relative', at ? 'bg-panel text-ink' : QUIET)} aria-label="Settings" title={`Settings. Model: ${words}`} aria-current={at ? 'page' : undefined} onClick={() => go('model')}>
      <Icon name="settings" /><span aria-hidden className={cx('absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full', dot)} />
    </button>
  );
  const toggle = () => { localStorage.setItem(SETTINGS_KEY, open ? 'folded' : 'open'); setOpen(!open); };
  return (
    <div>
      <button className={cx(ITEM, at ? 'font-medium text-ink' : QUIET)} aria-expanded={open} title={`Settings. Model: ${words}`} onClick={toggle}>
        <Icon name="settings" />Settings
        {!open && <span aria-hidden className={cx('h-1.5 w-1.5 rounded-full', dot)} />}
        <span aria-hidden className={cx('ml-auto text-[11px] text-muted transition-transform duration-150', open && 'rotate-90')}>▸</span>
      </button>
      {open && (
        <nav aria-label="Settings" className="mb-1 ml-[17px] border-l border-line pl-2">
          {SETTINGS.map((s) => (
            <button key={s.id} title={s.about} aria-label={s.label} aria-current={at === s.id ? 'page' : undefined} onClick={() => go(s.id)} className={cx('flex h-7 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-[12px]', at === s.id ? 'bg-panel font-medium text-ink' : QUIET)}>
              {s.label}
              {s.id === 'model' && <span className="ml-auto flex min-w-0 items-center gap-1.5 font-normal text-muted"><span aria-hidden className={cx('h-1.5 w-1.5 shrink-0 rounded-full', dot)} /><span className="max-w-20 truncate">{words}</span></span>}
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}

/** Quiet actions on the workspace's own line: no box until pointed at. */
export const ACTION = 'flex h-7 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-2 text-[13px] text-ink-2 transition-colors duration-[120ms] hover:bg-wash hover:text-ink';

/** On a phone the rail is put away: this opens it. Elsewhere it isn't drawn. */
export const MenuButton = ({ onMenu }: { onMenu: () => void }) => (
  <button className="-ml-1.5 flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-ink-2 hover:bg-wash sm:hidden" aria-label="Open the menu" onClick={onMenu}><Icon name="menu" /></button>
);

/**
 * The first line of Explore and Brief (Build has a bar of its own, BuildWorkspace), on its own background with no border: the data's name and where its rows are, and what
 * acts on the page. Part of the page, not a band over it. The rail already says which workspace it is.
 */
export function WorkspaceLine({ onMenu, status, more }: { onMenu: () => void; /** Explore's trust goes here, and its ⋯ menu at the end. */ status: (el: HTMLElement | null) => void; more: (el: HTMLElement | null) => void }) {
  const { phase, workspace, answersOpen: answers, fileName, built, profile, product, repair } = useApp();
  useWorkspace(roleIn); // Promote comes and goes with it.
  return (
    <div data-workspace-line className="flex h-11 shrink-0 items-center gap-3 px-6 max-sm:px-4">
      <MenuButton onMenu={onMenu} />
      <div className="flex min-w-0 items-center gap-2 text-[12px] text-muted">
        <span className="min-w-0 max-w-48 truncate font-medium text-ink-2" title={fileName}>{product?.title ?? fileName}</span>
        {(product || workspace === 'brief' || profile?.live) && <span className="shrink-0 max-md:hidden"><SourceBadge /></span>}
        {profile?.totalRows && (
          <span className="shrink-0 rounded bg-warn-soft px-1.5 py-0.5 text-[11px] text-warn max-md:hidden" title="Only these rows were loaded. Every chart and number is about them, not the whole dataset.">
            First {profile.rows.toLocaleString('en-US')} of {profile.totalRows.toLocaleString('en-US')} rows
          </span>
        )}
        {workspace === 'explore' && <span ref={status} className="contents" />}
        {workspace === 'explore' && built && !product && <CombinedPill />}
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-1">
        <ViewingNow />
        <DiscussButton className={ACTION} />
        {phase === 'ready' && workspace !== 'brief' && <UndoButton />}
        {workspace === 'explore' && built && (!product || repair) && <SourcesButton className={ACTION} />}
        {workspace === 'explore' && built && !product && iMay('draft.create') && (
          <button onClick={() => useApp.setState({ promoteOpen: true })} title="Make a draft of a Data Product from this dashboard" className={cx(ACTION, 'font-medium text-ink')}><Icon name="products" size={14} />Promote</button>
        )}
        {workspace === 'explore' && built && canShare && !profile?.live && !product && (
          <button onClick={() => useApp.setState({ shareOpen: true })} title="Make a link to this dashboard and its data" aria-label="Share" className={ACTION}><Icon name="link" size={14} /><span className="max-sm:hidden">Share</span></button>
        )}
        {workspace === 'explore' && built && (
          <button onClick={() => void run('layout.focus', { on: true })} title="Only the dashboard, with the menus away. Esc leaves" aria-label="Full screen" className={ACTION}><Icon name="expand" size={14} /><span className="max-sm:hidden">Full screen</span></button>
        )}
        {workspace === 'brief' && built && (
          <>
            <button onClick={() => void run('layout.focus', { on: true })} title="Only the dashboard, in larger type. ← and → go from chart to chart, Esc leaves" aria-label="Present" className={ACTION}><Icon name="present" size={14} /><span className="max-sm:hidden">Present</span></button>
            {/* One control with two states: the dashboard alone, or the answers beside it. */}
            <button onClick={() => void run('layout.openAnswers', { open: !answers })} aria-expanded={answers} aria-label={answers ? 'Hide answers' : 'Show answers'} title={answers ? 'Fold the answers: the dashboard gets the full width (Esc)' : 'Questions and answers, beside the dashboard'} className={cx(ACTION, answers && 'bg-wash text-ink')}><Icon name="ask" size={14} /><span className="max-sm:hidden">{answers ? 'Hide answers' : 'Show answers'}</span></button>
          </>
        )}
        {workspace === 'explore' && <span ref={more} className="contents" />}
      </div>
    </div>
  );
}

/** What several sources became, while nobody has checked how they were put together, and the way to have it checked. */
export function CombinedPill({ bare = false }: { /** Without the link: Build has Promote beside it. */ bare?: boolean }) {
  const several = useApp((s) => (s.combined?.pipeline.sources.length ?? 0) > 1);
  useWorkspace(roleIn);
  if (!several) return null;
  return (
    <span data-combined className="flex shrink-0 items-center gap-2">
      <span title="DataPier counted every step, and nobody has checked that these sources belong together" className="rounded bg-warn-soft px-1.5 py-0.5 text-[11px] font-medium text-warn">Combined · Unverified</span>
      {!bare && iMay('draft.create') && <button onClick={() => useApp.setState({ promoteOpen: true })} className="cursor-pointer font-medium text-ink underline decoration-edge underline-offset-[3px] hover:decoration-ink max-md:hidden">Send to Build for review</button>}
    </span>
  );
}

/** Whether it is published, and how far its data is from ready, beside its name. */
export function StatePill() {
  const product = useApp((s) => s.product), is = product?.kind === 'published' ? 'Published' : product?.at.submitted ? 'In review' : 'Draft';
  const checked = useApp((s) => s.checks.length > 0);
  const { failed, warned } = countFlags(useFlags());
  return <span className="flex h-6 shrink-0 items-center rounded-full border border-line px-2.5 text-[12px] text-ink-2">{is}{checked && (failed ? ` · ${failed} failed ${failed === 1 ? 'check' : 'checks'}` : warned ? ` · ${warnedWords(warned)}` : ' · checks passed')}</span>;
}

/**
 * Where the rows are: Live (in ClickHouse, every chart a query there) or Loaded (in this browser), and how many.
 * A Live dataset offers to copy its rows in, for what only works on Loaded data.
 */
export function SourceBadge() {
  const profile = useApp((s) => s.profile);
  const liveSql = useApp((s) => s.liveSql);
  const kept = useApp((s) => s.keptRows);
  const product = useApp((s) => s.product);
  const [open, setOpen] = useState(false);
  const box = useDismiss<HTMLSpanElement>(open, () => setOpen(false));
  if (!profile) return null;
  const all = profile.rows.toLocaleString('en-US'), left = kept == null ? 0 : profile.rows - kept;
  // The rows the charts use, so this agrees with them, and how many there are when some are left out.
  const rows = left > 0 ? `${kept!.toLocaleString('en-US')} of ${all}` : all;
  const why = left > 0 ? ` ${left.toLocaleString('en-US')} rows are left out by the definitions. Build shows them.` : '';
  if (product) {
    return <span className="shrink-0 rounded bg-wash px-1.5 py-0.5 text-[11px] text-ink-2" title={`The data of ${product.kind === 'draft' ? 'the draft of ' : ''}version ${product.at.version} of ${product.title}, copied to this browser.${why}`}>{product.kind === 'draft' ? `Draft of v${product.at.version}` : `v${product.at.version}`} · {rows} rows</span>;
  }
  if (!profile.live) {
    return <span className="shrink-0 rounded bg-wash px-1.5 py-0.5 text-[11px] text-ink-2" title={`The rows are in this browser. Every chart and number runs here.${why}`}>Loaded{profile.totalRows ? '' : ` · ${rows} rows`}</span>;
  }
  return (
    <span ref={box} className="relative shrink-0">
      <button
        onClick={() => setOpen(!open)} aria-expanded={open}
        title={`The rows stay in ClickHouse (${liveServer()}). Every chart and number is a read-only query there.${why}`}
        className="cursor-pointer rounded bg-wash px-1.5 py-0.5 text-[11px] font-medium text-good"
      >
        ● Live · {rows} rows
      </button>
      {open && (
        <div className="absolute left-0 top-7 z-40 w-72 menu p-3 text-xs">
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

export function UndoButton() {
  const canUndo = useApp((s) => s.history.past.length > 0);
  // Nothing to take back, nothing to show.
  if (!canUndo) return null;
  return (
    <button
      onClick={() => void run('history.undo', {})}
      title="Undo the last change to the definitions or the dashboard"
      className={ACTION}
    >
      ↶ Undo
    </button>
  );
}
