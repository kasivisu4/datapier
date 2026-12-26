// Leaving the demo asks first, but only someone who would lose something.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OpenProduct } from './store';

vi.hoisted(() => Object.assign(globalThis, { location: new URL('http://localhost/'), document: { addEventListener: () => {} }, localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } }));
const leave = vi.hoisted(() => vi.fn());
vi.mock('./demo', async (real) => ({ ...(await real<object>()), leaveDemo: leave }));
const { askToLeaveDemo, hasDemoWork, useLeavingDemo } = await import('./demoWork');
const { useApp } = await import('./store');
const { useProducts } = await import('./products');

const history = useApp.getState().history, line = { id: 'p', workspaceId: 'w', title: 'loans', public: false, versions: [] };
beforeEach(() => { leave.mockClear(); useLeavingDemo.setState({ asking: false }); useProducts.setState({ lines: [] }); useApp.setState({ history: { ...history, past: [] }, answers: {}, product: null }); });

describe('Signing in from the demo', () => {
  it('goes straight there when nothing was done', () => {
    expect(hasDemoWork()).toBe(false);
    askToLeaveDemo();
    expect(leave).toHaveBeenCalledOnce();
    expect(useLeavingDemo.getState().asking).toBe(false);
  });
  it.each([
    ['a draft or a published version', () => useProducts.setState({ lines: [line] })],
    ['a change to the dashboard', () => useApp.setState({ history: { ...history, past: [history.present] } })],
    ['an answer', () => useApp.setState({ answers: { a: {} } as never })],
    ['an open Data Product', () => useApp.setState({ product: { kind: 'draft' } as OpenProduct })],
  ])('asks first when it would lose %s', (_, work) => {
    work();
    askToLeaveDemo();
    expect(leave).not.toHaveBeenCalled();
    expect(useLeavingDemo.getState().asking).toBe(true);
  });
});
