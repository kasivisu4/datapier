// Threads on the open Data Product, the notification bell, and who else is viewing. Work of one's own that was never
// promoted has no thread: there is nothing of it outside this browser. The rules are in core/discussion.ts and the stores.
import { create } from 'zustand';
import type { CardContent, CommentAt, NewComment, Notice, Notices, Thread } from '../core/discussion';
import { isBlock } from '../core/layout';
import type { Member } from '../core/stores';
import type { Presence, Viewer } from './live';
import { useAccount, useWorkspace } from './person';
import { chartTitle, hasChanges, openDraft, openPublished, useProducts } from './products';
import { editLayout, selectTile, tiles, tileSpec, useApp, type OpenProduct } from './store';
import { asked, live, stores } from './workspace';

const saidOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The product that is open and has threads here: one of this workspace, and not while it is previewed as a Viewer. */
export function discussed(): OpenProduct | null {
  const { product } = useApp.getState(), { current, asViewer } = useWorkspace.getState();
  if (!product || !current || asViewer) return null;
  return product.kind === 'draft' || product.at.workspaceId === current.id ? product : null;
}

/** A comment that is on screen before it is saved. */
export interface Unsent { key: string; productId: string; at: CommentAt; comment: NewComment; /** Null while it is being sent. */ failed: string | null }

export const useDiscussion = create<{
  open: boolean;
  productId: string | null;
  threads: Thread[];
  people: Member[];
  loaded: boolean;
  problem: string;
  /** The thread a notification or a chart led to. */
  focus: string | null;
  /** The chart a new thread would be on, or null for the Data Product. */
  about: string | null;
  unsent: Unsent[];
}>(() => ({ open: false, productId: null, threads: [], people: [], loaded: false, problem: '', focus: null, about: null, unsent: [] }));

export async function loadThreads() {
  const product = discussed(), workspace = useWorkspace.getState().current?.id;
  if (!product || !workspace) return void useDiscussion.setState({ productId: null, threads: [], people: [], loaded: false, problem: '', focus: null, about: null, open: false });
  const productId = product.at.productId;
  if (useDiscussion.getState().productId !== productId) useDiscussion.setState({ productId, threads: [], loaded: false, problem: '', focus: null, about: null });
  const { metadata } = stores();
  const got = await Promise.all([metadata.listThreads(productId), metadata.listPeople(workspace)]).then(([threads, people]) => ({ threads, people, loaded: true, problem: '' }), (e: unknown) => ({ problem: saidOf(e) }));
  // Another one may be open by now.
  if (useDiscussion.getState().productId === productId) useDiscussion.setState(got);
}

export function showDiscussion(at: { chart?: string | null; thread?: string | null } = {}) {
  if (!discussed()) throw new Error('Open a Data Product first: only they have discussions.');
  useDiscussion.setState({ open: true, about: at.chart ?? null, focus: at.thread ?? null });
  void loadThreads();
}
export const closeDiscussion = () => useDiscussion.setState({ open: false, focus: null, about: null });

/** Why this chart can't have a thread or a card yet, or null. */
export function cannotAttach(tileId: string): string | null {
  const product = discussed(), t = tiles().find((x) => x.id === tileId);
  if (!product || !t || isBlock(t) || (t.source.kind !== 'brief' && t.source.kind !== 'chart')) return 'Only a chart of the Data Product can be attached.';
  if (!product.at.metadata.layout.tiles.some((x) => x.id === tileId)) return 'Save the draft first: this chart is new on it.';
  return null;
}

/** The chart as it is on screen now: its settings and the filters, never its rows. */
export function cardOf(tileId: string): CardContent {
  const why = cannotAttach(tileId);
  if (why) throw new Error(why);
  const t = tiles().find((x) => x.id === tileId)!;
  return JSON.parse(JSON.stringify({ title: chartTitle(t), spec: tileSpec(t), filters: useApp.getState().history.present.layout.filters ?? [] })) as CardContent;
}

