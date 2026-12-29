// Several sources in the whole app: opened beside each other, combined under the dashboard, kept over a reload, saved to
// the workspace and promoted. In memory, as in the demo, over DuckDB in Node.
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
// `large`: the copy of each source is too big for this browser to keep, so only the registry can give it back.
const copies = vi.hoisted(() => ({ large: false }));
vi.mock('../engine/duckdb', async (real) => {
  const { engine } = await (await import('./engine.fixture.mjs')).nodeEngine();
  const exportData = async (purpose, table) => {
    const copy = await engine.exportData(purpose, table);
    return copies.large && purpose === 'Copy a source to keep it in this browser' ? { ...copy, data: { size: 1e12 } } : copy;
  };
  return { ...(await real()), ...engine, exportData };
});
const { useApp, closeData, loadDataset, tiles, runSql, pinSql, filteredBy } = await import('./store');
const { useWorkspace } = await import('./person');
const { startWorkspaces, stores } = await import('./workspace');
const { addFiles, loadDatasets, sourcesNow, useSources, usedNow } = await import('./sources');
const { startWith } = await import('../core/combine');
const { backToMyWork, saveNow, startAutosave, useAutosave } = await import('./autosave');
const { offerNow, prepare } = await import('./products');
const { firstChoice } = await import('../spec/promote');
const { query } = await import('../engine/duckdb');
const { run } = await import('../tools');

const does = async (tool, args = {}) => { const r = await run(tool, args); if (!r.ok) throw new Error(`${tool}: ${r.error}`); return r.result; };
const fails = async (tool, args, message) => { const r = await run(tool, args); expect(r.ok).toBe(false); expect(r.error).toMatch(message); };
const now = () => useApp.getState();
const one = async (sql) => (await query(sql))[0];
const tables = async () => (await query("SELECT table_name AS t FROM duckdb_tables() WHERE starts_with(table_name, 'src_') ORDER BY 1")).map((r) => r.t);

const BRANCHES = ['b1', 'b2', 'b3', 'b4'];
const year = (y, n = 40) => new File([['id,sold_on,branch,amount', ...Array.from({ length: n }, (_, i) => `${y}${String(i).padStart(3, '0')},${y}-${String((i % 12) + 1).padStart(2, '0')}-05,${BRANCHES[i % 4]},${100 + i}`)].join('\n')], `sales_${y}.csv`);
const branches = (extra = '') => new File([`branch,region,contact\nb1,North,ann@example.com\nb2,South,bob@example.com\nb3,North,cy@example.com\n${extra}`], 'branches.csv');

beforeEach(async () => {
  startWorkspaces();
  await expect.poll(() => useWorkspace.getState().status).toBe('ready');
  closeData();
  useSources.setState({ error: '', stopped: null, counts: {} });
  useApp.setState({ llmStatus: 'offline' });
  copies.large = false;
  await loadDataset(year(2023));
  expect(now().error).toBeNull();
});

