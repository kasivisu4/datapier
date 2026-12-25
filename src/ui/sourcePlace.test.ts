import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { sourcePlace } from './sourcePlace';

const view = { width: 1280, height: 900 };
describe("Where a selected chart's source floats", () => {
  it('takes no room from the page, so no chart moves', () => {
    const editor = readFileSync(new URL('./ChartEditor.tsx', import.meta.url), 'utf8');
    expect(editor.slice(editor.indexOf('data-source-for'), editor.indexOf('data-source-for') + 60)).toContain('className="fixed ');
  });
  it('is at the top for a chart it does not reach, or that is out of sight', () => {
    expect(sourcePlace({ top: 316, bottom: 740, right: 856 }, view)).toEqual({ top: 52, maxHeight: 480 });
    expect(sourcePlace({ top: -500, bottom: 40, right: 1256 }, view)).toEqual({ top: 52, maxHeight: 480 });
    expect(sourcePlace(null, view)).toEqual({ top: 52, maxHeight: 480 });
  });
  it('ends above, or starts below, a chart it would cover', () => {
    const above = sourcePlace({ top: 316, bottom: 740, right: 1256 }, view);
    expect(above.top + above.maxHeight).toBeLessThan(316);
    const below = sourcePlace({ top: 60, bottom: 484, right: 1256 }, view);
    expect(below.top).toBeGreaterThan(484);
    expect(below.top + below.maxHeight).toBeLessThanOrEqual(900 - 96);
  });
  it('still shows when there is no room clear of the chart', () => {
    expect(sourcePlace({ top: 60, bottom: 890, right: 1256 }, view)).toEqual({ top: 52, maxHeight: 480 });
  });
});
