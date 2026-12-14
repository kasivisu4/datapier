import { describe, expect, it } from 'vitest';
import type { DatasetProfile } from '../core/types';
import { semanticTypes } from '../core/semantic';
import { columnsInPrompt, profileText } from './profileText';

const profile: DatasetProfile = {
  table: 'raw', fileName: 'loans.csv', rows: 56371, fingerprint: 'f',
  columns: [
    { name: 'addr_state', type: 'VARCHAR', nullPct: 0, distinct: 20, top: ['CA', 'TX', 'NY', 'FL', 'IL', 'NJ', 'PA', 'OH'].map((value) => ({ value, n: 1 })) },
    { name: 'int_rate', type: 'DOUBLE', nullPct: 0, distinct: 900, min: '5.31', max: '26.06', avg: 13.6413 },
    { name: 'issue_date', type: 'DATE', nullPct: 0, distinct: 900, min: '2023-01-01', max: '2025-07-31' },
    { name: 'loan_status', type: 'VARCHAR', nullPct: 12.4, distinct: 3, top: [{ value: 'Current', n: 9 }, { value: 'Charged Off', n: 2 }, { value: 'Fully Paid', n: 1 }] },
  ],
};
const types = semanticTypes(profile);

describe('The data as the model sees it', () => {
  it('shows values when they may be shared: top values, ranges, missing share', () => {
    const text = profileText('loans', profile, types, { share: true });
    expect(text).toContain('View "loans", from a file with 56,371 rows.');
    expect(text).toContain('addr_state (category · 20 · CA, TX, NY, FL, IL, NJ …)');
    expect(text).toContain('int_rate (number · 900 · 5.31 to 26.06, avg 13.64)');
    expect(text).toContain('issue_date (time · 900 · 2023-01-01 to 2025-07-31)');
    expect(text).toContain('loan_status (category · 3 · Current, Charged Off, Fully Paid · 12% missing)');
  });
  it('shows no values when they may not be shared', () => {
    const text = profileText('loans', profile, types, { share: false });
    expect(text).not.toContain('CA');
    expect(text).not.toContain('26.06');
    expect(text).toContain('12% missing');
  });
  it('shrinks columns outside the focus first when over budget', () => {
    const text = profileText('loans', profile, types, { share: true, focus: new Set(['addr_state']), budget: 40 });
    expect(text).toContain('CA, TX');
    expect(text).toContain('int_rate (number · 900)');
  });
  it('finds columns a prompt names or whose values it mentions', () => {
    expect([...columnsInPrompt('average int rate for charged off loans in CA', profile)].sort()).toEqual(['addr_state', 'int_rate', 'loan_status']);
    expect([...columnsInPrompt('by addr state', profile)]).toEqual(['addr_state']);
  });
});
