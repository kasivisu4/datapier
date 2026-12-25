import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { fakeStorage } from '../app/fakeRunner';
import type { ShownTakeaway } from '../core/takeaway';

vi.stubGlobal('sessionStorage', fakeStorage());
vi.stubGlobal('location', new URL('http://localhost/'));
vi.mock('../engine/duckdb', async (real) => ({ ...(await real<object>()), isLive: () => false }));
const { ChartTakeaway, DashboardTitle } = await import('./Blocks');
const { ReadingTitle } = await import('./Reading');

const everywhere = (takeaway: ShownTakeaway) => [
  renderToStaticMarkup(<ChartTakeaway tile="a" takeaway={takeaway} room={false} editing={false} onClose={() => {}} />),
  renderToStaticMarkup(<DashboardTitle takeaway={takeaway} writing={null} done={() => {}} />),
  renderToStaticMarkup(<ReadingTitle takeaway={takeaway} />),
];

describe('Takeaways on the dashboard', () => {
  it('never say what rows they were written for', () => {
    for (const t of [{ text: 'Mine' }, { text: 'By AI', suggested: true as const }, { text: 'Counted', suggested: true as const, computed: true as const }]) {
      for (const html of everywhere(t)) { expect(html).toContain(t.text); expect(html).not.toContain('Written for all rows'); }
    }
    for (const file of ['Blocks', 'Dashboard', 'Reading']) expect(readFileSync(new URL(`./${file}.tsx`, import.meta.url), 'utf8')).not.toMatch(/Written for all rows|<Stale/);
  });
  it("carry no mark when they are a person's", () => {
    for (const html of everywhere({ text: 'Mine' })) expect(html).not.toMatch(/Suggested|Accept/);
  });
  it('carry no mark when DataPier worked them out for a chart nobody wrote about', () => {
    for (const html of everywhere({ text: 'Counted', computed: true })) { expect(html).toContain('Counted'); expect(html).not.toMatch(/Suggested|Accept/); }
  });
  it("offer Accept for an AI's words, and not for a line worked out in their place", () => {
    const [chart, title] = everywhere({ text: 'By AI', suggested: true });
    expect(chart).toContain('Accept'); expect(title).toContain('Accept');
    for (const html of everywhere({ text: 'Counted', suggested: true, computed: true })) { expect(html).toContain('Suggested'); expect(html).not.toContain('Accept<'); }
  });
  it('are worked out only after a pause, from the selection without a filter being dragged', () => {
    const hook = readFileSync(new URL('./takeaways.ts', import.meta.url), 'utf8');
    expect(hook).toMatch(/\}, SETTLE\)/);
    expect(hook).not.toMatch(/selectedSql\(true/);
  });
});
