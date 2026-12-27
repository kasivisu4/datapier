// A prompt whose model failed: what the person reads, and Retry.
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeStorage } from './fakeRunner';
import { SUBSCRIPTIONS } from './engine.fixture.mjs';

vi.stubGlobal('sessionStorage', fakeStorage());
vi.stubGlobal('localStorage', fakeStorage());
vi.stubGlobal('location', new URL('http://localhost/'));
vi.stubGlobal('document', { addEventListener: () => {} });
vi.mock('../engine/duckdb', async (real) => ({ ...(await real()), ...(await (await import('./engine.fixture.mjs')).nodeEngine()).engine }));
const { ask, askAgain, useApp, closeData, loadDataset, tiles } = await import('./store');
const { prompt, retry } = await import('./prompt');
const { ChatItemView } = await import('../ui/Chat');

const NOT_LOADED = 'Failed to load model "m".', PLAIN = "The model isn't loaded in LM Studio. Load it or pick another model.";
let replies = [];
/** Each request takes the next reply; an error text is a refusal. */
const next = () => { const r = replies.shift(); return typeof r === 'string' ? new Response(JSON.stringify({ error: { message: r } }), { status: 400 }) : new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(r) } }] })); };
const chat = () => useApp.getState().chat;
const heading = { calls: [{ tool: 'block.heading', args: { text: 'Churn' } }], done: false, message: '', next: [] };
const done = { calls: [], done: true, message: 'All done.', next: [] };
const headings = () => tiles().filter((t) => t.source.kind === 'heading').length;
const drawn = (item) => { Object.assign(useApp.getInitialState(), useApp.getState()); return renderToStaticMarkup(createElement(ChatItemView, { item })); };

beforeEach(async () => {
  closeData();
  useApp.setState({ llmStatus: 'offline' });
  await loadDataset(new File([SUBSCRIPTIONS], 'subs.csv'));
  vi.stubGlobal('fetch', async () => next());
  useApp.setState({ chat: [], llmStatus: 'ok', mode: 'auto', llm: { baseUrl: 'http://localhost:1234/v1', model: 'm', apiKey: '', shareValues: false } });
});

describe('A prompt the model failed', () => {
  it('says what to do, with Retry, and keeps the server\'s words apart', async () => {
    replies = [NOT_LOADED];
    await prompt('Put a heading over the churn charts');
    const run = chat().at(-1);
    expect(run).toMatchObject({ kind: 'run', status: 'error', message: PLAIN, retry: true });
    expect(run.why).toContain('answered 400');
    const html = drawn(run);
    expect(html).toContain('Retry');
    expect(html.indexOf('answered 400')).toBeGreaterThan(html.indexOf('<details'));
  });
  it('is asked again in its place, without doing twice what was half done', async () => {
    replies = [heading, NOT_LOADED];
    await prompt('Put a heading over the churn charts');
    expect(headings()).toBe(1);
    const failed = chat().at(-1).id;
    replies = [heading, done];
    await retry(failed);
    expect(headings()).toBe(1);
    expect(chat().map((c) => c.kind)).toEqual(['user', 'run']);
    expect(chat().at(-1)).toMatchObject({ status: 'done', message: expect.stringContaining('All done.') });
    // Once.
    await retry(failed);
    expect(chat()).toHaveLength(2);
  });
  it('leaves what the person did after it', async () => {
    replies = [heading, NOT_LOADED];
    await prompt('Put a heading over the churn charts');
    const { run } = await import('../tools');
    await run('block.heading', { text: 'Mine' });
    replies = [done];
    await retry(chat().findLast((c) => c.kind === 'run').id);
    expect(tiles().filter((t) => t.source.kind === 'heading').map((t) => t.source.text)).toContain('Mine');
  });
});

it('a question whose answer failed can be asked again', async () => {
  replies = [NOT_LOADED];
  await ask('How many churned?');
  const [id] = Object.keys(useApp.getState().answers).slice(-1);
  expect(useApp.getState().answers[id]).toMatchObject({ status: 'error', error: PLAIN, retry: true });
  replies = [{ kind: 'sql', title: 'Churned', sql: 'SELECT count(*) AS n FROM data WHERE is_churned', chart: 'number', uses: [], explanation: '', clarify_question: '', options: [] }];
  await askAgain(id);
  expect(chat().map((c) => c.kind)).toEqual(['user', 'answer']);
  expect(useApp.getState().answers[id]).toBeUndefined();
  expect(useApp.getState().answers[chat().at(-1).answerId]).toMatchObject({ status: 'done', question: 'How many churned?' });
});
