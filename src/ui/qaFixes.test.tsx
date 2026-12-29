// Phase 1.5 QA: union column diffs, post-join Keep columns, Build Home, Add files, trust badge, Build tabs.
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeStorage } from '../app/fakeRunner';
import { emptyBrief } from '../core/brief';
import { emptyLayout } from '../core/layout';
import type { OpenSource } from '../core/pipeline';
import type { GoldColumn } from '../core/pipeline';

vi.stubGlobal('sessionStorage', fakeStorage());
vi.stubGlobal('localStorage', fakeStorage());
vi.stubGlobal('location', new URL('http://localhost/'));
vi.stubGlobal('history', { replaceState: () => {} });
vi.mock('../engine/duckdb', async (real) => ({ ...(await real<object>()), isLive: () => false }));
const { useApp } = await import('../app/store');
const { useSources } = await import('../app/sources');
const { AddSource, alertsIn, SourcesDrawer, UnionWarning } = await import('./Sources');
const { KeepColumns } = await import('./Steps');
const { BuildBar } = await import('./BuildWorkspace');
const { BuildHome } = await import('./BuildHome');
const { TrustStatus } = await import('./Blocks');
const { startWith } = await import('../core/combine');

const AT = '2026-12-28T10:00:00.000Z';
const open = (id: string, columns: Record<string, string>): OpenSource => ({
  id, name: `${id}.csv`, rows: 3, steps: [], pulled: { from: 'file', at: AT },
  columns: Object.entries(columns).map(([name, type]) => ({ name, type })),
});
const orders = open('orders', { order_id: 'BIGINT', order_amount_usd: 'DOUBLE', region: 'VARCHAR' });
const returns = open('returns', { order_id: 'BIGINT', amt_usd: 'DOUBLE', region: 'VARCHAR', discount_code: 'VARCHAR' });
const gold = (name: string, personal?: true): GoldColumn => ({ name, type: 'VARCHAR', from: [{ source: 'orders', column: name }], ...(personal ? { personal } : {}) });

/** Rendered on a server, a store shows the state it started with. */
const hold = (state: object) => { Object.assign(useApp.getInitialState(), state); };
const holdSources = (state: object) => { Object.assign(useSources.getInitialState(), state); };

beforeEach(() => {
  hold({ phase: 'empty', workspace: 'explore', choosing: false, settings: null, focus: false, sources: [], profile: null, fileName: '', combined: null, product: null, buildHome: false, built: false, panel: 'dashboard' });
  holdSources({ open: false, busy: '', error: '', told: '', list: [], problem: '', recipe: null });
});

describe('Stacking rows whose columns do not match', () => {
  it('warns in the Data sources drawer, with matched columns and the ones that will be NULL', () => {
    const html = renderToStaticMarkup(<UnionWarning base={orders} extra={returns} />);
    expect(html).toContain('Columns don&#x27;t match cleanly');
    expect(html).toContain('2 columns match');
    expect(html).toContain('order_amount_usd is only in orders.csv, and will be NULL for rows from returns.csv');
    expect(html).toContain('amt_usd, discount_code are only in returns.csv, and will be NULL for rows from orders.csv');
    expect(html).toContain('2 matched · 1 only in orders.csv · 2 only in returns.csv');
  });
  it('says nothing when the columns are the same ones', () => {
    expect(renderToStaticMarkup(<UnionWarning base={orders} extra={open('returns', { order_id: 'BIGINT', order_amount_usd: 'DOUBLE', region: 'VARCHAR' })} />)).toBe('');
  });
  it('counts a mismatch in Safety checks, so it is not "Nothing to check"', () => {
    const sources = [orders, returns], recipe = { ...startWith(sources), uses: [{ source: 'returns', how: 'rows' as const }] };
    expect(alertsIn(sources, recipe, {})).toBe(1);
    expect(alertsIn(sources, { ...recipe, uses: [{ source: 'returns', how: 'leave' }] }, {})).toBe(0);
  });
});

describe('Keep columns after the join', () => {
  it('lists every column as a checklist, ticked, with a PII badge on one that may say who someone is', () => {
    const columns = [gold('order_id'), gold('owner_email', true), gold('region')];
    const html = renderToStaticMarkup(<KeepColumns columns={columns} value={columns.map((c) => c.name)} onChange={() => {}} />);
    expect(html).toContain('Keep columns');
    expect(html).toContain('3 of 3');
    expect(html).toMatch(/type="checkbox"[^>]*checked/);
    expect([...html.matchAll(/type="checkbox"/g)]).toHaveLength(3);
    expect(html).toContain('owner_email');
    expect(html).toContain('data-pii-badge');
    expect(html).toContain('>PII<');
    expect(html.indexOf('owner_email')).toBeLessThan(html.indexOf('data-pii-badge'));
  });
});

