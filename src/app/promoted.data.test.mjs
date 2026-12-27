// A file someone uploads, all the way: promoted, reviewed, sent back, and published. In memory, as in the demo.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeStorage } from './fakeRunner';
import { SUBSCRIPTIONS } from './engine.fixture.mjs';

vi.stubGlobal('sessionStorage', fakeStorage());
vi.stubGlobal('localStorage', fakeStorage());
vi.stubGlobal('location', new URL('http://localhost/'));
vi.stubGlobal('history', { replaceState: () => {} });
vi.stubGlobal('document', { addEventListener: () => {} });
vi.mock('../engine/duckdb', async (real) => ({ ...(await real()), ...(await (await import('./engine.fixture.mjs')).nodeEngine()).engine }));
const { useApp, closeData, loadDataset, tiles, setField } = await import('./store');
const { useWorkspace } = await import('./person');
const { startWorkspaces } = await import('./workspace');
const { chartTitle, hasChanges, offerNow, reviewNow, useProducts } = await import('./products');
const { firstChoice } = await import('../spec/promote');
const { run } = await import('../tools');

const does = async (tool, args = {}) => { const r = await run(tool, args); if (!r.ok) throw new Error(`${tool}: ${r.error}`); return r.result; };
const ids = () => tiles().map((t) => t.id);
const at = () => useApp.getState().product.at;

/** Promotes what is open, without these charts and columns, and opens the draft. */
async function draftWithout(gone, columns = []) {
  const offer = offerNow(), first = firstChoice(offer);
  const { productId } = await does('product.promote', { title: 'Subscriptions', columns: first.columns.filter((c) => !columns.includes(c)), parts: first.parts.filter((id) => !gone.includes(id)) });
  await does('product.openDraft', { product: productId });
  return productId;
}

beforeEach(async () => {
  startWorkspaces();
  await expect.poll(() => useWorkspace.getState().status).toBe('ready');
  closeData();
  useApp.setState({ llmStatus: 'offline' });
  await loadDataset(new File([SUBSCRIPTIONS], 'saas_subscriptions.csv'));
  expect(useApp.getState().error).toBeNull();
  expect(useApp.getState().profile.rows).toBe(244);
  expect(ids()).toEqual(['rows_by_month', 'by_category', 'avg_by_category', 'measure_hist']);
});

describe('An uploaded CSV, promoted', () => {
  it.each([['with every chart', []], ['with two charts unticked', ['by_category', 'measure_hist']], ['without a column a chart needs', ['by_category', 'avg_by_category'], ['plan_tier']]])('%s, is submitted, sent back, submitted again and published', async (_, gone, columns = []) => {
    const product = await draftWithout(gone, columns);
    const { artifact } = await reviewNow();
    expect(artifact.specs.map((x) => x.id)).toEqual(at().metadata.layout.tiles.map((t) => t.id));
    await does('product.submit', { releaseNote: 'The first one' });
    expect(at().submitted).toBeTruthy();
    await does('product.requestChanges', { note: 'Say what churned means.' });
    expect(at().submitted).toBeFalsy();
    await does('product.submit');
    await does('product.publish');
    expect(useApp.getState().product).toMatchObject({ kind: 'published', at: { productId: product, version: 1 } });
    expect(ids()).toEqual(['rows_by_month', 'by_category', 'avg_by_category', 'measure_hist'].filter((id) => !gone.includes(id)));
  });
});

describe('Charts that were unticked', () => {
  it('are not in the draft, in Build or in Brief, nor after it is saved and opened again', async () => {
    const product = await draftWithout(['by_category', 'measure_hist']), kept = ['rows_by_month', 'avg_by_category'];
    expect(at().metadata.layout.tiles.map((t) => t.id)).toEqual(kept);
    expect(ids()).toEqual(kept);
    expect(hasChanges()).toBe(false);
    await does('tile.title', { tile: 'rows_by_month', title: 'MRR by month' });
    expect(hasChanges()).toBe(true);
    await does('product.saveDraft');
    expect(at().metadata.layout.tiles.map((t) => t.id)).toEqual(kept);
    await does('product.openDraft', { product });
    expect(tiles().map(chartTitle)[0]).toBe('MRR by month');
    expect(ids()).toEqual(kept);
  });
  it('stay in the dashboard they were unticked on', async () => {
    await draftWithout(['by_category']);
    useApp.setState({ product: null });
    expect(ids()).toContain('by_category');
  });
  it('leave room for a chart that a later change to the definitions makes possible', async () => {
    await setField('category', null);
    expect(ids()).toEqual(['rows_by_month', 'measure_hist']);
    const product = await draftWithout(['measure_hist']);
    expect(ids()).toEqual(['rows_by_month']);
    await setField('category', 'plan_tier');
    expect(ids()).toEqual(['rows_by_month', 'by_category', 'avg_by_category']);
    await does('product.saveDraft');
    await does('product.openDraft', { product });
    expect(ids()).toEqual(['rows_by_month', 'by_category', 'avg_by_category']);
  });
});