describe('Several sources', () => {
  it('open beside the first one, and the dashboard stays as it is', async () => {
    const before = now().history.present;
    expect(sourcesNow().map((s) => s.id)).toEqual(['sales_2023']);
    expect(await tables()).toEqual([]);
    await addFiles([year(2024), branches()]);
    expect(now().sources.map((s) => [s.id, s.rows])).toEqual([['sales_2023', 40], ['sales_2024', 40], ['branches', 3]]);
    expect(now().sources[2].columns.find((c) => c.name === 'contact').personal).toBe(true);
    expect(now().profile.rows).toBe(40);
    expect(now().history.present).toBe(before);
    // One is let go of, but not the one the dashboard reads.
    await fails('source.remove', { source: 'sales_2023' }, /The dashboard reads sales_2023.csv/);
    await does('source.remove', { source: 'branches' });
    await does('source.remove', { source: 'sales_2024' });
    expect([now().sources, await tables()]).toEqual([[], []]);
  });
  it('three years become one trend, and come apart again', async () => {
    await addFiles([year(2024), year(2025, 24)]);
    const charts = tiles().map((t) => t.id), report = await does('source.combine', { recipe: { ...startWith(now().sources), tag: 'file' } });
    expect(report.rows).toBe(104);
    expect(now().profile.rows).toBe(104);
    expect(now().fileName).toBe('sales_2023.csv + 2 more');
    expect(tiles().map((t) => t.id)).toEqual(charts);
    expect(await one("SELECT count(DISTINCT date_trunc('year', sold_on)) AS years, CAST(sum(amount) AS DOUBLE) AS total FROM raw")).toEqual({ years: 3, total: 40 * 119.5 * 2 + 24 * 111.5 });
    await fails('source.remove', { source: 'sales_2025' }, /Take the sources apart first/);
    await does('source.separate');
    expect([now().profile.rows, now().fileName, now().combined, usedNow()]).toEqual([40, 'sales_2023.csv', null, ['sales_2023']]);
    expect(now().sources).toHaveLength(3);
  });
  it('a lookup keeps every row and total, and says how many found nothing', async () => {
    await addFiles([branches()]);
    const report = await does('source.combine', { recipe: startWith(now().sources) });
    expect(report.steps.at(-1)).toMatchObject({ op: 'lookup', rowsIn: 40, rowsOut: 40, unmatched: 10 });
    expect(await one('SELECT count(*) AS n, CAST(sum(amount) AS DOUBLE) AS total FROM raw')).toEqual({ n: 40, total: 40 * 119.5 });
    // The mark goes with the column: into the profile, and from there into what is offered for promoting.
    expect(now().profile.columns.find((c) => c.name === 'contact').personal).toBe(true);
    expect(offerNow().columns.find((c) => c.name === 'contact').personal).toBeTruthy();
  });
  it('a repeated key is refused, with the dashboard as it was', async () => {
    await addFiles([branches('b1,West,di@example.com\n')]);
    const before = now();
    await fails('source.combine', { recipe: startWith(now().sources) }, /1 key is there more than once/);
    expect(useSources.getState().stopped.steps.at(-1)).toMatchObject({ repeated: 1, extra: 10, rowsIn: 40, rowsOut: 50 });
    expect([now().profile, now().history, now().combined, now().phase]).toEqual([before.profile, before.history, null, 'ready']);
    // One row for each branch: then it can.
    await does('source.addStep', { source: 'branches', step: { op: 'dedupe', key: ['branch'], keepLatestBy: 'contact' } });
    expect(useSources.getState().counts.branches.rows).toBe(3);
    expect((await does('source.combine', { recipe: startWith(now().sources) })).rows).toBe(40);
  });
  it('a step that cannot run is not kept', async () => {
    await fails('source.addStep', { source: 'sales_2023', step: { op: 'sql', sql: 'SELECT id FROM input' } }, /./);
    expect(now().sources[0].steps).toEqual([]);
    await does('source.addStep', { source: 'sales_2023', step: { op: 'keepRows', filter: { field: 'branch', keep: ['b1'] } } });
    // Alone, its cleaned rows can still take the place of the ones it was read with.
    expect((await does('source.combine', { recipe: startWith(now().sources) })).rows).toBe(10);
    await does('source.dropStep', { source: 'sales_2023', step: now().sources[0].steps[0].id });
    expect(now().profile.rows).toBe(10);
  });
  it('a source is there for SQL, and no chart can be made of it alone', async () => {
    await addFiles([branches()]);
    await runSql('SELECT region, count(*) AS n FROM src_branches GROUP BY 1');
    expect(now().sqlRun).toMatchObject({ ok: true });
    await expect(pinSql('Regions')).rejects.toThrow(/reads branches.csv on its own/);
  });
  it('other data takes the place of all of them', async () => {
    await addFiles([branches()]);
    await loadDataset(year(2026));
    expect([now().sources, now().combined, await tables()]).toEqual([[], null, []]);
  });
  it('a file with the same name takes the place of the one that is open, and is not stacked as a second copy', async () => {
    await addFiles([branches()]);
    expect(now().sources.map((s) => [s.name, s.rows])).toEqual([['sales_2023.csv', 40], ['branches.csv', 3]]);
    await addFiles([branches('b4,East,dee@example.com\n')]);
    expect(now().sources.map((s) => [s.name, s.rows])).toEqual([['sales_2023.csv', 40], ['branches.csv', 4]]);
    expect(now().combined).toBeNull();
    await expect(addFiles([new File(['branch,region\nb1,North\n'], 'branches.csv')])).rejects.toThrow(/is open already/);
    expect(now().sources.map((s) => s.rows)).toEqual([40, 4]);
  });
  it('shows one newly added source on its own, and leaves the others beside it', async () => {
    await addFiles([year(2024), branches()]);
    await does('source.openAlone', { source: 'branches' });
    expect([now().fileName, now().profile.rows, now().combined, now().sources.map((s) => s.id)]).toEqual(['branches.csv', 3, null, ['branches', 'sales_2023', 'sales_2024']]);
    expect(usedNow()).toEqual(['branches']);
  });
  it('keeps a filter whose column is still there when they are combined again', async () => {
    await does('filter.set', { on: 'dashboard', column: 'branch', keep: ['b1'] });
    await addFiles([branches()]);
    await does('source.combine', { recipe: startWith(now().sources) });
    expect(filteredBy().map((f) => f.column)).toEqual(['branch']);
    await does('source.addStep', { source: 'branches', step: { op: 'rename', column: 'contact', to: 'reach' } });
    await does('source.combine', { recipe: startWith(now().sources, now().combined.pipeline) });
    expect(filteredBy().map((f) => f.column)).toEqual(['branch']);
    expect(useSources.getState().told).toBe('');
  });
  it('filters the rows a lookup left blank', async () => {
    await addFiles([branches()]);
    await does('source.combine', { recipe: startWith(now().sources) });
    await does('filter.set', { on: 'dashboard', column: 'region', missing: 'only' });
    expect(filteredBy().map((f) => f.column)).toEqual(['region']);
    expect(now().history.present.layout.filters).toMatchObject([{ missing: 'only' }]);
    expect(await one('SELECT count(*) AS n FROM raw WHERE region IS NULL')).toEqual({ n: 10 });
  });
});

