import { describe, expect, it } from 'vitest';
import { daysAfter, isDay, isExpired, today } from './expiry';

describe('an expiry date', () => {
  it('holds through its day, and is past from the next one on', () => {
    expect(isExpired('2027-01-31', '2027-01-31')).toBe(false);
    expect(isExpired('2027-01-31', '2027-02-01')).toBe(true);
    expect(isExpired(undefined, '2027-02-01')).toBe(false);
    expect(today(new Date(2027, 0, 5, 23, 59))).toBe('2027-01-05');
  });
  it('is a real day', () => {
    expect(['2027-01-31', '2028-02-29'].every(isDay)).toBe(true);
    expect([null, '', '2027-02-29', '2027-13-01', '31/01/2027', '1999-12-31', '2027-01-31T00:00:00Z'].some(isDay)).toBe(false);
    expect(daysAfter('2026-12-27T10:00:00.000Z', 7)).toBe('2027-01-03');
  });
});
