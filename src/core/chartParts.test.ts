import { describe, expect, it } from 'vitest';
import { EDITOR_TABS } from './chartEdit';
import { CHART_PARTS, partOfGroup, partWords } from './chartParts';

describe('Parts of a chart', () => {
  it('knows each group Plot draws, and leaves the grid and the tooltip alone', () => {
    expect(['x-axis tick', 'x-axis tick label', 'x-axis label'].map((l) => partOfGroup(l))).toEqual(['x', 'x', 'x']);
    expect(partOfGroup('y-axis label')).toBe('y');
    expect(['bar', 'rect', 'dot', 'line', 'area', 'interval-x'].map((l) => partOfGroup(l))).toEqual(Array(6).fill('marks'));
    expect(partOfGroup('rule')).toBe('line');
    expect(['y-grid', 'tip', 'something new'].map((l) => partOfGroup(l))).toEqual([null, null, null]);
  });
  it('tells the average line’s label from a note', () => {
    expect(partOfGroup('text', '┄ Average 5.58%')).toBe('line');
    expect(partOfGroup('text', 'New branch opened')).toBe('note');
  });
  it('leads every part to a tab that exists', () => {
    const tabs = EDITOR_TABS.map((t) => t.id as string);
    for (const p of CHART_PARTS) expect(tabs).toContain(p.tab);
  });
  it('names the mark itself when it has a name', () => {
    expect(partWords({ part: 'marks', name: 'Jun 2024' })).toBe('Jun 2024');
    expect(partWords({ part: 'y' })).toBe('Y axis');
  });
});
