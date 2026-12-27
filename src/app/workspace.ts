// The Workspace someone is in: which one, and their role. What they may do is asked of the database again on every
// action (app/cloudStores.ts). Without a Supabase project, as in development, it is all in memory, for one test account.
import { memoryCloud } from '../core/memoryStores';
import type { Ask, Stores } from '../core/stores';
import { canShare, cloud } from './cloud';
import { cloudStores, Unreachable } from './cloudStores';
import { DEMO } from './demo';
import { logStart } from './log';
import { useAccount, useWorkspace, type Space } from './person';
import { cloudLive, localLive, type Live } from './live';

/** @guide workspace 0 Sign in
 * You sign in with GitHub or Google, in a small window. The first time, you name a **workspace**, which is your team: its people, and later the Data Products they publish. If someone invited you, you join theirs instead.
 *
 * To look around first, [try the demo](start): it needs no account.
 *
 * Your data still stays in your browser. What your account keeps is in [privacy](privacy).
 */

const KEPT = 'datapier.workspace';
interface Kept { user: string; spaces: Space[]; current: string }

/** Nothing outlives the tab here: no account, and no database. */
export const LOCAL = !canShare;
const TEST_ACCOUNT = { userId: '00000000-0000-4000-8000-000000000001', name: 'You', email: 'you@example.com' };
/** The workspace in memory is made anew on each load, always with this id: the browser finds the work saved in it again, and doesn't take it for another workspace. */
const LOCAL_WORKSPACE = '00000000-0000-4000-8000-000000000002';
let first = true;
const local = LOCAL ? memoryCloud({ newId: () => { if (!first) return crypto.randomUUID(); first = false; return LOCAL_WORKSPACE; } }) : null;

const online = cloudStores(cloud, (title) => {
  const done = logStart({ kind: 'app', source: 'Workspace', title });
  return (error) => done(error ? { status: 'error', error } : {});
});
/** What the workspace keeps, as the person signed in may see it. */
export const stores = (): Stores => (local ? local.as(TEST_ACCOUNT) : online);
/** What arrives by itself from the workspace. */
export const live: Live = local ? localLive(local.watch) : cloudLive(cloud);
/** Goes with each action, so that one can be found in the audit log. */
export const asked = (): Ask => ({ requestId: crypto.randomUUID() });

function keptFor(user: string): Kept | null {
  if (local) return null;
  try {
    const k = JSON.parse(localStorage.getItem(KEPT) ?? 'null') as Kept | null;
    return k?.user === user && k.spaces.some((s) => s.id === k.current) ? k : null;
  } catch { return null; }
}
const keep = (user: string, spaces: Space[], current: string) => { if (local) return; try { localStorage.setItem(KEPT, JSON.stringify({ user, spaces, current } satisfies Kept)); } catch { /* Then it is asked for next time. */ } };

/**
 * Finds the workspaces of whoever is signed in. The ones known from last time are used at once, so the app opens without
 * waiting and without a connection. `goTo`: the one to be in.
 */
export async function loadWorkspaces(goTo?: string) {
  const user = useAccount.getState().user?.id;
  if (!user) return useWorkspace.setState({ status: 'out', spaces: [], current: null, invites: [], problem: '' });
  const before = useWorkspace.getState(), kept = keptFor(user);
  if (kept && before.status !== 'ready') useWorkspace.setState({ status: 'ready', spaces: kept.spaces, current: kept.spaces.find((s) => s.id === kept.current)!, problem: '' });
  else if (!kept) useWorkspace.setState({ status: 'checking', problem: '' });
  try {
    const m = stores().metadata, [spaces, invites] = await Promise.all([m.listWorkspaces(), m.myInvites()]);
    if (useAccount.getState().user?.id !== user) return;
    const want = goTo ?? useWorkspace.getState().current?.id ?? kept?.current, current = spaces.find((s) => s.id === want) ?? spaces[0] ?? null;
    if (current) keep(user, spaces, current.id); else if (!local) localStorage.removeItem(KEPT);
    // Another workspace, or none any more: nothing of the one that was open may stay on screen.
    const open = useWorkspace.getState().current;
    if (open && open.id !== current?.id) return location.reload();
    useWorkspace.setState({ status: current ? 'ready' : 'choosing', spaces, invites, current, problem: '' });
  } catch (e) {
    if (useAccount.getState().user?.id !== user) return;
    if (e instanceof Unreachable && useWorkspace.getState().current) return;
    useWorkspace.setState({ status: 'failed', current: null, problem: e instanceof Error ? e.message : String(e) });
  }
}

export async function createWorkspace(name: string) { await loadWorkspaces((await stores().metadata.createWorkspace(asked(), name)).id); }
export async function joinWorkspace(invite: string) { await loadWorkspaces((await stores().metadata.join(asked(), invite)).id); }
export async function leaveWorkspace() {
  const { current } = useWorkspace.getState(), user = useAccount.getState().user;
  if (!current || !user) return;
  await stores().metadata.removeMember(asked(), current.id, user.id);
  await loadWorkspaces();
}

/** For everyone in it. `name`: what the person typed, so that it isn't done by mistake. */
export async function deleteWorkspace(name: string) {
  const { current } = useWorkspace.getState();
  if (!current) return;
  if (name !== current.name) throw new Error("That isn't the workspace's name.");
  await stores().metadata.deleteWorkspace(asked(), current.id);
  // Nor may this browser keep the work that was in it.
  await (await import('./autosave')).clearSaved();
  await loadWorkspaces();
}

/** A role changed or taken away by an Owner is found when the person comes back to the tab. */
const FRESH_MS = 60_000;
let looked = 0;

let started = false;
/** Call once, before the first screen. */
export function startWorkspaces() {
  if (started) return;
  started = true;
  const look = () => { looked = Date.now(); void loadWorkspaces(); };
  useAccount.subscribe((s, was) => { if (s.user?.id !== was.user?.id) look(); });
  if (local) {
    void stores().metadata.createWorkspace(asked(), DEMO ? 'Demo' : 'On this computer').then(() => useAccount.setState({ user: { id: TEST_ACCOUNT.userId, name: TEST_ACCOUNT.name } }));
    return;
  }
  look();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Date.now() - looked > FRESH_MS) look(); });
}
