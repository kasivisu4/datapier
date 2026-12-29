// A file someone uploads, all the way: promoted, reviewed, sent back, and published. In memory, as in the demo.
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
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
const { useAccount, useWorkspace } = await import('./person');
const { asked, startWorkspaces, stores } = await import('./workspace');
const { chartTitle, hasChanges, offerNow, openBrief, prepare, promoteNow, reviewNow, useProducts } = await import('./products');
const { firstChoice } = await import('../spec/promote');
const { run } = await import('../tools');
const { SentBack } = await import('../ui/Product');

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

describe('A draft that was sent back', () => {
  const NOTE = 'One plan is missing from "Rows by plan_tier".';
  const lines = () => useProducts.getState().lines, sentBack = () => useProducts.getState().sentBack, line = (id) => lines().find((l) => l.id === id);
  const drawn = (what) => { for (const store of [useApp, useProducts, useWorkspace, useAccount]) Object.assign(store.getInitialState(), store.getState()); return renderToStaticMarkup(createElement(what)).replace(/&quot;/g, '"').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '); };
  const mine = async (text = SUBSCRIPTIONS, name = 'saas_subscriptions.csv') => { closeData(); await loadDataset(new File([text], name)); expect(useApp.getState().error).toBeNull(); };
  const again = (more = {}) => { const offer = offerNow(), first = firstChoice(offer); return { title: 'Subscriptions', columns: first.columns, parts: first.parts, ...more }; };
  /** Submitted and sent back, with the person's own dashboard open again. */
  async function returned() {
    const product = await draftWithout([]);
    await does('product.submit');
    await does('product.requestChanges', { note: NOTE });
    await mine();
    return product;
  }
  beforeEach(async () => { for (const l of lines()) if (l.draft) await does('product.deleteDraft', { product: l.id }); });

  it('says so in Explore, over your own dashboard, with the note', async () => {
    const product = await returned();
    expect(sentBack()).toMatchObject([{ productId: product, changes: { note: NOTE } }]);
    expect(useApp.getState()).toMatchObject({ workspace: 'explore', product: null });
    const banner = drawn(SentBack);
    expect(banner).toContain('“Subscriptions” was sent back to you');
    expect(banner).toContain(NOTE);
    expect(banner).toContain('Promote again…');
  });
  it('offers only the draft over other data, whose data can be put right in it', async () => {
    await returned();
    await mine('day,amount\n2025-01-01,3\n2025-01-02,4\n2025-01-03,5', 'other.csv');
    const banner = drawn(SentBack);
    expect(banner).toContain('Open the draft');
    expect(banner).toContain('change its charts, its words or its data');
    expect(banner).not.toContain('Promote again…');
  });
  it('says so before any data is open, as on another computer', async () => {
    await returned();
    closeData();
    const banner = drawn(SentBack);
    expect(banner).toContain(NOTE);
    expect(banner).not.toContain('Promote again…');
  });
  it('opens in Explore with the note over it, to change its charts', async () => {
    const product = await returned();
    await does('product.openDraft', { product });
    expect(useApp.getState()).toMatchObject({ workspace: 'explore', product: { kind: 'draft', at: { productId: product, changes: { note: NOTE } } } });
    await does('tile.title', { tile: 'by_category', title: 'Rows by plan' });
    await does('product.saveDraft');
    // What is left is to submit it, in Build.
    await does('product.openDraft', { product });
    expect(useApp.getState().workspace).toBe('build');
    await does('product.submit');
    expect(sentBack()).toEqual([]);
  });
  it('is replaced by the corrected dashboard and data, and published as the same Data Product', async () => {
    const product = await returned(), before = lines().length, was = sentBack()[0];
    await mine(`${SUBSCRIPTIONS}\nnew@example.com,2025-06-01,Basic,North,9,1,false`, 'saas_subscriptions_fixed.csv');
    await does('tile.title', { tile: 'by_category', title: 'Rows by plan' });
    const made = await does('product.promote', { ...again(), product });
    expect(made).toEqual({ productId: product, revision: was.revision + 1, version: 1 });
    expect(lines()).toHaveLength(before);
    expect(drawn(SentBack)).toContain('“Subscriptions” is changed, and not submitted yet');
    await does('product.openDraft', { product });
    expect(useApp.getState().profile.rows).toBe(245);
    expect(chartTitle(tiles().find((t) => t.id === 'by_category'))).toBe('Rows by plan');
    expect(at().changes.note).toBe(NOTE);
    await does('product.submit');
    await does('product.publish');
    expect(useApp.getState().product).toMatchObject({ kind: 'published', at: { productId: product, version: 1 } });
    expect(line(product)).toMatchObject({ versions: [{ version: 1 }] });
    expect(line(product).draft).toBeUndefined();
    await does('product.withdraw', { product, version: 1 });
  });
  it('takes only corrected data, and keeps its own charts', async () => {
    const product = await returned();
    await does('product.openDraft', { product });
    await does('tile.title', { tile: 'by_category', title: 'Only in the draft' });
    await does('product.saveDraft');
    await mine(`${SUBSCRIPTIONS}\nnew@example.com,2025-06-01,Basic,North,9,1,false`);
    await does('product.newData', { product });
    await does('product.openDraft', { product });
    expect(useApp.getState().profile.rows).toBe(245);
    expect(chartTitle(tiles().find((t) => t.id === 'by_category'))).toBe('Only in the draft');
  });
  it('is not overwritten when someone changed it after what was shown', async () => {
    const product = await returned(), choice = again({ product });
    await prepare({ title: choice.title, columns: choice.columns, parts: choice.parts }, undefined, product);
    const { metadata, snapshots, revision } = sentBack()[0];
    await stores().metadata.saveDraft(asked(), { productId: product, revision }, { metadata, snapshots });
    const refused = await run('product.promote', choice);
    expect(refused).toMatchObject({ ok: false, error: expect.stringContaining('Someone changed this draft') });
    expect((await stores().metadata.getDraft(product)).revision).toBe(revision + 1);
    // Looked at again, it is known what is replaced.
    await prepare({ title: choice.title, columns: choice.columns, parts: choice.parts }, undefined, product);
    expect(await run('product.promote', choice)).toMatchObject({ ok: true, result: { revision: revision + 2 } });
  });
  it('is the only kind of draft that is replaced', async () => {
    const product = await draftWithout([]);
    await mine();
    expect((await run('product.promote', { ...again(), product })).ok).toBe(false);
    await expect(promoteNow(again(), product)).rejects.toThrow('not sent back to you');
    await does('product.openDraft', { product });
    await does('product.submit');
    await mine();
    await expect(promoteNow(again(), product)).rejects.toThrow('not sent back to you');
  });
});

describe('Brief, in the menu', () => {
  const seen = () => { const { product, workspace, fileName } = useApp.getState(); return { version: product?.at.version ?? null, workspace, fileName }; };
  const mine = { version: null, workspace: 'brief', fileName: 'saas_subscriptions.csv' };
  /** Publishes what is open, closes it, and opens the person's own file again. */
  const published = async () => {
    const product = await draftWithout([]);
    await does('product.submit');
    await does('product.publish');
    await does('layout.openWorkspace', { workspace: 'build' });
    await does('product.close');
    await loadDataset(new File([SUBSCRIPTIONS], 'saas_subscriptions.csv'));
    expect(useApp.getState().product).toBeNull();
    return product;
  };
  beforeEach(async () => { for (const l of useProducts.getState().lines) for (const v of l.versions) if (v.state === 'published') await does('product.withdraw', { product: l.id, version: v.version }); });

  it('opens your own data when nothing was published from it', async () => {
    await openBrief();
    expect(seen()).toEqual(mine);
  });
  it('opens the published version once there is one, after Build was closed', async () => {
    const product = await published();
    await openBrief();
    expect(seen()).toEqual({ ...mine, version: 1 });
    expect(at().productId).toBe(product);
    // It stays the one that is open.
    await does('layout.openWorkspace', { workspace: 'explore' });
    await openBrief();
    expect(seen()).toEqual({ ...mine, version: 1 });
  });
  it('leaves an open draft open', async () => {
    const product = await published();
    await does('product.open', { product });
    await does('product.nextVersion');
    await openBrief();
    expect(useApp.getState()).toMatchObject({ workspace: 'brief', product: { kind: 'draft' } });
  });
  it.each([['another file', 'orders.csv', SUBSCRIPTIONS], ['a file of that name without its columns', 'saas_subscriptions.csv', 'plan_tier,mrr\nPro,1\nPro,2\nStarter,3']])('opens your own data when it is %s', async (_, name, text) => {
    await published();
    await loadDataset(new File([text], name));
    await openBrief();
    expect(seen()).toEqual({ ...mine, fileName: name });
  });
  it('opens your own data once the version is withdrawn', async () => {
    const product = await published();
    await does('product.withdraw', { product, version: 1 });
    await openBrief();
    expect(seen()).toEqual(mine);
  });
  it('doesn\'t bring someone back who went elsewhere meanwhile', async () => {
    await published();
    const going = openBrief();
    await does('layout.openWorkspace', { workspace: 'build' });
    await going;
    expect(seen()).toEqual({ ...mine, workspace: 'build' });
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
