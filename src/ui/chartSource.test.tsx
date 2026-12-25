import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { fakeStorage } from '../app/fakeRunner';
import type { BriefField } from '../core/types';

vi.stubGlobal('sessionStorage', fakeStorage());
vi.stubGlobal('location', new URL('http://localhost/'));
vi.mock('../engine/duckdb', async (real) => ({ ...(await real<object>()), isLive: () => false }));
const { sourceShownFor } = await import('../app/store');
const Blocks = await import('./Blocks');
const { SourceDetails, sourceFacts } = Blocks;

const profile = { rows: 57282, totalRows: undefined as number | undefined, live: false };

describe("Where a chart's numbers come from", () => {
  it('is no longer a line on the cards in Explore', () => {
    expect('SourceLine' in Blocks).toBe(false);
    const dashboard = readFileSync(new URL('./Dashboard.tsx', import.meta.url), 'utf8');
    expect(dashboard).not.toMatch(/SourceLine|<ChartSource\b/);
    expect(dashboard).toMatch(/<ChartSourcePanel\b/);
    expect(readFileSync(new URL('./ChartEditor.tsx', import.meta.url), 'utf8')).toMatch(/<ChartSource tile=\{tile\} fields=\{fields\} \/>/);
  });

  it('says the file, the rows the chart uses, and where they are', () => {
    expect(sourceFacts({ fileName: 'sales.csv', profile, kept: null })).toEqual({ rows: '57,282 rows', where: 'in this browser', details: [] });
    expect(sourceFacts({ fileName: 'sales', profile: { ...profile, live: true }, kept: null }).where).toBe('live');
    expect(sourceFacts({ fileName: 'x', profile: null, kept: null }).rows).toBe('');
  });

  it('says how the rows came about: cut, left out by the definitions, and the chart’s own filter', () => {
    const f = sourceFacts({ fileName: 'sales.csv', profile: { rows: 57282, totalRows: 90000 }, kept: 56371, own: 12000 });
    expect(f.rows).toBe('12,000 rows');
    expect(f.details).toEqual([
      'sales.csv was cut to the first 57,282 of 90,000 rows.',
      'The definitions leave out 911 of its 57,282 rows.',
      "This chart's own filter keeps 12,000 of them.",
    ]);
  });

  it('shows in the pane on the right for a chart selected on purpose, not for a bar clicked to filter', () => {
    const none = { selectedTile: null, selectedPart: null, inspecting: false, focus: false, historyOpen: false };
    expect(sourceShownFor(none)).toBeNull();
    expect(sourceShownFor({ ...none, selectedTile: 't' })).toBe('t');
    expect(sourceShownFor({ ...none, selectedTile: 't', selectedPart: { tile: 't', part: 'title', name: 'Title' } })).toBe('t');
    expect(sourceShownFor({ ...none, selectedTile: 't', selectedPart: { tile: 't', part: 'marks', name: 'C' } })).toBeNull();
    // Its options have it already; Focus and the conversation keep the page as it is.
    expect(sourceShownFor({ ...none, selectedTile: 't', inspecting: true })).toBeNull();
    expect(sourceShownFor({ ...none, selectedTile: 't', focus: true })).toBeNull();
    expect(sourceShownFor({ ...none, selectedTile: 't', historyOpen: true })).toBeNull();
  });

  it('draws the file, its rows, the definitions and the query', () => {
    const field = { id: 'returned', label: 'What counts as returned', status: 'assumed', value: '', options: [] } as unknown as BriefField;
    const html = renderToStaticMarkup(<SourceDetails fileName="sales.csv" facts={sourceFacts({ fileName: 'sales.csv', profile, kept: null })} fields={[field]} sql="SELECT region, count(*) FROM sales GROUP BY ALL" />);
    expect(html).toContain('Where these numbers come from');
    expect(html).toContain('sales.csv');
    expect(html).toContain('57,282 rows');
    expect(html).toContain('in this browser');
    expect(html).toContain('What counts as returned');
    expect(html).toContain('(assumed)');
    expect(html).toMatch(/SELECT/);
  });
});