async function send(u: Unsent) {
  useDiscussion.setState((s) => ({ unsent: [...s.unsent.filter((x) => x.key !== u.key), { ...u, failed: null }] }));
  try {
    // The same request ID again, so that a comment that was saved after all is found in the log.
    const { threadId } = await stores().metadata.addComment({ ...asked(), requestId: u.key }, u.productId, u.at, u.comment);
    await loadThreads();
    useDiscussion.setState((s) => ({ unsent: s.unsent.filter((x) => x.key !== u.key), ...(u.at.thread ? {} : { focus: threadId }) }));
  } catch (e) {
    useDiscussion.setState((s) => ({ unsent: s.unsent.map((x) => (x.key === u.key ? { ...x, failed: saidOf(e) } : x)) }));
    throw e;
  }
}

/** A new thread, or a reply to `thread`. `attach`: the chart whose card goes with it. */
export async function postComment({ text, thread, chart, attach, mentions }: { text: string; thread?: string; chart?: string; attach?: string; mentions: string[] }) {
  const product = discussed();
  if (!product) throw new Error('Open a Data Product first: only they have discussions.');
  if (!text.trim()) throw new Error('Write a comment first.');
  const card = attach ? cardOf(attach) : undefined;
  await send({ key: crypto.randomUUID(), productId: product.at.productId, at: { version: product.at.version, ...(thread ? { thread } : {}), ...(chart && !thread ? { chart } : {}) }, comment: { text, mentions, ...(card ? { card } : {}) }, failed: null });
}
export const retryComment = (key: string) => { const u = useDiscussion.getState().unsent.find((x) => x.key === key); return u ? send(u).catch(() => {}) : Promise.resolve(); };
export const dropComment = (key: string) => useDiscussion.setState((s) => ({ unsent: s.unsent.filter((x) => x.key !== key) }));

// ---------- The bell ----------

export const useNotices = create<Notices & { problem: string }>(() => ({ unread: 0, items: [], problem: '' }));
export async function loadNotices() {
  const workspace = useWorkspace.getState().current?.id;
  if (!workspace) return void useNotices.setState({ unread: 0, items: [], problem: '' });
  const got = await stores().metadata.listNotices(workspace).then((n) => ({ ...n, problem: '' }), (e: unknown) => ({ problem: saidOf(e) }));
  if (useWorkspace.getState().current?.id === workspace) useNotices.setState(got);
}
export async function markRead(ids?: string[]) {
  const workspace = useWorkspace.getState().current?.id;
  if (!workspace) return;
  await stores().metadata.markRead(workspace, ids);
  await loadNotices();
}

/** Goes to what a notification is about: the version, and its thread and chart. */
export async function openNotice(id: string) {
  const n: Notice | undefined = useNotices.getState().items.find((x) => x.id === id);
  if (!n) throw new Error("This notification isn't there any more.");
  const open = useApp.getState().product, here = open?.at.productId === n.productId;
  // A thread is of its product, so whichever version is open has it. A new draft or version is that one.
  const thread = !!n.threadId;
  if (!here || (!thread && (open.at.version !== n.version || (open.kind === 'draft') !== n.draft))) {
    if (hasChanges()) throw new Error("Save or discard your changes to this draft first: opening another would lose them.");
    if (!useProducts.getState().loaded) await (await import('./products')).loadProducts();
    if (n.draft) await openDraft(n.productId);
    else await openPublished(n.productId, thread ? undefined : n.version);
  }
  await markRead([n.id]);
  if (!thread) return;
  showDiscussion({ thread: n.threadId, chart: n.chart });
  if (n.chart && tiles().some((t) => t.id === n.chart)) selectTile(n.chart);
}

