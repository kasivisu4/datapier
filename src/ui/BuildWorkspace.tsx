// Build, around whatever is open: one bar that stays in place, with what it is, the three tabs and what can be done with
// it, and the tab under it. Two levels and no more: a tab, and a line in it that opens.
import { useEffect, useRef, type ReactNode } from 'react';
import { iMay, roleIn, useWorkspace } from '../app/person';
import { useApp } from '../app/store';
import { BUILD_PANELS, tabOf } from '../core/workspaces';
import { run } from '../tools';
import { DiscussButton } from './Discussion';
import { ErrorBoundary } from './ErrorBoundary';
import { Fold } from './Fold';
import { SchemaPanel } from './Panels';
import { PipelinePanel } from './Pipeline';
import { ViewingNow } from './Presence';
import { Button, cx } from './primitives';
import { ProductBar, ProductParts, type BarParts } from './Product';
import { ReviewPanel } from './Review';
import { SpecPanel } from './SpecPanel';
import { ReviewOfVersion } from './VersionReview';
import { ACTION, CombinedPill, MenuButton, SourceBadge, StatePill, UndoButton } from './Shell';

export function BuildWorkspace({ onMenu, children }: { onMenu: () => void; /** What the app says over any page, such as who shared it. */ children?: ReactNode }) {
  const tab = useApp((s) => tabOf(s.panel)), built = useApp((s) => s.built);
  return (
    <>
      <ErrorBoundary label="Data Product"><BuildBar onMenu={onMenu} /></ErrorBoundary>
      {children}
      <div data-build className={cx('min-h-0 flex-1 overflow-y-auto px-6 max-sm:px-4', built ? 'pb-40' : 'pb-10')}>
        <ErrorBoundary key={tab} label="This panel">
          {tab === 'summary' && <ReviewPanel />}
          {tab === 'datasets' && <PipelinePanel />}
          {tab === 'profile' && <SchemaAndGovernance />}
        </ErrorBoundary>
      </div>
    </>
  );
}

/** Build's third tab: every column, the record of the review, and the spec behind each chart, which opens from anywhere in the app. */
function SchemaAndGovernance() {
  const specs = useApp((s) => s.panel === 'spec'), at = useRef<HTMLDivElement>(null);
  useEffect(() => { if (specs) at.current?.scrollIntoView({ block: 'start' }); }, [specs]);
  return (
    <div className="space-y-4 pt-4">
      <SchemaPanel />
      <ReviewOfVersion />
      <div ref={at}><Fold key={specs ? 'specs' : 'own'} label="Chart specs" says="The Mosaic spec behind each chart, to copy or try things in" at={specs}><SpecPanel /></Fold></div>
    </div>
  );
}

/** One bar for all of it: the name and how it stands, the tabs, and the actions. On a narrow page the tabs take a line of their own in it. */
export function BuildBar({ onMenu }: { onMenu: () => void }) {
  const product = useApp((s) => s.product), preview = useWorkspace((s) => s.asViewer);
  return product && !preview ? <ProductParts>{(p) => <Bar onMenu={onMenu} parts={p} />}</ProductParts> : <><OwnBar onMenu={onMenu} />{preview && <ProductBar />}</>;
}
/** Over your own dashboard: nothing is published, and Promote starts a draft. */
function OwnBar({ onMenu }: { onMenu: () => void }) {
  const built = useApp((s) => s.built), several = useApp((s) => (s.combined?.pipeline.sources.length ?? 0) > 1);
  useWorkspace(roleIn);
  const may = built && iMay('draft.create');
  return <Bar onMenu={onMenu} parts={{
    label: 'Your own dashboard', says: '', under: null,
    brief: several ? <CombinedPill bare /> : 'Only you see it',
    actions: may && <Button size="sm" variant="primary" title="Make a draft of a Data Product from this dashboard" onClick={() => useApp.setState({ promoteOpen: true })}>Promote…</Button>,
  }} />;
}

function Bar({ onMenu, parts: p }: { onMenu: () => void; parts: BarParts }) {
  const panel = useApp((s) => s.panel), fileName = useApp((s) => s.fileName), product = useApp((s) => s.product), ready = useApp((s) => s.phase === 'ready');
  return (
    <section aria-label={p.label} className="@container relative z-10 shrink-0 border-b border-line bg-surface text-[13px]">
      <div data-workspace-line className="flex flex-wrap items-center gap-x-5 px-6 max-sm:px-4 @min-[1240px]:flex-nowrap">
        <div className="flex h-11 min-w-0 flex-1 basis-60 items-center gap-2 text-[12px] text-muted">
          <MenuButton onMenu={onMenu} />
          <button type="button" onClick={() => useApp.setState({ buildHome: true })} title="Needs review and curated datasets" className="shrink-0 cursor-pointer text-[12px] font-medium text-ink-2 hover:text-ink">← Build Home</button>
          <span className="min-w-0 max-w-48 shrink truncate text-[13px] font-medium text-ink" title={product?.title ?? fileName}>{product?.title ?? fileName}</span>
          <StatePill />
          {product && <span className="shrink-0 max-md:hidden @min-[1240px]:hidden"><SourceBadge /></span>}
          <span data-stands className="min-w-0 truncate max-sm:hidden">{p.brief}</span>
        </div>
        <nav aria-label="Panels" className="order-last flex basis-full gap-5 overflow-x-auto overflow-y-hidden @min-[1240px]:order-none @min-[1240px]:basis-auto">
          {BUILD_PANELS.map((t) => { const on = tabOf(panel) === t.id; return (
            <button key={t.id} title={t.about} aria-current={on ? 'page' : undefined} onClick={() => void run('layout.openPanel', { panel: t.id })}
              className={cx('-mb-px h-10 cursor-pointer whitespace-nowrap border-b-2 @min-[1240px]:h-11', on ? 'border-ink font-medium text-ink' : 'border-transparent text-ink-2 hover:text-ink')}>{t.label}</button>
          ); })}
        </nav>
        <div className="flex min-h-11 flex-wrap items-center justify-end gap-1.5 @min-[1240px]:flex-1 @min-[1240px]:flex-nowrap">
          <ViewingNow />
          <DiscussButton className={ACTION} />
          {ready && <UndoButton />}
          {p.actions}
        </div>
      </div>
      <div className="max-h-[40vh] overflow-y-auto bg-accent-soft px-6 empty:hidden max-sm:px-4 [&>div:first-child]:border-t-0 [&>div]:mb-2 [&>p:first-child]:border-t-0 [&>p]:mb-2">{p.under}</div>
    </section>
  );
}
