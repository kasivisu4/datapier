import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as React from 'react';
import type { Zoomable } from '../core/drill';
import { partEvents } from './parts';
import { partPicked, pickPart, type DrawnChart } from './zoom';

const bar = { min: 105, max: 110 };
vi.mock('./zoom', () => ({ partAt: () => bar, partPicked: vi.fn(() => null), pickPart: vi.fn() }));

describe('a click on a chart drawn along a scale', () => {
  const pick = vi.fn(), plot = { marks: [], element: null } as unknown as DrawnChart;
  const events = (where?: Zoomable) => partEvents(() => ({ plot, hands: { on: null, pick }, where }));
  const at = { clientX: 50, clientY: 50, target: { closest: (s: string) => (s.includes('.interval-x') ? {} : null) } };
  const press = (on: ReturnType<typeof partEvents>) => { on.onPointerDownCapture(at as unknown as React.PointerEvent); on.onPointerUpCapture(at as unknown as React.PointerEvent); };
  const histogram = { at: 'x', unit: null } as Zoomable;
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

  it('selects the bar under it, and lets go of one that was selected', () => {
    const on = events(histogram);
    press(on);
    vi.runAllTimers();
    expect(pickPart).toHaveBeenLastCalledWith(plot, bar);
    vi.mocked(partPicked).mockReturnValueOnce(bar);
    press(on);
    vi.runAllTimers();
    expect(pickPart).toHaveBeenLastCalledWith(plot, null);
  });
  it.each([['slow', true], ['fast', false]])('selects nothing after a %s double-click, which zooms in on the bar instead', (_, settled) => {
    const on = events(histogram);
    press(on);
    // Fast: the first click is still waiting when the second one comes.
    if (settled) vi.runAllTimers();
    vi.mocked(pickPart).mockClear();
    // The other charts haven't answered yet, so the bar isn't listed as selected. The browser sends both of these at once.
    press(on);
    on.onDoubleClickCapture(at as unknown as React.MouseEvent);
    vi.runAllTimers();
    expect(pickPart).not.toHaveBeenCalled();
    expect(pick).toHaveBeenLastCalledWith(null);
  });
});