describe('Kept and shared', () => {
  it('come back after a reload, combined as they were', async () => {
    await startAutosave(false);
    await addFiles([year(2024)]);
    await does('source.combine', { recipe: startWith(now().sources) });
    await expect.poll(() => useAutosave.getState().status).toBe('saved');
    await saveNow();
    const { sources, combined, fileName } = now();
    await backToMyWork();
    expect([now().sources, now().combined, now().fileName, now().profile.rows]).toEqual([sources, combined, fileName, 80]);
    expect(await tables()).toEqual(['src_sales_2023', 'src_sales_2024']);
    await does('source.separate');
    expect(now().profile.rows).toBe(40);
  });
  it('a source is saved to the workspace, opened again, and named in what a draft was made of', async () => {
    await addFiles([branches()]);
    await does('source.addStep', { source: 'branches', step: { op: 'rename', column: 'contact', to: 'reach' } });
    const { id } = await does('dataset.register', { source: 'branches', name: 'Branches', grain: ['branch'] });
    const [kept] = useSources.getState().list;
    expect(kept).toMatchObject({ id, name: 'Branches', layer: 'silver', grain: ['branch'], verified: false, lineage: { sources: [{ name: 'branches.csv' }], steps: ['rename'] } });
    expect(kept.file.columns.find((c) => c.name === 'reach').personal).toBe(true);
    await does('source.remove', { source: 'branches' });
    await does('source.open', { dataset: id });
    await does('source.combine', { recipe: startWith(now().sources) });
    const offer = offerNow(), first = firstChoice(offer);
    expect(first.columns).not.toContain('reach');
    await prepare({ title: 'Sales', ...first });
    const { productId } = await does('product.promote', { title: 'Sales', columns: first.columns, parts: first.parts });
    await loadDatasets();
    const gold = useSources.getState().list.find((d) => d.snapshot?.productId === productId);
    expect(gold).toMatchObject({ layer: 'gold', verified: false, lineage: { sources: [{ name: 'sales_2023.csv' }, { name: 'Branches', dataset: id }], steps: ['lookup'] } });
    expect(gold.pipeline.gold.columns.find((c) => c.name === 'reach').personal).toBe(true);
    await does('dataset.remove', { dataset: id });
    expect((await stores().metadata.listDatasets(useWorkspace.getState().current.id)).map((d) => d.layer)).toEqual(['gold']);
  });
  it('a dataset opens on its own when nothing is open', async () => {
    const { id } = await does('dataset.register', { source: 'sales_2023', name: 'Sales', grain: [] });
    closeData();
    await does('source.open', { dataset: id });
    expect([now().fileName, now().profile.rows, now().sources.map((s) => s.datasetId), now().phase]).toEqual(['Sales', 40, [id], 'ready']);
    expect(tiles().length).toBeGreaterThan(0);
  });
});

