// Review and governance, all the way over a real database engine: the cleaning query, the flags the checks raise, what
// blocks a version and what lets it through, readers' questions, and what is new since a visit. In memory, as in the demo.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeStorage } from './fakeRunner';
import { SUBSCRIPTIONS } from './engine.fixture.mjs';

vi.stubGlobal('sessionStorage', fakeStorage());
vi.stubGlobal('localStorage', fakeStorage());
vi.stubGlobal('location', new URL('http://localhost/'));
vi.stubGlobal('history', { replaceState: () => {} });
vi.stubGlobal('document', { addEventListener: () => {} });
vi.mock('../engine/duckdb', async (real) => ({ ...(await real()), ...(await (await import('./engine.fixture.mjs')).nodeEngine()).engine }));
const { useApp, closeData, loadDataset, undo } = await import('./store');
const { useWorkspace } = await import('./person');
const { startWorkspaces, stores } = await import('./workspace');
const { countSteps, offerNow, reviewNow, stateOf, useLast, useProducts } = await import('./products');
const { answersToGive, makePacket, useFlagList, useSince } = await import('./governance');
const { packetHtml } = await import('../core/packet');
const { firstChoice } = await import('../spec/promote');
const { query } = await import('../engine/duckdb');
const { run, runById, toolsFor, TOOLS } = await import('../tools');

const does = async (tool, args = {}) => { const r = await run(tool, args); if (!r.ok) throw new Error(`${tool}: ${r.error}`); return r.result; };
const at = () => useApp.getState().product.at;
const flags = () => useFlagList.getState().flags;
/** Once they are read for what is open now. */
const settled = async () => { await expect.poll(() => useFlagList.getState().of === useApp.getState().product && useFlagList.getState().loaded).toBe(true); await expect.poll(() => useLast.getState().last !== undefined || useApp.getState().product?.kind !== 'draft').toBe(true); return flags(); };
const count = async (view) => Number((await query(`SELECT count(*) AS n FROM ${view}`))[0].n);
const open = async (text = SUBSCRIPTIONS) => { closeData(); await loadDataset(new File([text], 'subs.csv')); expect(useApp.getState().error).toBeNull(); };
async function draft(product, change = {}) {
  const first = firstChoice(offerNow());
  const made = await does('product.promote', { title: 'Subs', ...first, ...change, ...(product ? { product } : {}) });
  await does('product.openDraft', { product: made.productId });
  await settled();
  return made.productId;
}
const publish = async () => { await does('product.submit'); await settled(); await does('product.publish'); await settled(); };
const as = (role) => useWorkspace.setState((s) => ({ current: { ...s.current, role } }));

beforeEach(async () => {
  startWorkspaces();
  await expect.poll(() => useWorkspace.getState().status).toBe('ready');
  as('owner');
  useApp.setState({ llmStatus: 'offline' });
  await open();
});

const CLEAN = "SELECT * FROM raw WHERE region <> 'North'";

