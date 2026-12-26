import { describe, expect, it } from 'vitest';
import { auditEvent, AUDIT_ACTIONS, type AuditEvent } from './audit';

const good: AuditEvent = { seq: 1, at: '2026-12-25T10:00:00.000Z', workspaceId: 'w1', requestId: 'r1', actor: { kind: 'person', id: 'u1' }, roleAtTime: 'engineer', action: 'review.record', target: { kind: 'version', id: 'p1', version: 2 }, details: { revision: 3, kind: 'question', item: 'q1', ok: true } };

describe('Audit events', () => {
  it('keep who, their role then, the request, the place in the sequence and the target', () => {
    expect(auditEvent(good)).toEqual(good);
    expect(auditEvent({ ...good, actor: { kind: 'system', id: null }, roleAtTime: null })).toBeTruthy();
  });
  it.each<[string, Partial<AuditEvent>]>([
    ['rows', { details: { ...good.details, rows: ['[1]'] } }],
    ['SQL in place of an ID', { details: { ...good.details, item: 'SELECT 1' } }],
    ['a value from the data in place of an ID', { details: { ...good.details, item: 'Jane Doe' } }],
    ['a word that is not on the list', { details: { ...good.details, kind: 'because I said so' } }],
    ['a detail left out', { details: { revision: 3 } }],
    ['details of another action', { action: 'version.withdraw' }],
    ['a name for the person', { actor: { kind: 'person', id: 'Jane Doe' } }],
    ['nobody', { actor: { kind: 'person', id: null } }],
    ['the system under a person\'s name', { actor: { kind: 'system', id: 'u1' } }],
    ['a hash that is not one', { action: 'draft.create', details: { revision: 1, charts: 1, questions: 0, columns: 2, bytes: 9, snapshots: ['secret'] } }],
    ['a field of its own', { note: 'x' } as never],
  ])('are refused with %s', (_, change) => {
    expect(() => auditEvent({ ...good, ...change })).toThrow(/can't be recorded/);
  });
  it('have no free text for any action', () => {
    for (const action of AUDIT_ACTIONS) expect(() => auditEvent({ ...good, action, details: { note: 'any words' } })).toThrow(/can't be recorded/);
  });
});
