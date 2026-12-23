import { useEffect, useMemo, useState } from 'react';
import { fieldTypes, setChapter, useApp, usePack, useTiles, viewFor } from '../app/store';
import { run } from '../tools';
import { unsettledMeaning } from '../core/chapters';
import { optionLabel } from '../core/brief';
import { buildSpec, drawFactsOf } from '../spec/buildSpec';
import { MosaicChart } from './Charts';
import { Mast } from './Mast';
import { SettleColumn, SettleTally } from './Settle';
import { SummaryPanel, PrivacyPanel, ProfilePanel } from './Panels';
import { SpecPanel } from './SpecPanel';
import { SqlExplorer } from './SqlExplorer';
import { Dashboard } from './Dashboard';
import { ErrorBoundary } from './ErrorBoundary';
import { Button, cx } from './primitives';
import { int, money, pct } from './format';
import { query } from '../engine/duckdb';
import { quoteIdent } from '../core/pack';
import { Shimmer } from './Sketch';
import type { PanelId } from '../core/personas';

/** Loaded document: mast + chapter body. Tools panels replace the chart pane; Settle stays when meaning is open. */
export function LoadedDesk() {
  const chapter = useApp((s) => s.chapter);
  const toolPanel = useApp((s) => s.toolPanel);
  const persona = useApp((s) => s.persona);
  const brief = useApp((s) => s.history.present.brief);
  const checks = useApp((s) => s.checks);
  const unsettled = unsettledMeaning(brief).length;
  const failed = checks.some((c) => c.status === 'failed');
  const showSettle = unsettled > 0 || failed || chapter === 'settle';

  // Analyst settle/desk: two panes. Exec desk: summary. Data analyze: suggestions. Tools override the right pane.
  const useTwoPane =
    (chapter === 'settle' || chapter === 'desk') &&
    (persona === 'analyst' || persona === 'risk' || (persona === 'data' && showSettle)) &&
    !toolPanel;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4 pb-40">
      <Mast />
      {chapter === 'understand' && !toolPanel && <UnderstandChapter />}
      {chapter === 'analyze' && !toolPanel && <AnalyzeChapter />}
      {(chapter === 'settle' || chapter === 'desk') && !toolPanel && persona === 'executive' && (
        <ExecDesk showSettle={showSettle} />
      )}
      {useTwoPane && <AnalystDesk showSettle={showSettle} />}
      {chapter === 'desk' && !toolPanel && persona === 'data' && !showSettle && (
        <AnalyzeChapter />
      )}
      {toolPanel && (
        <div className={cx('grid gap-4', showSettle ? 'lg:grid-cols-[440px_1fr]' : '')}>
          {showSettle && <SettleColumn />}
          <div className="min-w-0">
            <ToolPane panel={toolPanel} />
          </div>
        </div>
      )}
    </div>
  );
}

function ToolPane({ panel }: { panel: PanelId }) {
  return (
    <ErrorBoundary key={panel} label="This panel">
      {panel === 'summary' && <SummaryPanel />}
      {panel === 'dashboard' && <Dashboard />}
      {panel === 'sql' && <SqlExplorer />}
      {panel === 'spec' && <SpecPanel />}
      {panel === 'profile' && <ProfilePanel />}
      {panel === 'privacy' && <PrivacyPanel />}
    </ErrorBoundary>
  );
}

function ExecDesk({ showSettle }: { showSettle: boolean }) {
  return (
    <div className={cx('grid gap-4', showSettle ? 'lg:grid-cols-[440px_1fr]' : '')}>
      {showSettle && <SettleColumn />}
      <div className="min-w-0 max-w-[68ch]">
        {!showSettle && <SettleTally onOpen={() => setChapter('settle')} />}
        <SummaryPanel />
        <p className="mt-4">
          <button
            type="button"
            className="cursor-pointer text-[13px] text-ink underline underline-offset-2"
            onClick={() => useApp.setState({ toolPanel: 'dashboard', panel: 'dashboard' })}
          >
            Show the chart
          </button>
        </p>
      </div>
    </div>
  );
}

function AnalystDesk({ showSettle }: { showSettle: boolean }) {
  return (
    <div className={cx('grid gap-4', showSettle ? 'lg:grid-cols-[440px_1fr]' : '')}>
      {showSettle ? <SettleColumn /> : <SettleTally onOpen={() => setChapter('settle')} />}
      <LeadChartPane />
    </div>
  );
}

