// Accounts and share links, on Supabase. It sends a dataset only from
// `createShare`, which only the Share dialog calls: sharing is not a Tool, so no model can do it.
// Who may read and write what is decided by the database's own rules: supabase/migrations.
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { MAX_LINKS, MAX_MB, ShareError, shareLink, toShare } from '../core/share';
import { appUrl, exportData } from '../engine/duckdb';
import { DEMO } from './demo';
import { logStart } from './log';
import { useAccount } from './person';
import { useApp } from './store';

// Both values are public: they say which project to ask, and grant only what its rules allow.
// To use your own project, set them in .env.local. Development uses none unless you do: nobody signs in, and what a
// workspace keeps is in memory (app/workspace.ts). An empty VITE_SUPABASE_URL does the same for a build, and so does the demo.
const PROJECT_URL: string = DEMO ? '' : import.meta.env.VITE_SUPABASE_URL ?? (import.meta.env.DEV ? '' : 'https://aiglcqkmoomyqojplfns.supabase.co');
const PUBLISHABLE_KEY: string = import.meta.env.VITE_SUPABASE_KEY ?? 'sb_publishable_x45HSF1wm-2m_MnGgeUTjA_5GU2nkSj';
export const canShare = !!PROJECT_URL && !!PUBLISHABLE_KEY;

const BUCKET = 'shares';
const ACCOUNT_KEY = 'datapier.account';

export const PROVIDERS = [{ id: 'github', label: 'GitHub' }, { id: 'google', label: 'Google' }] as const;
export type ProviderId = (typeof PROVIDERS)[number]['id'];

export interface SavedShare { id: string; title: string; fileName: string; createdAt: string }

let client: Promise<SupabaseClient> | null = null;
/** Loaded on first use, so the sign-in screen comes up without waiting for it. */
export function cloud(): Promise<SupabaseClient> {
  client ??= import('@supabase/supabase-js').then(({ createClient }) => {
    const c = createClient(PROJECT_URL, PUBLISHABLE_KEY, { auth: { flowType: 'pkce', detectSessionInUrl: false, storageKey: ACCOUNT_KEY } });
    // Also fires when the sign-in window finishes: the library tells the app's other windows.
    c.auth.onAuthStateChange((_event, session) => {
      // An account that couldn't be renewed because nothing answers is still theirs: the library forgets only one that was refused.
      if (session || !localStorage.getItem(ACCOUNT_KEY)) showUser(session?.user);
    });
    return c;
  });
  return client;
}

function showUser(u: Pick<User, 'id' | 'email' | 'user_metadata'> | undefined) {
  // As the database names them (own_name).
  const name = u && (u.user_metadata?.full_name || u.user_metadata?.user_name || u.email || 'your account');
  if (useAccount.getState().user?.id !== u?.id || !u) useAccount.setState({ user: u ? { id: u.id, name: String(name) } : null });
}

// Someone who signed in before is signed in now, without waiting for the library to check. Nobody else causes a request.
if (canShare && typeof localStorage !== 'undefined' && localStorage.getItem(ACCOUNT_KEY)) {
  try { showUser((JSON.parse(localStorage.getItem(ACCOUNT_KEY)!) as { user?: User }).user); } catch { /* The library says who it is. */ }
  void cloud().catch(() => {});
}

/** Log a request, and turn the service's errors into something to act on. */
async function ask<T>(title: string, request: unknown, fn: (c: SupabaseClient) => Promise<{ data: T; error: { message: string } | null }>): Promise<T> {
  const done = logStart({ kind: 'app', source: 'Sharing', title, request });
  try {
    const { data, error } = await fn(await cloud());
    if (error) throw new Error(error.message);
    done({ response: { done: true } });
    return data;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    done({ status: 'error', error: message });
    if (/fetch|network|timed? ?out/i.test(message)) throw new ShareError("The account service can't be reached. Check your connection and try again.");
    throw new ShareError(message);
  }
}

// ---------- Signing in ----------

/** The sign-in buttons that work: the ones switched on in the Supabase project. */
export async function signInOptions(): Promise<ProviderId[]> {
  const res = await fetch(`${PROJECT_URL}/auth/v1/settings`, { headers: { apikey: PUBLISHABLE_KEY } }).catch(() => null);
  if (!res?.ok) throw new ShareError("The account service can't be reached. Check your connection and try again.");
  const { external } = (await res.json()) as { external: Record<string, boolean> };
  return PROVIDERS.map((p) => p.id).filter((id) => external[id]);
}

/** Sign in in a window of its own: leaving this page would lose the loaded data. Call it straight from a click. */
export async function signIn(provider: ProviderId) {
  const win = window.open('', 'datapier-signin', 'width=520,height=720');
  if (!win) throw new ShareError('Your browser blocked the sign-in window. Allow pop-ups for this site and try again.');
  try {
    const { url } = await ask<{ url: string | null }>('Sign in', { provider }, (c) =>
      c.auth.signInWithOAuth({ provider, options: { skipBrowserRedirect: true, redirectTo: appUrl('?signin=return') } }));
    if (!url) throw new ShareError("Sign-in couldn't start. Try again.");
    win.location.href = url;
  } catch (e) {
    win.close();
    throw e;
  }
}