describe('Build Home while a dataset is open', () => {
  it('is reachable from the Build workspace header', () => {
    hold({ phase: 'ready', workspace: 'build', fileName: 'orders.csv', panel: 'summary', built: true, profile: { rows: 10, columns: [] } });
    const html = renderToStaticMarkup(<BuildBar onMenu={() => {}} />);
    expect(html).toContain('orders.csv');
    expect(html).toContain('← Build Home');
    expect(html).toContain('Needs review and curated datasets');
  });
  it('lists Needs review and Curated datasets', () => {
    const html = renderToStaticMarkup(<BuildHome />);
    expect(html).toContain('Needs review');
    expect(html).toContain('Curated datasets');
  });
  it('is what Build shows when a dataset is open and Build Home is asked for', () => {
    const app = readFileSync(new URL('./App.tsx', import.meta.url), 'utf8');
    expect(app).toContain('building && (phase === \'empty\' || buildHome)');
    expect(app).toContain('(building && buildHome)');
    const shell = readFileSync(new URL('./Shell.tsx', import.meta.url), 'utf8');
    expect(shell).toContain("w.id === 'build' && place === 'build' && !empty");
    expect(shell).toContain('buildHome: true');
  });
});

describe('Adding files in Data sources', () => {
  it('offers one Add files button, beside a link and a workspace dataset', () => {
    const html = renderToStaticMarkup(<AddSource />);
    expect([...html.matchAll(/Add files/g)]).toHaveLength(1);
    expect(html).toContain('Link or Hugging Face');
    expect(html).toContain('Workspace dataset');
    expect(html).not.toMatch(/\+ Add files[\s\S]*Add files/);
  });
});

describe('The Explore Data sources drawer', () => {
  it('is beside Explore, and folds when the mode changes', () => {
    hold({ phase: 'ready', workspace: 'explore', profile: { rows: 3, columns: [], live: false }, fileName: 'orders.csv' });
    holdSources({ open: true });
    expect(renderToStaticMarkup(<SourcesDrawer />)).toContain('aria-label="Data sources"');
    const src = readFileSync(new URL('./Sources.tsx', import.meta.url), 'utf8');
    expect(src).toContain("if ((workspace !== 'explore' || buildHome) && useSources.getState().open) useSources.setState({ open: false })");
    hold({ workspace: 'build' });
    holdSources({ open: false });
    expect(renderToStaticMarkup(<SourcesDrawer />)).toBe('');
    holdSources({ open: true });
    expect(renderToStaticMarkup(<SourcesDrawer />)).toContain('aria-label="Data sources"');
  });
});

describe('The badge beside a published dashboard in Explore', () => {
  it('says the published version, and not Draft', () => {
    const brief = emptyBrief(), layout = emptyLayout();
    const at = {
      productId: 'p1', workspaceId: 'w', version: 1, author: { userId: 'a', name: 'Ann' }, publishedBy: { userId: 'a', name: 'Ann' },
      publishedAt: '2026-12-20T00:00:00.000Z', ownWork: false, reviews: [], snapshots: [],
      metadata: { v: 1, made: { format: 1, compiler: 1, pack: { id: 'generic', version: 1 } }, datasets: [{ id: 'main', name: 'orders.csv', columns: [] }], brief: [], layout },
    };
    const product = { kind: 'published' as const, title: 'Orders', at: at as never };
    const history = { present: { brief, layout }, past: [] };
    // Opening a published version records what was published; a server render then reads the store's start state.
    useApp.setState({ history, profile: { rows: 3, columns: [] } as never, phase: 'ready', product });
    hold({ history, profile: { rows: 3, columns: [] }, phase: 'ready', product });
    const html = renderToStaticMarkup(<TrustStatus checks="" failed="" assumed={0} onDefinitions={() => {}} questions={0} asking={false} onQuestions={() => {}} />);
    expect(html).not.toMatch(/>Draft</);
    expect(html).toMatch(/v1/);
  });
});

describe('The Build tab strip', () => {
  it('scrolls sideways without a vertical scrollbar', () => {
    const src = readFileSync(new URL('./BuildWorkspace.tsx', import.meta.url), 'utf8');
    expect(src).toContain('overflow-x-auto overflow-y-hidden');
  });
});
