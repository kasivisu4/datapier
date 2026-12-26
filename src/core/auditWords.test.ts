import { describe, expect, it } from 'vitest';
import { AUDIT_ACTIONS, type AuditEvent } from './audit';
import { eventWords } from './auditWords';

const names = { people: { p1: 'Priya', p2: 'Tom' }, products: { d1: 'Loan book' } };
const event = (over: Partial<AuditEvent>): AuditEvent => ({ seq: 1, at: '2026-12-25T10:00:00Z', workspaceId: 'w', requestId: 'r', actor: { kind: 'person', id: 'p1' }, roleAtTime: 'owner', action: 'workspace.create', target: { kind: 'workspace', id: 'w' }, details: {}, ...over });

describe('an audit event in words', () => {
  it('says who did what to which version', () => {
    expect(eventWords(event({ action: 'version.publish', target: { kind: 'version', id: 'd1', version: 2 }, details: { charts: 4, questions: 1, columns: 9, personal: 0, ownWork: true } }), names))
      .toEqual({ what: 'Priya published version 2 of Loan book', more: '4 charts, 1 question, 9 columns. They also wrote part of it' });
    expect(eventWords(event({ action: 'member.role', target: { kind: 'member', id: 'p2' }, details: { from: 'viewer', to: 'engineer' } }), names).what).toBe('Priya made Tom Engineer, from Viewer');
    expect(eventWords(event({ action: 'work.save', actor: { kind: 'agent', id: 'gone' }, details: { charts: 1, questions: 0, columns: 2 } }), names).what).toBe('Someone who has left, through an AI agent, saved their own work');
  });
  it('says that a draft was submitted or sent back, never what the note says', () => {
    const target = { kind: 'version' as const, id: 'd1', version: 2 };
    expect(eventWords(event({ action: 'draft.submit', target, details: { revision: 1, releaseNote: true } }), names)).toEqual({ what: 'Priya submitted the draft of version 2 of Loan book for review', more: 'With a release note' });
    expect(eventWords(event({ action: 'draft.return', target, details: { revision: 1 } }), names).what).toBe('Priya asked for changes to the draft of version 2 of Loan book');
  });
  it('has words for every action, and leaves no gap', () => {
    for (const action of AUDIT_ACTIONS) expect(eventWords(event({ action, target: { kind: 'version', id: 'x', version: 1 } }), names).what, action).not.toMatch(/\[object|^\s|\s{2}/);
  });
});