/** Pick the pack chart whose uses overlap unsettled meaning fields the most; fall back to the first. */
function useLeadTile() {
  const brief = useApp((s) => s.history.present.brief);
  const pack = usePack();
  const tiles = useTiles();
  const leadTile = useApp((s) => s.leadTile);
  const charts = useMemo(() => pack.charts(brief), [pack, brief]);
  const unsettled = useMemo(() => new Set(unsettledMeaning(brief).map((f) => f.id)), [brief]);

  const pick = useMemo(() => {
    if (leadTile && tiles.some((t) => t.id === leadTile)) return leadTile;
    let best = charts[0]?.id;
    let bestScore = -1;
    for (const c of charts) {
      const score = c.uses.filter((u) => unsettled.has(u)).length;
      if (score > bestScore) { bestScore = score; best = c.id; }
    }
    const tile = tiles.find((t) => t.id === best || t.source.kind === 'brief' && 'chart' in t.source && (t.source as { chart?: string }).chart === best);
    // Pack charts become tiles with the same id.
    return tiles.find((t) => t.id === best)?.id ?? tiles[0]?.id ?? null;
  }, [charts, unsettled, tiles, leadTile]);

  return { pick, charts };
}

function LeadChartPane() {
  const brief = useApp((s) => s.history.present.brief);
  const pack = usePack();
  const tiles = useTiles();
  const version = useApp((s) => s.viewVersion);
  const measuring = useApp((s) => s.measuring);
  const tileFacts = useApp((s) => s.tileFacts);
  const settleFocus = useApp((s) => s.settleFocus);
  const { pick, charts } = useLeadTile();
  const profile = useApp((s) => s.profile);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const fields = useMemo(() => fieldTypes(), [brief, profile]);
  const drawFacts = useMemo(
    () => Object.fromEntries(Object.entries(tileFacts).map(([id, f]) => [id, drawFactsOf(f)])),
    [tileFacts],
  );

  const built = useMemo(() => {
    if (!pick) return null;
    return buildSpec(pack, brief, tiles.filter((t) => t.id === pick), 720, drawFacts, fields, viewFor, {});
  }, [pack, brief, tiles, pick, drawFacts, fields, version]);

  const chart = built?.charts[0];
  const packChart = charts.find((c) => c.id === pick) ?? charts[0];
  const others = charts.filter((c) => c.id !== (packChart?.id ?? pick));

  const focusField = settleFocus ? brief.fields[settleFocus] : unsettledMeaning(brief)[0];
  const impact = focusField?.impact;
  const headline = impact && focusField?.value != null ? impact.values[focusField.value] : null;

  const kpiDefs = useMemo(() => pack.kpis(brief), [pack, brief]);
  const [kpiVals, setKpiVals] = useState<Record<string, unknown> | null>(null);
  useEffect(() => {
    let alive = true;
    if (!kpiDefs.length) { setKpiVals({}); return; }
    const select = kpiDefs.map((k, i) => `${k.sql} AS k${i}`).join(', ');
    void query(`SELECT ${select} FROM ${quoteIdent(pack.viewName)}`, 'Lead KPIs')
      .then(([r]) => { if (alive) setKpiVals(r ?? {}); })
      .catch(() => alive && setKpiVals(null));
    return () => { alive = false; };
  }, [kpiDefs, pack.viewName, version]);

  const unsettledUses = (packChart?.uses ?? []).filter((u) => brief.fields[u]?.status !== 'confirmed');
  const why = (c: { id: string; title: string; uses: string[] }) => {
    const open = c.uses.filter((u) => brief.fields[u]?.affectsNumbers && brief.fields[u]?.status !== 'confirmed');
    if (!c.uses.length) return 'no definition';
    if (open.length) return 'uses open definitions';
    if (c.uses.some((u) => brief.fields[u]?.kind === 'role')) return 'a mapped column';
    return 'same definitions';
  };
  const formatKpi = (v: unknown, f: 'int' | 'money' | 'pct' | 'number') =>
    f === 'int' ? int(Number(v)) : f === 'money' ? money(Number(v)) : f === 'pct' ? pct(Number(v)) : v == null ? '–' : String(v);
  const headlineShown = headline != null
    ? (impact?.unit === '%' ? pct(headline) : impact?.unit === 'count' ? int(headline) : String(headline))
    : kpiDefs[0] && kpiVals ? formatKpi(kpiVals.k0, kpiDefs[0].format) : null;

  return (
    <section
      className="min-w-0 rounded-[6px] border border-line bg-panel p-3 outline outline-2 outline-ink outline-offset-0"
      aria-label="Lead chart"
    >
      <div className="mb-2">
        <div className="text-[28px] font-semibold leading-[1.1] tabular-nums">
          {headlineShown ?? <Shimmer className="w-24" />}
        </div>
        <div className="mt-0.5 text-[13px] text-ink-2">
          {impact?.metric ?? kpiDefs[0]?.label ?? 'Headline'}
        </div>
        <div className="mt-1 text-[13px] text-muted tabular-nums">
          {kpiVals ? (
            kpiDefs.map((k, i) => (
              <span key={k.label}>
                {i > 0 && ' · '}
                {formatKpi(kpiVals[`k${i}`], k.format)} {k.label.toLowerCase()}
              </span>
            ))
          ) : <Shimmer className="w-64" />}
        </div>
      </div>

      <h3 className="mt-3 text-[14px] font-medium">{packChart?.title ?? chart?.title ?? 'Chart'}</h3>
      {unsettledUses[0] && (
        <p className="mt-1 mb-2.5 text-[12px]">
          <span className="font-medium text-warn">Assumed</span>
          {' · '}
          <button
            type="button"
            className="cursor-pointer text-ink underline underline-offset-2"
            onClick={() => useApp.setState({ settleFocus: unsettledUses[0], chapter: 'settle' })}
          >
            {brief.fields[unsettledUses[0]]?.label ?? unsettledUses[0]}
          </button>
        </p>
      )}

      <div className="h-[420px] overflow-hidden rounded-[6px] border border-line bg-surface">
        {chart && !chart.query && !chart.list ? (
          <MosaicChart
            spec={chart.spec}
            version={version}
            wait={measuring && !tileFacts[pick!]}
            width={680}
            frame={{ height: 400, marginTop: 16, marginBottom: 28 }}
          />
        ) : measuring || !chart ? (
          <div className="flex h-full items-center justify-center text-[13px] text-muted">Drawing…</div>
        ) : (
          <div className="p-3 text-[13px] text-muted">Open Dashboard in Tools for this chart kind.</div>
        )}
      </div>

      {others.length > 0 && (
        <p className="mt-3 text-[13px] leading-relaxed text-ink-2">
          Also drafted —{' '}
          {others.map((c, i) => (
            <span key={c.id}>
              {i > 0 && ' · '}
              <button
                type="button"
                className="cursor-pointer text-ink underline underline-offset-2"
                onClick={() => useApp.setState({ leadTile: c.id })}
              >
                {c.title}
              </button>
              <span className="text-muted"> ({why(c)})</span>
            </span>
          ))}
          {' · '}
          <button
            type="button"
            className="cursor-pointer text-ink underline underline-offset-2"
            onClick={() => useApp.setState({ toolPanel: 'dashboard', panel: 'dashboard' })}
          >
            Show all charts
          </button>
        </p>
      )}
    </section>
  );
}

