import { describe, expect, it, vi } from 'vitest';
import { fakeStorage } from '../app/fakeRunner';
import { closeIfGone, fullFrame, fullInset, takesEscape, useFullView } from './fullView';

vi.stubGlobal('sessionStorage', fakeStorage());
vi.stubGlobal('location', new URL('http://localhost/'));
vi.mock('../engine/duckdb', async (real) => ({ ...(await real<object>()), isLive: () => false }));
const { useApp } = await import('../app/store');

// A stand-in for document/card: answers querySelector from a set of selectors that "match".
const finds = (...hits: string[]) => ({ querySelector: (sel: string) => (hits.includes(sel) ? ({} as Element) : null) });
const target = (inside: boolean) => ({ closest: () => (inside ? ({} as Element) : null) }) as unknown as EventTarget;
const esc = (over: Partial<{ key: string; defaultPrevented: boolean; target: EventTarget | null }> = {}) => ({
  key: 'Escape', defaultPrevented: false, target: target(false), ...over,
});
const OTHER_DIALOG = 'dialog[open], [role="dialog"]:not([data-full])';
const OPEN_MENU = '[aria-expanded="true"]';

describe('per-chart full screen', () => {
  it('opens on Expand and closes on Exit', () => {
    useFullView.getState().close();
    useFullView.getState().open('t1');
    expect(useFullView.getState().tile).toBe('t1');
    useFullView.getState().close();
    expect(useFullView.getState().tile).toBeNull();
  });

  it('lets go of a chart hidden while it filled the window, so it comes back in its place', () => {
    useFullView.getState().open('t1');
    closeIfGone(['t1', 't2'], false);
    expect(useFullView.getState().tile).toBe('t1');
    closeIfGone(['t2'], false);
    closeIfGone(['t1', 't2'], false);
    expect(useFullView.getState().tile).toBeNull();
  });

  it('leaves the layout and its undo history alone', () => {
    const before = useApp.getState().history;
    useFullView.getState().open('t1');
    expect(useApp.getState().history).toBe(before);
    useFullView.getState().close();
    expect(useApp.getState().history).toBe(before);
  });

  it('takes Esc while open, and only Esc', () => {
    const card = finds() as unknown as Element;
    expect(takesEscape(esc(), true, card, finds())).toBe(true);
    expect(takesEscape(esc({ key: 'Enter' }), true, card, finds())).toBe(false);
    expect(takesEscape(esc(), false, card, finds())).toBe(false);
    expect(takesEscape(esc({ defaultPrevented: true }), true, card, finds())).toBe(false);
  });

  it('lets a dialog, an open menu or a text box have Esc first', () => {
    const card = finds() as unknown as Element;
    expect(takesEscape(esc(), true, card, finds(OTHER_DIALOG))).toBe(false);
    expect(takesEscape(esc(), true, finds(OPEN_MENU) as unknown as Element, finds())).toBe(false);
    expect(takesEscape(esc({ target: target(true) }), true, card, finds())).toBe(false);
  });

  it('draws the chart at the size of the window, never smaller than it was', () => {
    const frame = { height: 240, marginTop: 20, marginBottom: 30 } as never;
    const big = fullFrame({ width: 1280, height: 900 }, 100, frame, fullInset(1280));
    expect(big.width).toBe(1280 - 48 - 34);
    expect(big.frame.height).toBe(900 - 48 - 100 - 56);
    expect(big.frame).toMatchObject({ marginTop: 20, marginBottom: 30 });
    const tiny = fullFrame({ width: 200, height: 300 }, 100, frame, fullInset(200));
    expect(tiny.width).toBe(160);
    expect(tiny.frame.height).toBe(240);
    expect(fullInset(420)).toBe(8);
  });
});
