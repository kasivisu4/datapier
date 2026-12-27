// Charts of a rate: how often a true/false column is true, by group, and ratios only SQL can say.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeStorage } from './fakeRunner';
import { SUBSCRIPTIONS } from './engine.fixture.mjs';

vi.stubGlobal('sessionStorage', fakeStorage());
vi.stubGlobal('localStorage', fakeStorage());
vi.stubGlobal('location', new URL('http://localhost/'));
vi.stubGlobal('document', { addEventListener: () => {} });
const chatJson = vi.hoisted(() => vi.fn());
vi.mock('../llm/client', async (real) => ({ ...(await real()), chatJson }));
const node = vi.hoisted(() => ({}));
vi.mock('../engine/duckdb', async (real) => { Object.assign(node, await (await import('./engine.fixture.mjs')).nodeEngine()); return { ...(await real()), ...node.engine }; });
const { useApp, closeData, compileContext, loadDataset, tileSpec, tileShape, tiles } = await import('./store');
const { prompt } = await import('./prompt');
const { runById } = await import('../tools');
const { autoTitle } = await import('../spec/compile');

const RATE = { mark: 'bar', x: { field: 'plan_tier' }, y: { field: 'is_churned', aggregate: 'mean' } };
const create = (args) => runById('chart.create', { title: 'Churn rate by plan tier', ...args }, 'model');
const added = () => tiles().at(-1);
/** Worked out from the file itself. */
const truth = () => {
  const by = {};
  for (const l of SUBSCRIPTIONS.split('\n').slice(1)) { const c = l.split(','); (by[c[2]] ??= []).push(c[6] === 'true'); }
  return Object.fromEntries(Object.entries(by).map(([k, v]) => [k, (100 * v.filter(Boolean).length) / v.length]));
};
const drawn = (spec = tileShape(added())) => Object.fromEntries(node.run(`SELECT "plan_tier" AS k, ${spec.y} AS v FROM data GROUP BY 1`).map((r) => [r.k, r.v]));
const close = (got, want) => { expect(Object.keys(got).sort()).toEqual(Object.keys(want).sort()); for (const k in want) expect(got[k]).toBeCloseTo(want[k], 6); };

beforeEach(async () => {
  closeData();
  useApp.setState({ llmStatus: 'offline' });
  await loadDataset(new File([SUBSCRIPTIONS], 'saas_subscriptions.csv'));
  useApp.setState({ llmStatus: 'ok', mode: 'hybrid', llm: { provider: 'custom', baseUrl: 'http://localhost:1234/v1', model: 'm', apiKey: '', shareValues: false } });
});

