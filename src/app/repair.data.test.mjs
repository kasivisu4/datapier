// A draft that was sent back, put right in place: its sources, their cleaning and its columns, saved as the same draft.
// In memory, as in the demo, over DuckDB in Node.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeStorage } from './fakeRunner';

const session = fakeStorage();
session.setItem('datapier.demo', 'on');
vi.stubGlobal('sessionStorage', session);
vi.stubGlobal('localStorage', fakeStorage());
vi.stubGlobal('location', new URL('http://localhost/'));
vi.stubGlobal('history', { replaceState: () => {} });
vi.stubGlobal('document', { addEventListener: () => {} });
vi.stubGlobal('window', { addEventListener: () => {} });
vi.stubGlobal('indexedDB', {});
vi.mock('../engine/duckdb', async (real) => ({ ...(await real()), ...(await (await import('./engine.fixture.mjs')).nodeEngine()).engine }));
const { useApp, closeData, loadDataset, tiles } = await import('./store');
const { useWorkspace } = await import('./person');
const { startWorkspaces, stores } = await import('./workspace');
const { addFiles, isBehind, recipeNow, replaceSource, useSources, whyAlone } = await import('./sources');
const { hasChanges, offerNow, useProducts } = await import('./products');
const { columnsNow } = await import('./repair');
const { keepDraft, useDraftKept } = await import('./draftAutosave');
const { startAutosave, saveNow } = await import('./autosave');
const { firstChoice } = await import('../spec/promote');
const { run } = await import('../tools');

const does = async (tool, args = {}) => { const r = await run(tool, args); if (!r.ok) throw new Error(`${tool}: ${r.error}`); return r.result; };
const fails = async (tool, args, message) => { const r = await run(tool, args); expect(r.ok).toBe(false); expect(r.error).toMatch(message); };
const now = () => useApp.getState(), at = () => now().product.at, columns = () => now().profile.columns.map((c) => c.name);
const BRANCHES = ['b1', 'b2', 'b3', 'b4'];
const sales = (n = 40, name = 'sales.csv') => new File([['id,sold_on,branch,amount,buyer_email', ...Array.from({ length: n }, (_, i) => `${i},2024-${String((i % 12) + 1).padStart(2, '0')}-05,${BRANCHES[i % 4]},${100 + i},p${i}@example.com`)].join('\n')], name);
const branches = (extra = '') => new File([`branch,region\nb1,North\nb2,South\nb3,North\n${extra}`], 'branches.csv');

/** Promotes what is open, submits it, and sends it back. */
async function sentBack() {
  await saveNow();
  const first = firstChoice(offerNow()), { productId } = await does('product.promote', { title: 'Sales', columns: first.columns, parts: first.parts });
  await does('product.openDraft', { product: productId });
  await does('product.submit');
  await does('product.requestChanges', { note: 'Branch b4 has no region.' });
  return productId;
}
beforeEach(async () => {
  startWorkspaces();
  await expect.poll(() => useWorkspace.getState().status).toBe('ready');
  await startAutosave(false);
  for (const l of useProducts.getState().lines) if (l.draft) await does('product.deleteDraft', { product: l.id });
  closeData();
  useSources.setState({ error: '', stopped: null, counts: {}, recipe: null });
  useApp.setState({ llmStatus: 'offline' });
  await loadDataset(sales());
  await saveNow();
});

