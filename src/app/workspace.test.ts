import { afterEach, describe, expect, it, vi } from 'vitest';

/** A page load: every module starts again, and only what the browser keeps is left. */
async function load() {
  vi.resetModules();
  const { startWorkspaces } = await import('./workspace'), { useWorkspace } = await import('./person');
  startWorkspaces();
  await vi.waitFor(() => expect(useWorkspace.getState().status).toBe('ready'));
  await new Promise((r) => setTimeout(r, 20));
  return useWorkspace.getState().current!.id;
}

describe('without a Supabase project', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('a reload is in the same workspace, and never starts another reload', async () => {
    const kept = new Map<string, string>([['datapier.workspace', JSON.stringify({ user: '00000000-0000-4000-8000-000000000001', current: 'old', spaces: [{ id: 'old', name: 'On this computer', role: 'owner' }] })]]);
    const reload = vi.fn();
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) });
    vi.stubGlobal('location', { reload, hash: '', href: 'http://localhost/', origin: 'http://localhost', pathname: '/', search: '' });
    expect(await load()).toBe(await load());
    expect(reload).not.toHaveBeenCalled();
  });
});
