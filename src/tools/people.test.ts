// Who may use which Tool, and that a Viewer never gets into Build. The database checks each action again.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAccount, useWorkspace } from '../app/person';
import { startWorkspaces, stores } from '../app/workspace';
import { useApp } from '../app/store';
import type { Role } from '../core/roles';
import { runById, TOOLS, toolsFor } from './index';

// The page the app would be on.
vi.hoisted(() => Object.assign(globalThis, { location: new URL('http://localhost/'), document: { addEventListener: () => {} }, localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } }));

const as = (role: Role) => useWorkspace.setState((s) => ({ current: { ...s.current!, role } }));

beforeEach(async () => {
  startWorkspaces();
  await expect.poll(() => useWorkspace.getState().status).toBe('ready');
  as('owner');
  useApp.setState({ workspace: 'explore' });
});

describe('Workspaces without a Supabase project', () => {
  it('signs a test account into a workspace of its own', () => {
    expect(useAccount.getState().user?.name).toBe('You');
    expect(useWorkspace.getState()).toMatchObject({ status: 'ready', current: { name: 'On this computer', role: 'owner' } });
  });
});

describe('Tools for people', () => {
  const people = Object.values(TOOLS).filter((t) => t.group === 'people');

  it('are never offered to a model or an agent', () => {
    expect(people.length).toBeGreaterThan(5);
    expect(toolsFor('model').filter((t) => t.group === 'people')).toEqual([]);
  });
  it('are refused to a model that names one anyway', async () => {
    expect(await runById('people.invite', { email: 'vera@example.com', role: 'owner' }, 'model')).toMatchObject({ ok: false });
    expect(await stores().metadata.listInvites(useWorkspace.getState().current!.id)).toEqual([]);
  });
  it.each(['viewer', 'analyst', 'engineer'] as const)('that manage people are refused to someone who is %s', async (role) => {
    as(role);
    for (const [id, args] of [['people.invite', { email: 'vera@example.com', role: 'viewer' }], ['people.setRole', { person: 'x', role: 'owner' }], ['people.remove', { person: 'x' }], ['people.cancelInvite', { invite: 'x' }]] as const) {
      expect(await runById(id, args, 'user'), id).toMatchObject({ ok: false, refused: true });
    }
  });
  it('invite, and take it back', async () => {
    const id = useWorkspace.getState().current!.id;
    expect(await runById('people.invite', { email: 'vera@example.com', role: 'viewer' }, 'user')).toMatchObject({ ok: true });
    const [invite] = await stores().metadata.listInvites(id);
    expect(invite).toMatchObject({ email: 'vera@example.com', role: 'viewer' });
    expect(await runById('people.cancelInvite', { invite: invite.id }, 'user')).toMatchObject({ ok: true });
    expect(await stores().metadata.listInvites(id)).toEqual([]);
  });
  it('never leave a workspace without an Owner', async () => {
    const me = useAccount.getState().user!.id;
    expect(await runById('people.setRole', { person: me, role: 'viewer' }, 'user')).toMatchObject({ ok: false });
    expect(await runById('people.leave', {}, 'user')).toMatchObject({ ok: false });
    expect(useWorkspace.getState().status).toBe('ready');
  });
});

describe('Build', () => {
  it.each(['user', 'model'] as const)('is closed to a Viewer, asked by a %s', async (by) => {
    as('viewer');
    expect(await runById('layout.openWorkspace', { workspace: 'build' }, by)).toMatchObject({ ok: false });
    expect(await runById('layout.openPanel', { panel: 'sql' }, by)).toMatchObject({ ok: false });
    expect(useApp.getState().workspace).toBe('explore');
  });
  it('is open from Analyst up', async () => {
    for (const role of ['analyst', 'engineer', 'owner'] as const) {
      as(role);
      useApp.setState({ workspace: 'explore' });
      expect(await runById('layout.openWorkspace', { workspace: 'build' }, 'user')).toMatchObject({ ok: true });
      expect(useApp.getState().workspace).toBe('build');
    }
  });
});