const registered = () => useSources.getState().list;
const register = async (source, name) => (await does('dataset.register', { source, name, grain: [] })).id;
/** Combines two registered years, saves, and leaves this browser without a copy of either source. */
const savedWithoutCopies = async () => {
  await startAutosave(false);
  await addFiles([year(2024)]);
  const ids = [await register('sales_2023', 'Sales 2023'), await register('sales_2024', 'Sales 2024')];
  copies.large = true;
  await does('source.combine', { recipe: startWith(now().sources) });
  await saveNow();
  await expect.poll(() => useAutosave.getState().status).toBe('partly');
  return ids;
};

describe('Steps after the join, as tools', () => {
  it('are added, kept when combined again and over a reload, and taken back', async () => {
    await startAutosave(false);
    await addFiles([branches()]);
    await fails('source.addPostStep', { step: { op: 'trim', trimSpaces: ['region'] } }, /Combine the sources first/);
    await does('source.combine', { recipe: startWith(now().sources) });
    await does('source.addPostStep', { step: { op: 'keepRows', filter: { field: 'region', keep: ['North'] } } });
    expect(now().profile.rows).toBe(20);
    await fails('source.addPostStep', { step: { op: 'keepRows', filter: { field: 'nope', keep: ['x'] } } }, /no column "nope"/);
    expect(now().profile.rows).toBe(20);
    await does('source.addPostStep', { step: { op: 'trim', select: ['id', 'sold_on', 'branch', 'amount', 'region'] } });
    expect(now().profile.columns.map((c) => c.name)).toEqual(['id', 'sold_on', 'branch', 'amount', 'region']);
    await does('source.combine', { recipe: startWith(now().sources, now().combined.pipeline) });
    expect(now().combined.pipeline.gold.steps.map((s) => s.op)).toEqual(['lookup', 'keepRows', 'trim']);
    await expect.poll(() => useAutosave.getState().status).toBe('saved');
    await saveNow();
    const { combined } = now();
    await backToMyWork();
    expect([now().combined, now().profile.rows]).toEqual([combined, 20]);
    for (const step of combined.pipeline.gold.steps.slice(1)) await does('source.dropPostStep', { step: step.id });
    expect([now().profile.rows, now().combined.pipeline.gold.steps.map((s) => s.op)]).toEqual([40, ['lookup']]);
    expect(now().profile.columns.map((c) => c.name)).toContain('contact');
  });
  it('counts a PII column a post-join trim left out, when the draft is prepared', async () => {
    await addFiles([branches()]);
    await does('source.combine', { recipe: startWith(now().sources) });
    await does('source.addPostStep', { step: { op: 'trim', select: ['id', 'sold_on', 'branch', 'amount', 'region'] } });
    expect(now().profile.columns.map((c) => c.name)).not.toContain('contact');
    const first = firstChoice(offerNow());
    const prepared = await prepare({ title: 'Sales', ...first });
    expect(prepared.origin.leftOut).toEqual(expect.arrayContaining([{ name: 'contact', personal: true }]));
    expect(prepared.origin.leftOut.filter((c) => c.personal).length).toBeGreaterThan(0);
  });
});