function UnderstandChapter() {
  const brief = useApp((s) => s.history.present.brief);
  const checks = useApp((s) => s.checks);
  const pack = usePack();
  const profile = useApp((s) => s.profile);
  const version = useApp((s) => s.viewVersion);
  const [facts, setFacts] = useState<string[] | null>(null);
  const summary = useMemo(() => pack.summary(brief), [pack, brief]);
  const failed = checks.filter((c) => c.status === 'failed');
  const passed = checks.filter((c) => c.status === 'passed');
  const defs = brief.order.map((id) => brief.fields[id]).filter((f) => f.kind !== 'role' && f.affectsNumbers);

  useEffect(() => {
    let alive = true;
    void query(summary.sql, 'Understand summary')
      .then(([row]) => alive && setFacts(summary.sentences(row ?? {})))
      .catch((e) => alive && setFacts([`Could not summarise: ${(e as Error).message}`]));
    return () => { alive = false; };
  }, [summary, version]);

  const listed = defs.filter((f) => f.status !== 'confirmed');

  return (
    <div className="prose max-w-[68ch] text-[13px] text-ink-2">
      <p className="mb-3 font-medium text-ink">
        Pack — {pack.label}
        {profile && <> · {int(profile.rows)} rows in the file</>}
      </p>
      {facts?.map((s) => <p key={s} className="mb-3">{s}</p>)}
      {defs.slice(0, 4).map((f) => (
        <p key={f.id} className="mb-2">
          <strong className="font-medium text-ink">{f.label}</strong>
          {' — '}
          {optionLabel(f)}
        </p>
      ))}
      {failed.map((c) => (
        <p key={c.id} className="mb-3">
          <span className="font-medium text-bad">Failed</span> {c.label}{c.detail ? ` — ${c.detail}` : ''}
        </p>
      ))}
      {passed.length > 0 && <p className="mb-3 text-muted">{passed.length} passed</p>}
      <div className="mt-5 flex flex-wrap items-center gap-4">
        <button type="button" className="cursor-pointer text-ink underline underline-offset-2" onClick={() => setChapter('settle')}>
          Review the assumptions
        </button>
        {listed.length > 0 && listed.every((f) => f.value != null) && (
          <Button
            variant="primary"
            onClick={async () => {
              for (const f of listed) {
                if (f.status === 'assumed') await run('brief.confirm', { field: f.id });
              }
              setChapter('desk');
            }}
          >
            Use these assumptions
          </Button>
        )}
      </div>
    </div>
  );
}