describe('The cleaning query', () => {
  it('runs before the definitions, and Undo takes it back', async () => {
    const raw = await count('raw'), view = useApp.getState().history.present.brief && (await import('./store')).pack().viewName;
    expect(await countSteps()).toMatchObject({ raw: 244, brief: 244 });
    await does('brief.clean', { sql: `${CLEAN};` });
    const left = await count('silver');
    expect(left).toBeLessThan(raw);
    expect(await count(view)).toBe(left);
    expect(await countSteps()).toMatchObject({ raw, silver: left, brief: left });
    await does('brief.clean', { sql: "SELECT * FROM raw WHERE region = 'North'" });
    expect(await count(view)).toBe(raw - left);
    await undo();
    expect([await count(view), useApp.getState().history.present.brief.silver]).toEqual([left, CLEAN]);
    await undo();
    expect([await count(view), useApp.getState().history.present.brief.silver]).toEqual([raw, undefined]);
    await expect(count('silver')).rejects.toThrow();
  });
  it.each([
    ['SELECT region FROM raw', /leaves out "customer_email"/], ['SELECT *, 1 AS x FROM raw', /adds "x"/], ['SELECT * REPLACE (CAST(mrr AS VARCHAR) AS mrr) FROM raw', /changes the type of "mrr"/],
    ['SELECT * FROM raw WHERE random() < 0.5', /other rows each time/], ['SELECT * FROM raw USING SAMPLE 10', /other rows each time/], ["SELECT * FROM raw WHERE signup_date < current_date", /other rows each time/],
    ['SELECT * FROM raw WHERE false', /no rows/], ['SELECT a.* FROM raw a, raw b', /10 times/], ['SELECT * FROM nothing', /nothing/], ['SELEC', /./],
  ])('%s is refused, and nothing changes', async (sql, why) => {
    await does('brief.clean', { sql: CLEAN });
    const before = useApp.getState().history.present, n = await count('silver');
    expect(await run('brief.clean', { sql })).toMatchObject({ ok: false, error: expect.stringMatching(why) });
    expect([useApp.getState().history.present === before, await count('silver')]).toEqual([true, n]);
  });
  it('is left out, and says so, when a new file can\'t be cleaned by it', async () => {
    await does('brief.clean', { sql: "SELECT * FROM raw WHERE CAST(seats AS INTEGER) > 2" });
    await loadDataset(new File([SUBSCRIPTIONS.replaceAll(/,(\d+),(true|false)/g, ',many,$2')], 'subs.csv'));
    expect(useApp.getState().phase).toBe('ready');
    expect(useApp.getState().history.present.brief.silver).toBeUndefined();
    expect(useApp.getState().chat.some((c) => /cleaning query was left out/.test(c.text ?? ''))).toBe(true);
  });
  it('goes with a draft only when it says the same on the columns that go in', async () => {
    const first = firstChoice(offerNow());
    await does('brief.clean', { sql: "SELECT * FROM raw WHERE customer_email <> 'p1@example.com'" });
    expect(await run('product.promote', { title: 'Subs', ...first })).toMatchObject({ ok: false, error: expect.stringMatching(/can't run on the columns you chose/) });
    await open([...SUBSCRIPTIONS.split('\n'), ...Array.from({ length: 6 }, (_, i) => `other${i}@example.com,2025-01-01,Starter,North,29,1,true`)].join('\n'));
    await does('brief.clean', { sql: 'SELECT DISTINCT * FROM raw' });
    expect(await run('product.promote', { title: 'Subs', ...first })).toMatchObject({ ok: false, error: expect.stringMatching(/gives other rows/) });
    await does('brief.clean', { sql: CLEAN });
    await draft();
    expect(at().metadata.silver).toBe(CLEAN);
    expect(await count('silver')).toBeLessThan(await count('raw'));
    expect((await reviewNow()).artifact.steps).toMatchObject({ raw: 250, silver: expect.any(Number) });
  });
});

describe('Flags', () => {
  it('stop a version with too many rows gone, until an Owner says why, which readers get', async () => {
    await does('brief.clean', { sql: CLEAN });
    await draft();
    await does('product.submit');
    const [f] = (await settled()).filter((x) => x.item === 'silver');
    expect(f).toMatchObject({ severity: 'error', status: 'open', title: expect.stringMatching(/The cleaning query leaves out \d+ rows \(\d+\.\d%\)/) });
    expect(await run('product.publish', {})).toMatchObject({ ok: false, error: expect.stringContaining(f.title) });
    as('engineer');
    expect(await run('flag.override', { flag: f.id, note: 'Fine' })).toMatchObject({ ok: false });
    as('owner');
    await does('flag.override', { flag: f.id, note: 'We left the north in May.' });
    expect(flags().find((x) => x.id === f.id).status).toBe('overridden');
    const packet = await makePacket(), text = JSON.stringify(packet);
    expect(packet).toMatchObject({ state: 'draft', signOff: null, flags: [{ override: { note: 'We left the north in May.' } }] });
    expect(text).not.toMatch(/@example\.com|SELECT/);
    await does('product.publish');
    expect(at().overrides).toMatchObject([{ note: 'We left the north in May.' }]);
    expect(packetHtml(await makePacket())).toMatch(/We left the north in May\./);
    // The next version from it says the same, so it is found again: an override is of one version.
    await does('product.nextVersion');
    await does('product.submit');
    expect((await settled()).filter((x) => x.version === 2).map((x) => x.status)).toEqual(['open']);
  });
  it('are only a warning under 5%, and of columns that miss many more values than before', async () => {
    const product = await draft();
    await publish();
    await open(SUBSCRIPTIONS.split('\n').map((l, i) => (i && i % 5 === 0 ? l.replace(/,(North|South|East|West),/, ',,') : l)).join('\n'));
    await does('brief.clean', { sql: 'SELECT * FROM raw WHERE seats > 1' });
    await draft(product);
    await does('product.submit');
    expect((await settled()).filter((x) => x.version === 2).map((f) => [f.kind, f.item, f.severity]).sort()).toEqual([['missing_up', 'region', 'warning'], ['rows_dropped', 'silver', 'warning']]);
    expect(JSON.stringify(flags())).not.toMatch(/example\.com|North/);
    // The file that was compared is gone again.
    await expect(count('compared_rows')).rejects.toThrow();
    await does('product.publish');
    expect(at().version).toBe(2);
    expect(useApp.getState().profile.rows).toBe(244);
  });
  it('a model may only suggest, on a draft, and never as an error', async () => {
    const suggest = (args) => runById('flag.suggest', { about: 'draft', severity: 'warning', title: 'Look at the filters', ...args }, 'model');
    expect(await suggest()).toMatchObject({ ok: false });
    await draft();
    expect(await suggest({ severity: 'error' })).toMatchObject({ ok: false });
    expect(await suggest()).toMatchObject({ ok: true });
    expect(flags()).toMatchObject([{ source: 'ai', severity: 'warning', status: 'open' }]);
    await does('flag.resolve', { flag: flags()[0].id });
    const human = Object.keys(TOOLS).filter((id) => id.startsWith('flag.') && id !== 'flag.suggest').concat('brief.clean', 'people.requireOtherReviewer', 'product.packet', 'product.seen', 'product.publish');
    const offered = toolsFor('model').map((t) => t.id);
    for (const id of human) expect(offered, id).not.toContain(id);
    for (const id of human) expect(await runById(id, {}, 'model'), id).toMatchObject({ ok: false });
  });
});

describe('Definitions in the next version', () => {
  it('are asked about only when they are new or changed', async () => {
    const product = await draft(), field = at().metadata.brief.find((f) => f.value === 'plan_tier').id;
    await does('product.submit');
    await does('product.check', { kind: 'definition', item: field, ok: true });
    await does('product.publish');
    await does('product.nextVersion');
    await settled();
    const state = (id) => stateOf(useApp.getState().history.present.brief.fields[id], useLast.getState().last), others = at().metadata.brief.filter((f) => f.value !== null && f.id !== field);
    expect(state(field)).toBe('unchanged');
    // What was agreed to is carried over, and readers aren't told it is assumed.
    expect(at().metadata.brief.find((f) => f.id === field).confirmed).toBe(true);
    expect(others.map((f) => state(f.id))).toEqual(others.map(() => 'unconfirmed'));
    await does('brief.set', { field, value: 'region' });
    expect(state(field)).toBe('changed');
    expect(at().productId).toBe(product);
  });
});

describe('A reader', () => {
  it('sends a question to Build, and gets the answer with its chart, which is worked out again on every version', async () => {
    const product = await draft();
    await publish();
    await does('flag.ask', { question: ' Which plan has most rows? ' });
    const [q] = flags();
    expect(q).toMatchObject({ source: 'reader_question', status: 'open', title: 'Which plan has most rows?' });
    expect(useProducts.getState().lines.find((l) => l.id === product)?.questions ?? 1).toBe(1);
    // An answer that was worked out from a spec on screen.
    const { showAnswer } = await import('./store');
    await showAnswer('Rows by plan?', 'Rows by plan', 'Counts the rows.', { spec: { mark: 'bar', x: { field: 'plan_tier' }, y: { measure: 'rows' } } });
    const [given] = answersToGive().slice(-1);
    await does('flag.answer', { flag: q.id, text: 'Starter.', answer: given.id });
    expect(flags()[0]).toMatchObject({ status: 'resolved', reply: { text: 'Starter.', question: { question: 'Rows by plan?' } } });
    expect(JSON.stringify(flags()[0].reply.question)).not.toMatch(/rows":\[|example/);
    await does('flag.showAnswer', { flag: q.id });
    expect(Object.values(useApp.getState().answers).at(-1)).toMatchObject({ status: 'done', question: 'Rows by plan?' });
    // The next version has no such column, so the answer would be wrong.
    await open();
    const first = firstChoice(offerNow());
    await draft(product, { columns: first.columns.filter((c) => c !== 'plan_tier'), parts: [] });
    await does('product.submit');
    expect((await settled()).filter((f) => f.kind === 'question_failed')).toMatchObject([{ severity: 'error', item: q.id, version: 2 }]);
    expect(await run('product.publish', {})).toMatchObject({ ok: false });
  });
  it('is told what is new since the version they read last, until they say so', async () => {
    const product = await draft();
    await publish();
    await expect.poll(() => stores().metadata.lastSeen(product)).toBe(1);
    expect(useSince.getState().of).toBeNull();
    await open(SUBSCRIPTIONS.split('\n').slice(0, 200).join('\n'));
    await draft(product);
    await publish();
    await expect.poll(() => useSince.getState().of).not.toBeNull();
    expect(useSince.getState()).toMatchObject({ seen: 1, since: { version: 1, newData: true } });
    await does('product.close');
    await does('product.open', { product });
    await expect.poll(() => useSince.getState().seen).toBe(1);
    await does('product.seen');
    expect([useSince.getState().of, await stores().metadata.lastSeen(product)]).toEqual([null, 2]);
  });
});

describe('A different reviewer', () => {
  it('is required once an Owner says so, and nobody then publishes their own', async () => {
    await does('people.requireOtherReviewer', { on: true });
    expect(useWorkspace.getState().current.fourEyes).toBe(true);
    await draft();
    await does('product.submit');
    await settled();
    expect(await run('product.publish', {})).toMatchObject({ ok: false, error: expect.stringMatching(/reviewer|someone else/i) });
    await does('people.requireOtherReviewer', { on: false });
    await does('product.publish');
    expect((await makePacket()).signOff.selfVerified).toBe(true);
  });
});