/** Opens a card's own version, with its filters on the dashboard and its chart picked out. */
export async function openCard(threadId: string, commentId: string) {
  const { threads, productId } = useDiscussion.getState(), thread = threads.find((t) => t.id === threadId), card = thread?.comments.find((c) => c.id === commentId)?.card;
  if (!thread || !card?.content || !productId) throw new Error("This chart can't be opened.");
  if (card.state !== 'published' && card.state !== 'draft') throw new Error(`Version ${card.version} can't be opened any more.`);
  const draft = card.state === 'draft', open = useApp.getState().product;
  if (!open || open.at.productId !== productId || open.at.version !== card.version) {
    if (hasChanges()) throw new Error("Save or discard your changes to this draft first: opening another would lose them.");
    if (draft) await openDraft(productId); else await openPublished(productId, card.version);
  }
  // On someone's screen only, like any filter a reader sets.
  await editLayout({ type: 'filters', filters: card.content.filters });
  showDiscussion({ thread: threadId, chart: thread.chart });
  if (thread.chart && tiles().some((t) => t.id === thread.chart)) selectTile(thread.chart);
}

// ---------- Online, and viewing now ----------

/** `viewing`: the published product that is open. `online`: who has the workspace open. Both are only for members. */
export const usePresence = create<{ productId: string | null; viewing: Viewer[]; online: Viewer[] }>(() => ({ productId: null, viewing: [], online: [] }));

/** Joins one topic at a time: another takes its place. */
function place(show: (people: Viewer[]) => void) {
  let joined: Presence | null = null, at = '';
  return {
    go(topic: string) {
      const user = useAccount.getState().user, next = topic && user ? `${user.id} ${topic}` : '';
      if (next === at) return;
      at = next;
      joined?.leave();
      joined = null;
      show([]);
      if (!next) return;
      joined = live.presence(topic, { userId: user!.id, name: user!.name }, (people) => { if (at === next) show(people); });
      joined.away(document.visibilityState !== 'visible');
    },
    away: (away: boolean) => joined?.away(away),
  };
}
const workspaceTopic = place((online) => usePresence.setState({ online }));
const productTopic = place((viewing) => usePresence.setState({ viewing }));
function present() {
  const workspace = useWorkspace.getState().current?.id, product = discussed();
  workspaceTopic.go(workspace ? `online:${workspace}` : '');
  const published = product && (product.kind === 'published' || useProducts.getState().lines.find((l) => l.id === product.at.productId)?.versions.some((v) => v.state === 'published'));
  usePresence.setState({ productId: published ? product.at.productId : null });
  productTopic.go(published ? `presence:${product.at.productId}` : '');
}

let started = false, stopWatching: (() => void) | null = null, soon: ReturnType<typeof setTimeout> | undefined;
/** Call once. */
export function startDiscussion() {
  if (started) return;
  started = true;
  // Several changes come together: they are looked at once.
  const changed = () => { clearTimeout(soon); soon = setTimeout(() => { void loadNotices(); if (discussed()) void loadThreads(); }, 100); };
  const listen = () => {
    stopWatching?.();
    stopWatching = useWorkspace.getState().current && useAccount.getState().user ? live.watch(changed) : null;
    void loadNotices();
  };
  useWorkspace.subscribe((s, was) => {
    if (s.current?.id !== was.current?.id) listen();
    if (s.current?.id !== was.current?.id || s.asViewer !== was.asViewer || s.current?.role !== was.current?.role) { void loadThreads(); present(); }
  });
  useAccount.subscribe((s, was) => { if (s.user?.id !== was.user?.id) { listen(); present(); } });
  useApp.subscribe((s, was) => { if (s.product !== was.product) { void loadThreads(); present(); } });
  useProducts.subscribe(() => present());
  document.addEventListener('visibilitychange', () => { for (const p of [workspaceTopic, productTopic]) p.away(document.visibilityState !== 'visible'); if (document.visibilityState === 'visible') changed(); });
  listen();
  void loadThreads();
  present();
}
