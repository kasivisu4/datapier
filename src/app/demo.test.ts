import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const store = (kept: Map<string, string>) => ({ getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
const tab = new Map<string, string>(), browser = new Map<string, string>();
const fetched = vi.fn(() => Promise.reject(new Error('Nothing may be asked.'))), reload = vi.fn(), replaceState = vi.fn();

/** A page load, on a site that has accounts. */
async function load(hash = '') {
  vi.resetModules();
  vi.stubGlobal('location', { reload, hash, href: `http://localhost/${hash}`, origin: 'http://localhost', pathname: '/', search: '' });
  const demo = await import('./demo'), { canShare } = await import('./cloud'), workspace = await import('./workspace'), { useWorkspace, useAccount } = await import('./person');
  return { ...demo, canShare, ...workspace, useWorkspace, useAccount };
}

describe('the demo', () => {
  beforeEach(() => {
    tab.clear(); browser.clear(); vi.clearAllMocks();
    vi.stubEnv('VITE_SUPABASE_URL', 'https://project.example'); vi.stubEnv('VITE_SUPABASE_KEY', 'key');
    vi.stubGlobal('sessionStorage', store(tab)); vi.stubGlobal('localStorage', store(browser)); vi.stubGlobal('fetch', fetched); vi.stubGlobal('history', { replaceState });
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it('is only for the tab that asked for it', async () => {
    const page = await load();
    expect([page.DEMO, page.canShare, page.LOCAL]).toEqual([false, true, false]);
    page.startDemo();
    expect(reload).toHaveBeenCalledOnce();
    expect((await load()).DEMO).toBe(true);
    expect(browser.size).toBe(0);
  });

  it('is an Owner in a workspace in memory, and asks the project nothing', async () => {
    // Someone is signed in on this browser, in another tab.
    browser.set('datapier.account', JSON.stringify({ user: { id: 'someone', email: 'someone@example.com' } }));
    browser.set('datapier.workspace', 'theirs');
    tab.set('datapier.demo', 'on');
    const page = await load();
    expect([page.canShare, page.LOCAL]).toEqual([false, true]);
    page.startWorkspaces();
    await vi.waitFor(() => expect(page.useWorkspace.getState()).toMatchObject({ status: 'ready', current: { name: 'Demo', role: 'owner' } }));
    expect(page.useAccount.getState().user?.name).toBe('You');
    expect(fetched).not.toHaveBeenCalled();
    expect(browser.get('datapier.workspace')).toBe('theirs');
  });

  it('ends for someone who opens a share link, and when they sign in', async () => {
    tab.set('datapier.demo', 'on');
    expect((await load('#share=00000000-0000-4000-8000-000000000001')).DEMO).toBe(false);
    expect((await load()).DEMO).toBe(false);
    tab.set('datapier.demo', 'on');
    (await load()).leaveDemo();
    expect((await load()).DEMO).toBe(false);
  });

  it('forgets the address of what it had published', async () => {
    tab.set('datapier.demo', 'on');
    expect((await load('#product=00000000-0000-4000-8000-000000000001')).DEMO).toBe(true);
    expect(replaceState).toHaveBeenCalledWith(null, '', '/');
  });
});
