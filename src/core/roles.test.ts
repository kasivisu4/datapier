import { describe, expect, it } from 'vitest';
import { leavesNoOwner, MAY, may, ROLES, type Act, type Role } from './roles';

/** The table in ADR 0004, written out again: what each role adds. */
const ADDS: Record<Role, Act[]> = {
  viewer: ['version.read', 'work.save', 'question.send', 'comment.add'],
  analyst: ['draft.create', 'dataset.register'],
  engineer: ['draft.read', 'draft.save', 'draft.submit', 'flag.raise', 'flag.resolve', 'question.answer', 'review.record', 'connection.list', 'measure.manage', 'dataset.remove', 'contract.set', 'product.expiry', 'version.publish'],
  owner: ['draft.delete', 'version.withdraw', 'version.purge', 'product.public', 'error.override', 'workspace.settings', 'member.manage', 'audit.read', 'workspace.delete'],
};
const acts = Object.keys(MAY) as Act[];

describe('Roles', () => {
  it.each(ROLES)('%s can do what the ones before it can, and what it adds, and no more', (role) => {
    const allowed = ROLES.slice(0, ROLES.indexOf(role) + 1).flatMap((r) => ADDS[r]);
    expect(acts.filter((a) => may(role, a)).sort()).toEqual(allowed.sort());
  });
  it('gives an analyst their own drafts, and nothing more of anyone\'s', () => {
    expect(acts.filter((a) => may('analyst', a, { own: true }) && !may('analyst', a)).sort()).toEqual(['dataset.remove', 'draft.delete', 'draft.read', 'draft.save', 'draft.submit', 'flag.raise']);
    expect(acts.filter((a) => may('viewer', a, { own: true })).sort()).toEqual(['comment.add', 'question.send', 'version.read', 'work.save']);
  });
  it('gives nothing to someone who is not a member', () => {
    for (const role of [null, undefined, 'admin' as never]) expect(acts.filter((a) => may(role, a, { own: true }))).toEqual([]);
  });
  it('never lets an agent promote, publish, share or manage people, even for an owner', () => {
    expect(acts.filter((a) => may('owner', a, { own: true, by: 'agent' })).sort()).toEqual(['audit.read', 'draft.read', 'draft.save', 'flag.raise', 'version.read', 'work.save']);
  });
  it('protects the last owner', () => {
    const one = [{ userId: 'a', role: 'owner' as const }, { userId: 'b', role: 'engineer' as const }];
    expect(leavesNoOwner(one, 'a', null)).toBe(true);
    expect(leavesNoOwner(one, 'a', 'engineer')).toBe(true);
    expect(leavesNoOwner(one, 'a', 'owner')).toBe(false);
    expect(leavesNoOwner(one, 'b', null)).toBe(false);
    expect(leavesNoOwner([...one, { userId: 'c', role: 'owner' }], 'a', null)).toBe(false);
  });
});
