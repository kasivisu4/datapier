// Signing in from the demo asks first, also when nothing was made in it.
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeStorage } from '../app/fakeRunner';

vi.stubGlobal('sessionStorage', fakeStorage());
vi.stubGlobal('location', new URL('http://localhost/'));
const leave = vi.hoisted(() => vi.fn());
vi.mock('../app/demo', async (real) => ({ ...(await real<object>()), DEMO: true, leaveDemo: leave }));
const { askToLeaveDemo, useLeavingDemo } = await import('../app/leavingDemo');
const { useApp } = await import('../app/store');
const { useProducts } = await import('../app/products');
const { LeaveDemoDialog } = await import('./LeaveDemo');
const { Button } = await import('./primitives');

/** Rendered on a server, a store shows the state it started with. */
const drawn = () => { Object.assign(useLeavingDemo.getInitialState(), useLeavingDemo.getState()); return renderToStaticMarkup(<LeaveDemoDialog />); };
beforeEach(() => { leave.mockClear(); useLeavingDemo.setState({ asking: false }); });

describe('Signing in from the demo', () => {
  it('asks first when nothing was done, and ends nothing by itself', () => {
    expect(useApp.getState().history.past).toHaveLength(0);
    expect(useProducts.getState().lines).toHaveLength(0);
    expect(drawn()).toBe('');
    askToLeaveDemo();
    expect(leave).not.toHaveBeenCalled();
    expect(drawn()).toMatch(/Leave the demo\?.*>Stay<.*>Leave demo</s);
  });
  it('only ends it on Leave demo', () => {
    askToLeaveDemo();
    // What the component draws, called as a function: no browser here to click in.
    let actions: ReactElement<{ children: string; onClick: () => void }>[] = [];
    const Probe = () => { const d = LeaveDemoDialog() as ReactElement<{ actions: ReactElement<{ children: typeof actions }> }>; actions = d.props.actions.props.children; return null; };
    drawn();
    renderToStaticMarkup(<Probe />);
    expect(actions.every((b) => b.type === Button)).toBe(true);
    const press = (words: string) => actions.find((b) => b.props.children === words)!.props.onClick();
    press('Stay');
    expect(leave).not.toHaveBeenCalled();
    expect(useLeavingDemo.getState().asking).toBe(false);
    press('Leave demo');
    expect(leave).toHaveBeenCalledOnce();
  });
});
