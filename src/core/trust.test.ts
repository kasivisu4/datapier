import { describe, expect, it } from 'vitest';
import type { PublishedVersion } from './stores';
import { answerTrust, dashboardTrust, trustWords } from './trust';

const priya = { userId: 'p', name: 'Priya N.' }, tom = { userId: 't', name: 'Tom' };
const at = { version: 3, publishedBy: priya, publishedAt: '2026-12-20', reviews: [{ kind: 'question', item: 'q1', by: tom, at: '2026-12-19' }, { kind: 'text', item: 'q2', by: tom, at: '2026-12-19' }] } as unknown as PublishedVersion;

describe('how far to trust a number', () => {
  it('names who checked a question, with no model in between', () => {
    expect(trustWords(answerTrust(at, { keptAs: 'q1', spec: true, definitions: true }), 'Dec 20, 2026')).toBe('✓ Verified by Tom · Data through Dec 20, 2026 · v3');
  });
  it('says so when nobody reviewed the answer', () => {
    for (const keptAs of [undefined, 'q2', 'gone']) expect(trustWords(answerTrust(at, { keptAs, spec: true, definitions: true }), 'x')).toBe('Verified data v3 · this answer was not reviewed');
  });
  it('is a draft for everything else', () => {
    const draft = 'Draft — not verified';
    expect(trustWords(answerTrust(null, { keptAs: 'q1', spec: true, definitions: true }), 'x')).toBe(draft);
    expect(trustWords(answerTrust(at, { keptAs: 'q1', spec: true, definitions: false }), 'x')).toBe(draft);
    expect(trustWords(answerTrust(at, { spec: false, definitions: true }), 'x')).toBe(draft);
    expect(trustWords(dashboardTrust(at, false), 'x')).toBe(draft);
    expect(trustWords(dashboardTrust(null, true), 'x')).toBe(draft);
  });
  it('names who published the dashboard', () => {
    expect(trustWords(dashboardTrust(at, true), null)).toBe('✓ Verified by Priya N. · v3');
  });
});
