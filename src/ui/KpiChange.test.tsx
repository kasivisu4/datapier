import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { KpiChange } from './KpiChange';

describe("A headline number's change", () => {
  it('is green going up, on the arrow and the change only', () => {
    expect(renderToStaticMarkup(<KpiChange change={0.47} amount="0.47 pts" base="5.58%" />))
      .toBe('<span data-change="up" class="text-up">▲ 0.47 pts</span> vs 5.58%');
  });
  it('is red going down, whatever the number means', () => {
    expect(renderToStaticMarkup(<KpiChange change={-12} amount="12" base="56,371" />))
      .toBe('<span data-change="down" class="text-down">▼ 12</span> vs 56,371');
  });
  it('leaves the number, its name and the card uncolored', () => {
    const kpis = readFileSync(new URL('./Kpis.tsx', import.meta.url), 'utf8');
    // The card, from its name down to the line under the number.
    const card = kpis.slice(kpis.indexOf('data-kpi={k.id}'), kpis.indexOf('<Trend points'));
    expect(card).toContain('data-value');
    expect(card).not.toMatch(/text-(up|down|good|bad)\b/);
    // Every comparison goes through the one that colors it.
    expect(kpis).toMatch(/<KpiChange change=\{change\}/);
    expect(kpis).toMatch(/moved\(context\.change/);
  });
});
