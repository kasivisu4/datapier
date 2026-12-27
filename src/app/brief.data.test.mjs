// Questions in Brief: their own conversation, follow-ups about the last answer, and a dashboard that stays as it is.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeStorage } from './fakeRunner';
import { SUBSCRIPTIONS } from './engine.fixture.mjs';

vi.stubGlobal('sessionStorage', fakeStorage());
vi.stubGlobal('localStorage', fakeStorage());
vi.stubGlobal('location', new URL('http://localhost/'));
vi.stubGlobal('document', { addEventListener: () => {} });
const chatJson = vi.hoisted(() => vi.fn());
vi.mock('../llm/client', async (real) => ({ ...(await real()), chatJson }));
vi.mock('../engine/duckdb', async (real) => ({ ...(await real()), ...(await (await import('./engine.fixture.mjs')).nodeEngine()).engine }));
const { useApp, addChat, closeData, inTalk, loadDataset, openWorkspace } = await import('./store');
const { choose, prompt } = await import('./prompt');

const call = (tool, args) => ({ calls: [{ tool, args }], done: false, message: '', next: [] });
const say = (message) => ({ calls: [], done: true, message, next: [] });
const show = (title, spec) => call('answer.show', { question: title, title, explanation: 'Worked out from the data.', spec: { filter: [], mark: 'bar', ...spec } });
const MRR = { y: { field: 'mrr', aggregate: 'sum' } }, enterprise = { column: 'plan_tier', keep: ['Enterprise'] };
const filterAll = call('filter.set', { on: 'dashboard', ...enterprise });

/** Asks it, with what the model replies step by step. Returns the first message it was sent. */
async function asks(text, ...replies) {
  chatJson.mockReset();
  for (const r of replies) chatJson.mockResolvedValueOnce(r);
  await prompt(text);
  return chatJson.mock.calls[0]?.[1].map((m) => m.content).join('\n');
}
const chat = (talk) => inTalk(useApp.getState().chat, talk).filter((c) => c.kind !== 'note');
const asked = (talk) => chat(talk).flatMap((c) => (c.kind === 'user' ? [c.text] : []));
const lastAnswer = () => useApp.getState().answers[useApp.getState().chat.findLast((c) => c.kind === 'answer').answerId];
const filters = () => useApp.getState().history.present.layout.filters ?? [];
const churn = () => asks('How many customers are on each plan tier?', show('Churned customers', { x: { field: 'plan_tier' }, y: { measure: 'rows' } }), say('Starter has the most churned customers.'));

beforeEach(async () => {
  closeData();
  useApp.setState({ llmStatus: 'offline' });
  await loadDataset(new File([SUBSCRIPTIONS], 'saas_subscriptions.csv'));
  useApp.setState({ llmStatus: 'ok', mode: 'hybrid', llm: { provider: 'custom', baseUrl: 'http://localhost:1234/v1', model: 'm', apiKey: '', shareValues: false } });
});

describe('Brief and Explore', () => {
  it('each have a conversation of their own, on screen and for the model', async () => {
    await churn();
    expect(asked('explore')).toEqual(['How many customers are on each plan tier?']);
    openWorkspace('brief');
    expect(chat('brief')).toEqual([]);
    const sent = await asks('What is our total MRR?', show('Total MRR', { mark: 'number', ...MRR }), say('It is $85,000.'));
    expect(sent).not.toMatch(/Churned customers|Earlier in this conversation/);
    expect(chat('brief').map((c) => c.kind)).toEqual(['user', 'run', 'answer']);
    openWorkspace('explore');
    expect(chat('explore').map((c) => c.kind)).toEqual(['user', 'run', 'answer']);
    const next = await asks('And for each region?', say('Done.'));
    expect(next).toContain('Churned customers');
    expect(next).not.toContain('MRR?');
  });
  it('keep an answer where it was asked, wherever the person is when it comes', async () => {
    openWorkspace('brief');
    chatJson.mockReset();
    chatJson.mockImplementationOnce(async () => { openWorkspace('explore'); return show('Total MRR', { mark: 'number', ...MRR }); });
    chatJson.mockResolvedValueOnce(say('It is $85,000.'));
    await prompt('What is our total MRR?');
    expect(chat('brief').map((c) => c.kind)).toEqual(['user', 'run', 'answer']);
    expect(chat('explore')).toEqual([]);
  });
  it('both show what an AI agent did', () => {
    addChat({ kind: 'run', id: 'a', by: 'Claude', status: 'done', step: 1, calls: [] });
    expect([chat('brief').length, chat('explore').length]).toEqual([1, 1]);
  });
});

