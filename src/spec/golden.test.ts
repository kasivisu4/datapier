// Golden output: the Mosaic specs the dashboard draws for both packs, under the settings people use.
// Recorded once from the drawing code before Chart specs; any change in output must be deliberate.
import { describe, expect, it } from 'vitest';
import { emptyBrief, reduceBrief } from '../core/brief';
import type { DatasetProfile } from '../core/types';
import { lendingPack } from '../domain/lending';
import { genericPack } from '../domain/generic';
import { goldenTiles, type GoldenSetting } from './golden.fixtures';
import { buildSpec, type DrawFacts } from './buildSpec';

const loans: DatasetProfile = {
  table: 'raw', fileName: 'loans.csv', rows: 1000, fingerprint: 'l',
  columns: [
    { name: 'loan_id', type: 'VARCHAR', nullPct: 0, distinct: 1000 },
    { name: 'issue_date', type: 'DATE', nullPct: 0, distinct: 900, min: '2023-01-01', max: '2025-10-12' },
    { name: 'loan_amount', type: 'BIGINT', nullPct: 0, distinct: 800 },
    { name: 'int_rate', type: 'DOUBLE', nullPct: 0, distinct: 300 },
    { name: 'grade', type: 'VARCHAR', nullPct: 0, distinct: 7 },
    { name: 'addr_state', type: 'VARCHAR', nullPct: 0, distinct: 51 },
    { name: 'loan_status', type: 'VARCHAR', nullPct: 0, distinct: 5 },
    { name: 'days_past_due', type: 'BIGINT', nullPct: 0, distinct: 40 },
  ],
};
const models: DatasetProfile = {
  table: 'raw', fileName: 'models.csv', rows: 2700, fingerprint: 'm',
  columns: [
    { name: 'Publication date', type: 'DATE', nullPct: 0, distinct: 2000 },
    { name: 'Citations', type: 'DOUBLE', nullPct: 0, distinct: 900 },
    { name: 'Domain', type: 'VARCHAR', nullPct: 0, distinct: 151 },
  ],
};

const cases: { name: string; pack: typeof lendingPack; profile: DatasetProfile; facts: Record<string, DrawFacts> }[] = [
  { name: 'lending', pack: lendingPack, profile: loans, facts: { lent_by_state: { categories: 51, longestLabel: 2, max: 9e7 }, rate_by_grade: { categories: 7, longestLabel: 1, max: 12 }, int_rate_hist: { max: 30, rows: 1000 } } },
  { name: 'generic', pack: genericPack, profile: models, facts: { by_category: { categories: 151, longestLabel: 37, max: 1226 }, avg_by_category: { categories: 151, longestLabel: 37, max: 12000 }, measure_hist: { max: 180000, rows: 2700 } } },
];

const settings: GoldenSetting[] = ['default', 'top10', 'all', 'log', 'rotate', 'hideLabels', 'full', 'sortValue', 'sortLabel', 'titled', 'hidden'];

describe('golden chart specs', () => {
  for (const c of cases) {
    const brief = reduceBrief(emptyBrief(), { type: 'draft', fields: c.pack.draftFields(c.profile) });
    for (const width of [1000, 600]) {
      for (const setting of settings) {
        it(`${c.name} · ${setting} · ${width}px`, async () => {
          const tiles = goldenTiles(c.pack, brief, setting);
          const out = buildSpec(c.pack, brief, tiles, width, c.facts);
          await expect(JSON.stringify(out, null, 1)).toMatchFileSnapshot(`./__golden__/${c.name}.${setting}.${width}.json`);
        });
      }
    }
  }
});
