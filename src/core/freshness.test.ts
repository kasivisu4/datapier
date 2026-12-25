import { describe, expect, it } from 'vitest';
import { dataThrough } from './freshness';
import type { Brief, DatasetProfile } from './types';

const brief = (value: string | null) => ({ order: ['date'], fields: { date: { id: 'date', kind: 'role', value } } }) as unknown as Brief;
const profile = (type: string, max?: string) => ({ columns: [{ name: 'ordered', type, max }] }) as unknown as DatasetProfile;

describe('Data through', () => {
  it('is the last day of the date column in use', () => {
    expect(dataThrough(brief('ordered'), profile('DATE', '2025-10-12'))).toBe('Oct 12, 2025');
    expect(dataThrough(brief('ordered'), profile('TIMESTAMP', '2025-10-12 23:59:59'))).toBe('Oct 12, 2025');
  });
  it('says nothing without one', () => {
    expect(dataThrough(brief(null), profile('DATE', '2025-10-12'))).toBeNull();
    expect(dataThrough(brief('ordered'), profile('BIGINT', '2025'))).toBeNull();
  });
});