describe('The data of a draft that was sent back', () => {
  it('is put right from its own sources, and saved as the same draft with new rows', async () => {
    await addFiles([branches()]);
    await does('source.combine', { recipe: recipeNow() });
    await expect.poll(async () => { await saveNow(); return true; }).toBe(true);
    const product = await sentBack(), before = at(), charts = tiles().map((t) => t.id);
    expect(whyAlone()).toMatch(/data of a Data Product/);
    await does('product.repair');
    expect(whyAlone()).toBeNull();
    expect(now().repair).toMatchObject({ from: 'sources', leftOut: ['buyer_email'], landed: false });
    expect(now().sources.map((s) => [s.id, s.rows])).toEqual([['sales', 40], ['branches', 3]]);
    expect([hasChanges(), isBehind()]).toEqual([false, false]);
    // A corrected file, in the place of the wrong one.
    await replaceSource('branches', branches('b4,East\n'));
    expect(isBehind()).toBe(true);
    const report = await does('source.combine', { recipe: recipeNow() });
    expect(report.steps.find((s) => s.op === 'lookup').unmatched).toBe(0);
    expect(now().product).toMatchObject({ kind: 'draft', at: { productId: product } });
    expect(tiles().map((t) => t.id)).toEqual(charts);
    expect(columns()).toEqual(['id', 'sold_on', 'branch', 'amount', 'region']);
    expect(hasChanges()).toBe(true);
    await does('product.saveDraft');
    expect(hasChanges()).toBe(false);
    expect(at()).toMatchObject({ productId: product, version: 1, revision: before.revision + 1, submitted: false, changes: { note: 'Branch b4 has no region.' }, origin: { leftOut: [{ name: 'buyer_email', personal: true }] } });
    expect(at().snapshots[0].sha256).not.toBe(before.snapshots[0].sha256);
    const gold = (await stores().metadata.listDatasets(useWorkspace.getState().current.id)).find((d) => d.snapshot?.productId === product);
    expect(gold).toMatchObject({ snapshot: { sha256: at().snapshots[0].sha256 }, lineage: { sources: [{ name: 'sales.csv' }, { name: 'branches.csv' }], steps: ['lookup', 'trim'] } });
    // The next look at it starts from the corrected file, whose rows are in no file here or in the workspace any more.
    await does('product.submit');
    await does('product.publish');
    expect(now().profile.rows).toBe(40);
  });
  it('is one file with its columns, chosen again: a chart keeps the ones it reads', async () => {
    await sentBack();
    await does('product.repair');
    expect(now().repair).toMatchObject({ from: 'file', leftOut: ['buyer_email'] });
    expect(columnsNow().find((c) => c.name === 'buyer_email')).toMatchObject({ personal: true, in: false });
    const locked = columnsNow().find((c) => c.locked);
    await fails('product.leaveOut', { columns: [locked.name] }, /can't be left out/);
    expect([columns().length, hasChanges()]).toEqual([4, false]);
    await does('product.leaveOut', { columns: ['buyer_email', 'id'] });
    expect(columns()).toEqual(['sold_on', 'branch', 'amount']);
    await does('source.addStep', { source: 'sales', step: { op: 'keepRows', filter: { field: 'branch', keep: ['b1', 'b2'] } } });
    await does('source.combine', { recipe: recipeNow() });
    expect([now().profile.rows, columns()]).toEqual([20, ['sold_on', 'branch', 'amount']]);
    await does('product.saveDraft');
    expect(at().origin.leftOut.map((c) => c.name).sort()).toEqual(['buyer_email', 'id']);
    expect(at().metadata.datasets[0].columns.map((c) => c.name)).toEqual(['sold_on', 'branch', 'amount']);
    // Brought back on purpose, it says that it may name someone.
    await does('product.leaveOut', { columns: ['id'] });
    await does('product.saveDraft');
    expect(at().metadata.datasets[0].columns.find((c) => c.name === 'buyer_email').personal).toBe(true);
  });
  it('starts from its own rows when nothing else is left, and says what was left out', async () => {
    const product = await sentBack();
    await does('product.close');
    await loadDataset(new File(['a,b\n1,2\n2,3\n3,4'], 'other.csv'));
    await saveNow();
    await does('product.openDraft', { product });
    await does('product.repair');
    expect(now().repair).toMatchObject({ from: 'draft', leftOut: [], gone: [{ name: 'buyer_email', personal: true }] });
    await replaceSource('sales', sales(50, 'sales_fixed.csv'));
    await does('source.combine', { recipe: recipeNow() });
    // The email address is back with the file, and stays out until somebody says otherwise.
    expect(now().repair).toMatchObject({ leftOut: ['buyer_email'], gone: [] });
    expect([now().profile.rows, columns()]).toEqual([50, ['id', 'sold_on', 'branch', 'amount']]);
  });
  it('is only for who made it, while it is sent back', async () => {
    await sentBack();
    await does('product.submit');
    await fails('product.repair', {}, /once it was sent back/);
  });
});

describe('Changes to a draft that were not saved', () => {
  it('come back when it is opened again, and can be let go of', async () => {
    const product = await sentBack(), chart = tiles()[0].id;
    await does('tile.title', { tile: chart, title: 'Mine' });
    await does('product.close');
    expect([now().product, now().fileName]).toEqual([null, 'sales.csv']);
    await does('product.openDraft', { product });
    expect(tiles()[0].patch.title).toBe('Mine');
    expect([hasChanges(), useDraftKept.getState().found]).toEqual([true, 'back']);
    await does('product.discard');
    expect([hasChanges(), tiles()[0].patch.title, useDraftKept.getState().found]).toEqual([false, undefined, null]);
    await does('product.openDraft', { product });
    expect(hasChanges()).toBe(false);
  });
  it('come back with corrected data', async () => {
    const product = await sentBack();
    await does('product.repair');
    await does('product.leaveOut', { columns: ['buyer_email', 'id'] });
    await keepDraft();
    await does('product.close');
    await does('product.openDraft', { product });
    expect([columns(), now().repair?.landed, hasChanges()]).toEqual([['sold_on', 'branch', 'amount'], true, true]);
    await does('product.saveDraft');
    await does('product.close');
    await does('product.openDraft', { product });
    expect([hasChanges(), useDraftKept.getState().found, columns()]).toEqual([false, null, ['sold_on', 'branch', 'amount']]);
  });
  it('wait when somebody saved the draft since', async () => {
    const product = await sentBack(), chart = tiles()[0].id;
    await does('tile.title', { tile: chart, title: 'Mine' });
    await does('product.close');
    const { metadata } = stores(), d = await metadata.getDraft(product);
    await metadata.saveDraft({ requestId: crypto.randomUUID(), actedBy: 'person' }, d, { metadata: d.metadata, snapshots: d.snapshots });
    await does('product.openDraft', { product });
    expect([hasChanges(), useDraftKept.getState().found]).toEqual([false, 'other']);
    const { useKept } = await import('./draftAutosave');
    await useKept();
    expect([tiles()[0].patch.title, useDraftKept.getState().found]).toEqual(['Mine', 'back']);
    await does('product.saveDraft');
    expect(hasChanges()).toBe(false);
  });
});

describe('Several files at once', () => {
  it('wait to be combined, with no dashboard made of the first', async () => {
    closeData();
    await addFiles([branches(), sales()]);
    expect([now().phase, now().profile, now().built, now().sources.map((s) => s.id)]).toEqual(['empty', null, false, ['branches', 'sales']]);
    expect(recipeNow()).toMatchObject({ from: 'sales', uses: [{ source: 'branches', how: 'columns', on: [{ left: 'branch', right: 'branch' }] }] });
    await does('source.combine', { recipe: recipeNow() });
    expect([now().phase, now().profile.rows, now().combined.report.rows, now().fileName]).toEqual(['ready', 40, 40, 'sales.csv + 1 more']);
    expect(tiles().length).toBeGreaterThan(0);
  });
  it('one of them can open on its own, or be let go of', async () => {
    closeData();
    await addFiles([branches(), sales()]);
    await does('source.remove', { source: 'branches' });
    expect(now().sources.map((s) => s.id)).toEqual(['sales']);
    await addFiles([branches()]);
    await does('source.openAlone', { source: 'sales' });
    expect([now().fileName, now().profile.rows, now().sources.map((s) => s.id)]).toEqual(['sales.csv', 40, ['sales', 'branches']]);
  });
  it('stay when they cannot be combined', async () => {
    closeData();
    await addFiles([branches('b1,West\n'), sales()]);
    await fails('source.combine', { recipe: recipeNow() }, /there more than once/);
    expect([now().phase, now().sources.length, now().error]).toEqual(['empty', 2, null]);
  });
});