describe('Churn rate by plan tier', () => {
  it('is one chart from one prompt', async () => {
    chatJson.mockReset();
    chatJson.mockResolvedValueOnce({ calls: [{ tool: 'chart.create', args: { title: 'Churn rate by plan tier', spec: RATE } }], done: true, message: 'Added it.', next: [] });
    await prompt('Show me a bar chart comparing churn rate by plan tier');
    expect(chatJson.mock.calls[0][1].map((m) => m.content).join('\n')).toMatch(/is_churned \(true\/false/);
    expect(useApp.getState().chat.find((c) => c.kind === 'run').calls).toMatchObject([{ tool: 'chart.create', ok: true }]);
    expect(tileSpec(added()).title).toBe('Churn rate by plan tier');
    expect(tileShape(added())).toMatchObject({ type: 'bar-by-category', x: 'plan_tier', yLabel: 'is_churned rate (%)', overall: { percent: true } });
    close(drawn(), truth());
  });
  /** Every message sent to the model for one step. */
  const sent = (step) => chatJson.mock.calls[step][1].map((m) => m.content).join('\n');
  const reply = () => useApp.getState().chat.find((c) => c.kind === 'run').message;
  const TITLE = 'Churn rate by plan tier', named = () => tiles().filter((t) => tileSpec(t).title === TITLE);
  const ASK = 'Show me a bar chart comparing churn rate by plan tier', CALL = { tool: 'chart.create', args: { title: TITLE, spec: RATE } };
  it('is known as new in the step after it was added, and what was there isn\'t', async () => {
    chatJson.mockReset();
    chatJson.mockResolvedValueOnce({ calls: [CALL], done: false, message: '', next: [] }).mockResolvedValueOnce({ calls: [], done: true, message: 'I added it.', next: [] });
    await prompt(ASK);
    expect(sent(0)).not.toContain('NEW:');
    const lines = sent(1).split('\n').filter((l) => l.includes('NEW:'));
    expect(lines).toEqual([expect.stringContaining(`- ${added().id} | ${TITLE} |`)]);
    expect(sent(1)).toContain('One new chart. No other chart has this title.');
    expect(named()).toHaveLength(1);
    // For the next prompt it is a chart like any other.
    chatJson.mockResolvedValueOnce({ calls: [], done: true, message: 'Fine.', next: [] });
    await prompt('Thanks, tell me about the dashboard');
    expect(sent(2)).toContain(TITLE);
    expect(sent(2)).not.toContain('NEW:');
  });
  it('is said to share its title only when another chart had it before', async () => {
    expect((await create({ spec: RATE })).result).toMatchObject({ title: TITLE, added: 'One new chart. No other chart has this title.' });
    const [first] = named();
    expect((await create({ spec: { ...RATE, x: { field: 'region' } } })).result.added).toBe(`One new chart. ${first.id} already had this title.`);
    expect((await create({ title: 'By SQL', sql: 'SELECT plan_tier, avg(mrr) AS v FROM data GROUP BY 1' })).result.added).toBe('One new chart. No other chart has this title.');
  });
  it('is confirmed plainly when the model goes on guessing what it shows', async () => {
    chatJson.mockReset();
    chatJson.mockResolvedValueOnce({ calls: [CALL], done: true, message: 'Starter churns most.', next: [] }).mockResolvedValue({ calls: [], done: true, message: 'The dashboard already had this tile, so you now have two. Starter is highest.', next: [] });
    await prompt(ASK);
    expect(named()).toHaveLength(1);
    expect(reply()).toBe(`I added "${TITLE}" to the dashboard. Undo reverts it.`);
  });
  it('leaves out rows where it isn\'t known, and counts the true ones as a total', async () => {
    node.run('CREATE OR REPLACE TABLE raw AS SELECT * REPLACE (CASE WHEN region = \'West\' THEN NULL ELSE is_churned END AS is_churned) FROM raw');
    await create({ spec: RATE });
    const known = Object.fromEntries(node.run('SELECT plan_tier AS k, 100.0 * count(*) FILTER (WHERE is_churned) / count(is_churned) AS v FROM raw GROUP BY 1').map((r) => [r.k, r.v]));
    close(drawn(), known);
    await create({ title: 'Churned customers', spec: { ...RATE, y: { field: 'is_churned', aggregate: 'sum' } } });
    const counts = Object.fromEntries(node.run('SELECT plan_tier AS k, count(*) FILTER (WHERE is_churned) AS v FROM raw GROUP BY 1').map((r) => [r.k, r.v]));
    close(drawn(), counts);
  });
  it('can be answered as a rate, under a title that says so', async () => {
    expect(autoTitle(RATE, compileContext())).toBe('is_churned rate by plan_tier');
    const r = await runById('answer.show', { question: 'q', title: 'Percent churned by plan', explanation: 'e', spec: { filter: [], ...RATE } }, 'model');
    expect(r.ok).toBe(true);
    close(Object.fromEntries(r.result.rows.map((x) => Object.values(x))), truth());
  });
});

describe('A ratio only SQL can say', () => {
  const sql = 'SELECT plan_tier, 100.0 * avg(CASE WHEN is_churned THEN 1.0 ELSE 0.0 END) AS churn_rate FROM data GROUP BY 1 ORDER BY 2 DESC';
  it('is a chart too, and follows the dashboard\'s filters', async () => {
    expect(await create({ sql })).toMatchObject({ ok: true, result: { shows: 'bar drawn from the SQL', rowCount: 3 } });
    const { id, source } = added();
    expect(source).toMatchObject({ kind: 'answer', sql });
    close(Object.fromEntries(useApp.getState().tileData[id].rows.map((r) => [r.plan_tier, r.churn_rate])), truth());
    await runById('filter.set', { on: 'dashboard', column: 'plan_tier', keep: ['Pro'] }, 'user');
    expect(useApp.getState().tileData[id].rows).toHaveLength(1);
  });
  it('is refused in plain words when it can\'t be drawn, and adds nothing', async () => {
    const before = tiles().length;
    expect((await create({ sql, spec: RATE })).error).toContain('Give one of spec and sql');
    expect((await create({ sql: 'SELECT count(*) AS n FROM data' })).error).toBe('A bar chart needs two columns from the SQL: first what to group by, then the number.');
    expect((await create({ sql: 'SELECT nope FROM data' })).error).toContain('The SQL did not run');
    expect(tiles()).toHaveLength(before);
  });
});

describe('What a bar chart that can\'t be drawn says', () => {
  it.each([
    ['a true/false column as it is', { ...RATE, y: { field: 'is_churned' } }, '"is_churned" is true or false: for how often it is true, use y: {"field":"is_churned","aggregate":"mean"}.'],
    ['two groups', { ...RATE, y: { field: 'region' } }, '"plan_tier" and "region" are both groups.'],
    ['two numbers', { ...RATE, x: { measure: 'rows' } }, 'Both x and y are numbers here'],
    ['no number', { mark: 'bar', x: { field: 'plan_tier' } }, 'It has only the groups'],
  ])('%s', async (_, spec, says) => {
    const { ok, error } = await create({ spec });
    expect(ok).toBe(false);
    expect(error).toContain('A bar chart compares groups by a number');
    expect(error).toContain(says);
  });
});