describe('A follow-up in Brief', () => {
  const Q1 = () => asks('How does MRR split by plan tier?', show('MRR by plan tier', { x: { field: 'plan_tier' }, ...MRR }), say('Enterprise brings in the most.'));
  const byRegion = show('Enterprise MRR by region', { filter: [enterprise], x: { field: 'region' }, ...MRR });

  it('is about the answer before it, whatever was asked in Explore', async () => {
    await churn();
    openWorkspace('brief');
    await Q1();
    const sent = await asks('Break that down by region for Enterprise only', byRegion, say('West leads.'));
    const earlier = sent.slice(sent.indexOf('Earlier in this conversation'), sent.indexOf('Dashboard tiles'));
    expect(earlier).toContain('How does MRR split by plan tier?');
    expect(earlier).toContain('"field":"mrr","aggregate":"sum"');
    expect(earlier).toContain('keep its measure');
    expect(earlier).not.toMatch(/churn/i);
  });
  it('narrows its own answer, even when the model reaches for the dashboard\'s filter', async () => {
    openWorkspace('brief');
    await Q1();
    const before = useApp.getState().history.present;
    const sent = await asks('Break that down by region for Enterprise only', filterAll, byRegion, say('West leads.'));
    expect(sent).toContain('Never narrow the dashboard for a question');
    // Its Tool is there, once.
    expect(sent.split('- answer.show(')).toHaveLength(2);
    expect(useApp.getState().history.present).toBe(before);
    expect(filters()).toEqual([]);
    expect(lastAnswer().spec.chart.filter).toEqual([{ role: 'category', keep: ['Enterprise'] }]);
    expect(lastAnswer().rows.length).toBe(4);
    // It is answered, so there is nothing left to offer.
    expect(chat('brief').some((c) => c.kind === 'choice')).toBe(false);
  });
  it('asks before it filters the whole dashboard, and says what that changes', async () => {
    openWorkspace('brief');
    await asks('Filter the dashboard to Enterprise', filterAll, say('This changes every chart, so choose it below.'));
    expect(filters()).toEqual([]);
    const offer = chat('brief').at(-1);
    expect(offer).toMatchObject({ kind: 'choice', text: expect.stringContaining('every chart and number') });
    expect(offer.options.map((o) => o.label)).toEqual(['Filter the whole dashboard to only Enterprise (plan_tier)', 'Leave the dashboard as it is']);
    await choose(offer.id, offer.options[0].label);
    expect(filters()).toEqual([{ role: 'category', keep: ['Enterprise'] }]);
    expect(inTalk(useApp.getState().chat, 'brief').at(-1).text).toBe('Done: filter the whole dashboard to only Enterprise (plan_tier). Undo reverts it.');
  });
  it('can leave the dashboard as it is, and offers no filter the data can\'t have', async () => {
    openWorkspace('brief');
    await asks('Filter the dashboard to Enterprise', filterAll, say('Choose it below.'));
    const offer = chat('brief').at(-1);
    await choose(offer.id, 'Leave the dashboard as it is');
    expect(filters()).toEqual([]);
    expect(chat('brief').at(-1).chosen).toBe('Leave the dashboard as it is');
    await asks('Filter the dashboard to Gold', call('filter.set', { on: 'dashboard', column: 'plan_tier', keep: ['Gold'] }), say('There is no Gold plan.'));
    expect(chat('brief').at(-1).kind).toBe('run');
  });
  it('in Explore, filters the dashboard as before', async () => {
    await asks('Only Enterprise', filterAll, say('Filtered.'));
    expect(filters()).toEqual([{ role: 'category', keep: ['Enterprise'] }]);
  });
});

describe('A model that may not see values', () => {
  it('is told which number an answer showed, not the rows or what they were filtered to', async () => {
    useApp.setState((s) => ({ llm: { ...s.llm, provider: 'openai', baseUrl: 'https://api.openai.com/v1' } }));
    openWorkspace('brief');
    await asks('How is that one doing?', show('Enterprise MRR by region', { filter: [enterprise], x: { field: 'region' }, ...MRR }), say('Well.'));
    const sent = await asks('And by month?', say('Hm.'));
    expect(sent).toContain('"field":"mrr","aggregate":"sum"');
    expect(sent).toContain('for some of the rows');
    expect(sent).not.toContain('Enterprise');
  });
});
