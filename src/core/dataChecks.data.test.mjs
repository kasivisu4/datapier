// The checks for any table, over files with a few bad rows, in the real DuckDB: what Build's review says, and what a model gets.
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeStorage } from '../app/fakeRunner';

vi.stubGlobal('sessionStorage', fakeStorage());
vi.stubGlobal('localStorage', fakeStorage());
vi.stubGlobal('location', new URL('http://localhost/'));
vi.stubGlobal('document', { addEventListener: () => {} });
const node = vi.hoisted(() => ({}));
vi.mock('../engine/duckdb', async (real) => { Object.assign(node, await (await import('../app/engine.fixture.mjs')).nodeEngine()); return { ...(await real()), ...node.engine }; });
const { useApp, closeData, loadDataset, runChecks } = await import('../app/store');
const { checksOf, normallyPositive } = await import('./dataChecks');
const { genericPack } = await import('../domain/generic');
const { forModel } = await import('../llm/run');
const { ReviewPanel } = await import('../ui/Review');
const { StatePill } = await import('../ui/Shell');

/** 240 invoices, 2 of them refunds, and 4 written twice. */
const INVOICES = (() => {
  const rows = Array.from({ length: 240 }, (_, i) => [`INV-${1000 + i}`, `2025-${String((i % 12) + 1).padStart(2, '0')}-05`, ['Pro', 'Team'][i % 2], i === 17 ? -1748.14 : i === 90 ? -1444.86 : 50 + i, i % 2 ? i : -i].join());
  return ['invoice_id,billed_on,plan,mrr_usd,seats_change', ...rows, ...[3, 40, 77, 200].map((i) => rows[i])].join('\n');
})();
/** 200 tickets, 6 answered before they were opened. */
const TICKETS = ['ticket_id,opened_on,channel,first_response_mins', ...Array.from({ length: 200 }, (_, i) => [`T-${i}`, `2025-03-${String((i % 28) + 1).padStart(2, '0')}`, ['email', 'chat'][i % 2], i < 6 ? -21.9 + i : i].join())].join('\n');

const open = async (text, name) => { await loadDataset(new File([text], name)); expect(useApp.getState().error).toBeNull(); await runChecks(); };
const check = (id) => useApp.getState().checks.find((c) => c.id === id);
/** Rendered on a server, a store shows the state it started with. */
const drawn = (what) => { Object.assign(useApp.getInitialState(), useApp.getState()); return renderToStaticMarkup(createElement(what)).replace(/&quot;/g, '"').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '); };

beforeEach(() => { closeData(); useApp.setState({ llmStatus: 'offline' }); });

describe('A few negative values', () => {
  it('in an amount are worth a look, with the values and whose they are', async () => {
    await open(INVOICES, 'saas_subscriptions.csv');
    expect(check('negative:mrr_usd')).toMatchObject({ status: 'warning', examples: '-1,748.14 (invoice_id INV-1017), -1,444.86 (invoice_id INV-1090)' });
    expect(check('negative:mrr_usd').detail).toContain('2 of 244 values are below zero');
  });
  it('in a duration are too, five of them by value', async () => {
    await open(TICKETS, 'support_tickets.csv');
    expect(check('negative:first_response_mins')).toMatchObject({ status: 'warning', examples: '-21.9 (ticket_id T-0), -20.9 (ticket_id T-1), -19.9 (ticket_id T-2), -18.9 (ticket_id T-3), -17.9 (ticket_id T-4)' });
    const page = drawn(ReviewPanel);
    expect(page).toContain('1 warning');
    expect(page).not.toMatch(/Checks passed|Nothing to look at/);
    expect(page).toContain('For example: -21.9 (ticket_id T-0)');
    expect(drawn(StatePill)).toContain('Draft · 1 warning');
  });
  it('can be opened in SQL, every one', async () => {
    await open(TICKETS, 'support_tickets.csv');
    const { profile, history } = useApp.getState();
    const { rows } = checksOf(genericPack, history.present.brief, profile).find((c) => c.id === 'negative:first_response_mins');
    expect(node.run(rows.sql)).toHaveLength(6);
  });
  it('are nothing in a column that goes both ways, by its name or by its values', async () => {
    await open(INVOICES, 'saas_subscriptions.csv');
    expect(check('negative:seats_change')).toBeUndefined();
    const both = ['label,amount', ...Array.from({ length: 100 }, (_, i) => `r${i},${i - 50}`)].join('\n');
    await open(both, 'transfers.csv');
    expect(check('negative:amount')).toMatchObject({ status: 'passed', detail: '50 of 100 values are below zero, so it seems to go both ways.' });
    expect(check('negative:amount').examples).toBeUndefined();
  });
  it('are passed only when under a tenth of the values that are there', async () => {
    const of = (bad) => ['label,cost', ...Array.from({ length: 200 }, (_, i) => `r${i},${i >= 100 ? '' : i < bad ? -5 - i : i}`)].join('\n');
    await open(of(9), 'a.csv');
    expect(check('negative:cost').status).toBe('warning');
    await open(of(10), 'b.csv');
    expect(check('negative:cost').status).toBe('passed');
  });
  it('are not looked for where none can be', async () => {
    await open('label,price\na,1\nb,2\nc,0', 'prices.csv');
    expect(useApp.getState().checks.filter((c) => c.id.startsWith('negative:'))).toEqual([]);
  });
});

it('tells what is normally positive by its name', () => {
  for (const c of ['mrr_usd', 'Amount', 'unitPrice', 'first_response_mins', 'wait hours', 'load_ms', 'run_secs', 'seats', 'order_count', 'total_revenue', 'duration_min']) expect(normallyPositive(c), c).toBe(true);
  for (const c of ['price_change', 'net_revenue', 'cost_delta', 'temperature', 'min_temp', 'min_value', 'latitude', 'profit', 'balance', 'amount_diff', 'country', 'discount_code', 'comments']) expect(normallyPositive(c), c).toBe(false);
});

describe('Rows written twice', () => {
  it('are named', async () => {
    await open(INVOICES, 'saas_subscriptions.csv');
    const { status, detail, examples } = check('duplicates');
    expect({ status, detail }).toEqual({ status: 'failed', detail: '4 rows are exact copies of another row.' });
    expect(examples).toMatch(/^invoice_id INV-/);
    expect(examples.match(/INV-\d+/g).sort()).toEqual(['INV-1003', 'INV-1040', 'INV-1077', 'INV-1200']);
    expect(drawn(ReviewPanel)).toContain('For example: invoice_id INV-');
  });
  it('are at most five', async () => {
    const rows = Array.from({ length: 9 }, (_, i) => `K${i},${i}`);
    await open(['code,n', ...rows, ...rows].join('\n'), 'twice.csv');
    expect(check('duplicates').examples.match(/K\d/g)).toHaveLength(5);
  });
});

it('gives a model that may not see values the results without them', async () => {
  await open(INVOICES, 'saas_subscriptions.csv');
  const { checks } = useApp.getState();
  expect(forModel('data.runChecks', checks, true, 5000)).toContain('INV-1017');
  const hidden = forModel('data.runChecks', checks, false, 5000);
  expect(hidden).toContain('2 of 244 values are below zero');
  expect(hidden).not.toMatch(/INV-|1,748/);
});