function AnalyzeChapter() {
  const brief = useApp((s) => s.history.present.brief);
  const pack = usePack();
  const persona = useApp((s) => s.persona);
  const checks = useApp((s) => s.checks);
  const charts = useMemo(() => pack.charts(brief), [pack, brief]);
  const [selected, setSelected] = useState(charts[0]?.id ?? '');
  const failed = checks.filter((c) => c.status === 'failed');
  const unsettled = unsettledMeaning(brief);

  const why = (c: { uses: string[] }) => {
    const open = c.uses.filter((u) => brief.fields[u]?.status !== 'confirmed');
    if (!c.uses.length) return 'no definition';
    if (open.length) return 'uses open definitions';
    return 'same definitions';
  };

  const openSuggestion = () => {
    if (selected === 'sql') {
      useApp.setState({ toolPanel: 'sql', panel: 'sql' });
      return;
    }
    if (selected === 'spec') {
      useApp.setState({ toolPanel: 'spec', panel: 'spec' });
      return;
    }
    useApp.setState({ leadTile: selected, chapter: 'desk', toolPanel: null });
  };

  return (
    <div>
      {failed[0] && unsettled.length > 0 && (
        <p className="mb-3.5 max-w-[68ch] text-[13px]">
          <span className="font-medium text-bad">Failed</span>{' '}
          {failed[0].label}{failed[0].detail ? ` — ${failed[0].detail}` : ''}. Settle is still open.
        </p>
      )}
      <p className="mb-3.5 text-[13px] text-muted">What to look at. One suggestion is selected from the pack’s lead chart.</p>
      <ul className="max-w-[52ch] list-none space-y-1.5 p-0">
        {charts.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              onClick={() => setSelected(c.id)}
              className={cx(
                'flex w-full cursor-pointer items-baseline justify-between gap-3 rounded border border-line bg-panel px-3 py-2.5 text-left',
                selected === c.id && 'outline outline-2 outline-ink outline-offset-[-1px]',
              )}
            >
              <span className="font-medium">{c.title}</span>
              <span className="font-mono text-[12px] text-muted">{why(c)}</span>
            </button>
          </li>
        ))}
        {persona === 'data' && (
          <>
            <li>
              <button
                type="button"
                onClick={() => setSelected('sql')}
                disabled={failed.length > 0 && unsettled.length > 0}
                className={cx(
                  'flex w-full cursor-pointer items-baseline justify-between gap-3 rounded border border-line bg-panel px-3 py-2.5 text-left disabled:cursor-default disabled:opacity-50',
                  selected === 'sql' && 'outline outline-2 outline-ink outline-offset-[-1px]',
                )}
              >
                <span className="font-medium">Query the view</span>
                <span className="font-mono text-[12px] text-muted">{pack.viewName}</span>
              </button>
            </li>
            <li>
              <button
                type="button"
                onClick={() => setSelected('spec')}
                className={cx(
                  'flex w-full cursor-pointer items-baseline justify-between gap-3 rounded border border-line bg-panel px-3 py-2.5 text-left',
                  selected === 'spec' && 'outline outline-2 outline-ink outline-offset-[-1px]',
                )}
              >
                <span className="font-medium">Edit the spec</span>
                <span className="font-mono text-[12px] text-muted">Mosaic</span>
              </button>
            </li>
          </>
        )}
      </ul>
      <div className="mt-4">
        <Button variant="primary" onClick={openSuggestion} disabled={!selected}>
          Open
        </Button>
      </div>
    </div>
  );
}