/** Is this page the sign-in window coming back? Supabase drops our own mark when a project allows only the plain address.
 * A code is only any use in the browser that asked for it, so a link with someone else's signs nobody in. */
export const isSignInReturn = () => {
  const q = new URLSearchParams(location.search);
  return q.get('signin') === 'return' || q.has('code') || q.has('error_description');
};

/** Finish signing in, in the sign-in window. */
export async function finishSignIn() {
  const q = new URLSearchParams(location.search);
  const code = q.get('code');
  if (!code) throw new ShareError(q.get('error_description') ?? 'Sign-in was cancelled.');
  await ask<unknown>('Finish signing in', {}, (c) => c.auth.exchangeCodeForSession(code));
}

export async function signOut() {
  // This browser only: other devices stay signed in.
  await ask('Sign out', {}, async (c) => ({ data: null, error: (await c.auth.signOut({ scope: 'local' })).error })).catch(() => {});
  useAccount.setState({ user: null });
}

// ---------- Share links ----------

const pathOf = (owner: string, id: string) => `${owner}/${id}.csv.gz`;

/** Upload a copy of the loaded data and this dashboard. Returns the new link's id. */
export async function createShare(title: string): Promise<string> {
  if (useApp.getState().product) throw new Error("A share link can't be made from a Data Product: anyone with it could read data the workspace keeps. Use Copy link, over the dashboard.");
  const { user } = useAccount.getState();
  if (!user) throw new ShareError('Sign in first.');
  const { history, packId, fileName } = useApp.getState();
  const { data, columns } = await exportData();
  const doc = toShare(packId, history.present, columns);
  if (data.size > MAX_MB * 1024 * 1024) {
    throw new ShareError(`This data is ${Math.ceil(data.size / 1024 / 1024)} MB after compression; a link can hold ${MAX_MB} MB. Nothing was uploaded.`);
  }
  const id = crypto.randomUUID();
  const path = pathOf(user.id, id);
  // Not readable by anyone else until the row below exists.
  await ask('Upload the data', { bytes: data.size }, (c) =>
    c.storage.from(BUCKET).upload(path, new Blob([data], { type: 'application/gzip' }), { cacheControl: '0' })).catch(limitReached);
  try {
    await ask('Create the link', { title, file: fileName }, async (c) => c.from('shares').insert({ id, title, file_name: fileName, doc }));
  } catch (e) {
    await ask('Remove the upload', {}, (c) => c.storage.from(BUCKET).remove([path])).catch(() => {});
    return limitReached(e);
  }
  return id;
}

/** The database refuses with one message for every rule, so work out which limit it was. */
async function limitReached(e: unknown): Promise<never> {
  if (!(e instanceof Error) || !/row-level security/i.test(e.message)) throw e;
  const mine = await listShares().catch(() => []);
  throw new ShareError(mine.length >= MAX_LINKS
    ? `You have ${mine.length} links, the most an account can have. Delete one to make another.`
    : "Sharing is full right now: there's no room for more data. Nothing was shared. Try again later.");
}

export async function listShares(): Promise<SavedShare[]> {
  const rows = await ask('List your links', {}, async (c) => c.from('shares').select('id, title, file_name, created_at').order('created_at', { ascending: false }));
  return (rows ?? []).map((r) => ({ id: r.id, title: r.title, fileName: r.file_name, createdAt: r.created_at }));
}

/** Delete a link and its data. The data goes first: if a step fails the link stays listed, to try again. */
export async function deleteShare(id: string) {
  const { user } = useAccount.getState();
  if (!user) throw new ShareError('Sign in first.');
  await ask('Delete the shared data', { id }, (c) => c.storage.from(BUCKET).remove([pathOf(user.id, id)]));
  await ask('Delete the link', { id }, async (c) => c.from('shares').delete().eq('id', id));
}

export const linkTo = (id: string) => shareLink(appUrl(''), id);

/** What a link opens, for anyone signed in. */
export async function fetchShare(id: string): Promise<{ title: string; fileName: string; doc: unknown; data: Blob }> {
  if (!canShare) throw new ShareError('Sharing is turned off in this copy of DataPier.');
  if (id === 'bad') throw new ShareError('This link is incomplete. Copy all of it and try again.');
  const rows = await ask<{ title: string; file_name: string; doc: unknown; path: string }[] | null>('Open a link', { id }, async (c) => c.rpc('open_share', { share: id }));
  const found = rows?.[0];
  if (!found) throw new ShareError("This link doesn't work any more. The person who shared it may have deleted it.");
  const data = await ask('Download the shared data', {}, async (c) => c.storage.from(BUCKET).download(found.path));
  return { title: found.title, fileName: found.file_name, doc: found.doc, data: data! };
}