describe('Reconnecting registered sources', () => {
  it('has their rows again from the workspace, by their ids', async () => {
    const ids = await savedWithoutCopies();
    expect(now().combined.pipeline.sources.map((s) => s.datasetId)).toEqual(ids);
    const { sources, combined } = now();
    await backToMyWork();
    expect([now().sources, now().combined, now().profile.rows]).toEqual([sources, combined, 80]);
    expect(await tables()).toEqual(['src_sales_2023', 'src_sales_2024']);
  });
  it('takes nothing in the place of a dataset that is gone, not even the same file under the same name', async () => {
    const ids = await savedWithoutCopies();
    await saveNow();
    const workspace = useWorkspace.getState().current.id, { metadata } = stores(), { sources } = now();
    const { file } = (await metadata.listDatasets(workspace)).find((d) => d.id === ids[1]);
    const lineage = { sources: [{ name: 'sales_2024.csv' }], steps: [] };
    await metadata.removeDataset({ requestId: crypto.randomUUID(), actedBy: 'person' }, ids[1]);
    const snapshot = new Uint8Array(await (await (await import('../engine/duckdb')).exportData('again', 'src_sales_2024')).data.arrayBuffer());
    const { sha256 } = await stores().snapshots.save(workspace, snapshot);
    await metadata.registerDataset({ requestId: crypto.randomUUID(), actedBy: 'person' }, workspace, { name: 'Sales 2024', layer: 'raw', grain: [], lineage, file: { sha256, columns: file.columns, pulled: sources[1].pulled } });
    await backToMyWork();
    expect([now().sources, await tables()]).toEqual([[], []]);
    // The combined rows are still here, and still say which datasets they were made of.
    expect([now().profile.rows, now().combined.pipeline.sources.map((s) => s.datasetId)]).toEqual([80, ids]);
    expect(now().chat.at(-1).text).toMatch(/sales_2024.csv couldn't be opened again from the workspace/);
  });
  it('a dataset registered or removed after combining changes what is saved of the combination', async () => {
    await addFiles([year(2024)]);
    await does('source.combine', { recipe: startWith(now().sources) });
    const id = await register('sales_2024', 'Later');
    expect(now().combined.pipeline.sources.map((s) => s.datasetId)).toEqual([undefined, id]);
    await does('dataset.remove', { dataset: id });
    expect(now().combined.pipeline.sources.map((s) => s.datasetId)).toEqual([undefined, undefined]);
    expect(now().sources.map((s) => s.datasetId)).toEqual([undefined, undefined]);
  });
  it('a Gold dataset never opens the rows of another version', async () => {
    await register('sales_2023', 'Sales');
    await addFiles([branches()]);
    await does('source.combine', { recipe: startWith(now().sources) });
    const offer = offerNow(), first = firstChoice(offer);
    await prepare({ title: 'Regions', ...first });
    const { productId } = await does('product.promote', { title: 'Regions', columns: first.columns, parts: first.parts });
    await loadDatasets();
    const gold = registered().find((d) => d.snapshot?.productId === productId);
    useSources.setState({ list: [{ ...gold, snapshot: { ...gold.snapshot, sha256: '0'.repeat(64) } }] });
    await does('source.separate');
    await fails('source.open', { dataset: gold.id }, /data of an earlier version/);
  });
});
