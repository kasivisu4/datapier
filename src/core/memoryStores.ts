// Both stores in memory, for tests and for working without a database. Every request looks the person up in the members
// again. An action works on a copy of its workspace, which takes the place of the old one only when its event is written.
import { auditEvent, type AuditAction, type AuditEvent, type AuditTarget } from './audit';
import { isDay } from './expiry';
import { DiscussionError, MAX_COMMENTS, MAX_MENTIONS, MAX_NOTICES, readCard, readComment, type CardContent, type CardState, type Comment, type Notice, type NoticeKind, type Thread } from './discussion';
import { ContractError, readContract, type HeldContract } from './contract';
import { blocks, FlagError, flagKey, MAX_FLAG_TITLE, MAX_FLAGS, MAX_WAITING, readAnswer, readFlag, readFlags, sameFinding, SETTLED_BY_CHECK, waitingQuestions, type Flag, type FoundFlag, type Override } from './flags';
import { MetadataError, readMetadata, readOrigin, type ProductMetadata } from './metadata';
import { MAX_REGISTERED, readGoldFacts, readNewDataset, RegistryError, type Dataset, type SourceFile } from './registry';
import { isRole, leavesNoOwner, may, type Act, type Role } from './roles';
import { MAX_MEASURES, MeasureError, notWarnedOf, readMeasure, sameName, type MeasureSpec, type MeasureUse, type SharedMeasure } from './sharedMeasures';
import { noteOf, readSql, readSubmission, type ReviewArtifact } from './reviewArtifact';
import { checked, emailOf, isReturned, isServerAddress, MAX_CONNECTIONS, reviewItems, reviewsThatHold, sha256, StoreError, uncheckedQuestions, type Ask, type DraftAt, type DraftVersion, type Invite, type ListedConnection, type Member, type MetadataStore, type Person, type ProductContent, type ProductLine, type PublishedVersion, type SavedWork, type SignOff, type SnapshotStore, type Stores, type VersionLine } from './stores';

/** `sql` goes when the version's data does. The hash stays. */
interface HeldReview { artifact: ReviewArtifact; sql: string | null; sqlSha256: string }
interface HeldDraft extends DraftVersion { /** Everyone who changed what it holds. */ editors: string[]; /** Only while it is submitted. */ review: HeldReview | null }
interface HeldVersion extends Omit<PublishedVersion, 'workspaceId'> { state: VersionLine['state']; review: HeldReview; signOff: SignOff }
interface HeldProduct { id: string; public: boolean; versions: HeldVersion[]; draft: HeldDraft | null; flags: Flag[]; contract: HeldContract | null; expiresOn: string | null; /** The newest version each person has seen. */ seen: Record<string, number>; threads: HeldThread[] }
interface HeldComment extends Omit<Comment, 'card'> { card?: { version: number; draft: boolean; content: CardContent | null } }
interface HeldThread { id: string; chart: string | null; version: number; comments: HeldComment[] }
interface HeldNotice { id: string; userId: string; kind: NoticeKind; productId: string; version: number; by: Person; at: string; read: boolean; threadId?: string; commentId?: string }
interface HeldWorkspace { id: string; name: string; deleted: boolean; fourEyes: boolean; members: (Member & { email: string | null })[]; invites: (Invite & { from: string })[]; works: Record<string, SavedWork>; connections: ListedConnection[]; measures: Omit<SharedMeasure, 'usedBy'>[]; datasets: Dataset[]; products: HeldProduct[]; audit: AuditEvent[]; files: Map<string, Uint8Array>; notices: HeldNotice[] }

export interface MemoryCloud {
  /** Told after every change, as Realtime would tell the app. Returns how to stop. */
  watch(changed: () => void): () => void;
  /** The stores as this person sees them. */
  as(person: Person & { /** A confirmed address, which invitations are for. */ email?: string }): Stores;
  /** For tests: changes the bytes of a file behind the store's back. */
  damage(workspaceId: string, sha256: string): void;
}

const missing = (what: string) => new StoreError('missing', `${what} isn't here, or you can't open it.`);
const notAllowed = () => new StoreError('refused', "Your role in this workspace doesn't allow that. Ask an Owner.");
const notADay = () => new StoreError('invalid', "This isn't a day it can expire on.");
const held = (m: ProductMetadata) => ({ charts: m.layout.tiles.filter((t) => t.datasetId !== undefined).length, questions: m.questions.length, columns: m.datasets.reduce((n, d) => n + d.columns.length, 0) });
const counts = ({ metadata: m, snapshots }: ProductContent) => ({
  ...held(m), personal: m.datasets.reduce((n, d) => n + d.columns.filter((c) => c.personal).length, 0), bytes: snapshots.reduce((n, f) => n + f.bytes, 0), snapshots: snapshots.map((f) => f.sha256),
});
const isLive = (v: HeldVersion) => v.state === 'published';
const newest = (p: HeldProduct) => p.versions.findLast(isLive);
const named = (w: HeldWorkspace) => new Set([...w.datasets.flatMap((d) => (d.file ? [d.file.sha256] : [])), ...w.products.flatMap((p) => [...p.versions.filter((v) => v.state !== 'purged'), ...(p.draft ? [p.draft] : [])].flatMap((v) => v.snapshots.map((f) => f.sha256)))]);
/** One Gold for each file a draft or a version has, verified while the version readers have now is made of it. */
function syncGold(w: HeldWorkspace, at: string, newId: () => string) {
  const there = new Set<string>();
  for (const p of w.products) {
    const live = newest(p)?.snapshots[0]?.sha256;
    for (const v of [...(p.draft ? [p.draft] : []), ...p.versions.filter((x) => x.state !== 'purged').reverse()]) {
      const [{ sha256: hash }] = v.snapshots, [{ name, pulled }] = v.metadata.datasets, key = `${p.id} ${hash}`;
      if (there.has(key)) continue;
      there.add(key);
      const held = w.datasets.find((d) => d.snapshot?.productId === p.id && d.snapshot.sha256 === hash);
      if (held) held.verified = hash === live;
      else w.datasets.push({ id: newId(), name: name || 'Data', layer: 'gold', grain: [], readAt: pulled?.at ?? at, updatedAt: at, owner: { userId: v.author.userId, name: v.author.name }, lineage: { sources: [{ name: name || 'Data' }], steps: [] }, verified: hash === live, snapshot: { productId: p.id, sha256: hash } });
    }
  }
  w.datasets = w.datasets.filter((d) => !d.snapshot || there.has(`${d.snapshot.productId} ${d.snapshot.sha256}`));
}
/** The checks ran again on what was submitted: new findings are added, the same ones stay as they were decided, and the others are settled. */
function takeFound(p: HeldProduct, version: number, found: FoundFlag[], at: string, newId: () => string) {
  const left = new Map(found.map((f) => [flagKey(f), f]));
  for (const f of p.flags.filter((x) => x.version === version && x.source === 'check')) {
    const now = left.get(flagKey(f));
    left.delete(flagKey(f));
    if (!now) { if (f.status !== 'resolved') { f.status = 'resolved'; f.resolved = { how: 'gone', by: null, at }; } continue; }
    if (sameFinding(f, now) && f.status !== 'resolved') continue;
    // An override was of what it said then.
    delete f.resolved; delete f.override; delete f.detail;
    Object.assign(f, now, { status: 'open' });
  }
  p.flags.push(...[...left.values()].map((f): Flag => ({ ...f, id: newId(), version, source: 'check', status: 'open', by: null, at })));
}
/** Deletes the files among these that nothing names any more, and says how many. */
function dropUnnamed(w: HeldWorkspace, files: { sha256: string }[]): number {
  const used = named(w);
  return new Set(files.map((f) => f.sha256).filter((h) => !used.has(h) && w.files.delete(h))).size;
}

export function memoryCloud({ now = () => new Date(), newId = () => crypto.randomUUID() as string }: { now?: () => Date; newId?: () => string } = {}): MemoryCloud {
  const workspaces = new Map<string, HeldWorkspace>();
  const watchers = new Set<() => void>();
  const tell = () => queueMicrotask(() => watchers.forEach((w) => w()));

  function as({ userId, name, email }: Person & { email?: string }): Stores {
    const me: Person = { userId, name }, myEmail = email ? emailOf(email) : null;
    const roleIn = (w: HeldWorkspace): Role | null => w.members.find((m) => m.userId === userId)?.role ?? null;
    const own = (d: DraftVersion | null) => d?.author.userId === userId;

    /** A workspace you are in. To anyone else it isn't there. */
    function open(id: string): { w: HeldWorkspace; role: Role } {
      const w = workspaces.get(id), role = w && !w.deleted ? roleIn(w) : null;
      if (!w || !role) throw missing('This workspace');
      return { w, role };
    }
    const find = (productId: string) => {
      for (const w of workspaces.values()) { const p = !w.deleted && w.products.find((x) => x.id === productId); if (p) return { w, p, role: roleIn(w) }; }
      throw missing('This Data Product');
    };
    const inside = (productId: string) => { const { w, p, role } = find(productId); if (!role) throw missing('This Data Product'); return { w, p, role }; };
    const mayOpen = (w: HeldWorkspace, p: HeldProduct, v: HeldVersion) => isLive(v) && (may(roleIn(w), 'version.read') || (p.public && v === newest(p)));

    /** Runs an action on a copy, writes its event, and only then keeps the copy. */
    function act<T>(ask: Ask, from: HeldWorkspace, action: AuditAction, change: (w: HeldWorkspace) => { target: AuditTarget; details: AuditEvent['details']; result: T; /** The role to record, for the one who makes a workspace. */ role?: Role }): T {
      const w: HeldWorkspace = { ...structuredClone({ ...from, files: null }), files: new Map(from.files) };
      const { target, details, result, role = roleIn(from) } = change(w);
      syncGold(w, now().toISOString(), newId);
      let written: AuditEvent;
      try {
        written = auditEvent({ seq: w.audit.length + 1, at: now().toISOString(), workspaceId: w.id, requestId: ask.requestId, actor: { kind: ask.by ?? 'person', id: userId }, roleAtTime: role, action, target, details });
      } catch (e) { throw new StoreError('invalid', (e as Error).message); }
      w.audit.push(written);
      workspaces.set(w.id, w);
      tell();
      return structuredClone(result);
    }
    const allow = (role: Role, what: Act, ask: Ask, isOwn = false) => { if (!may(role, what, { own: isOwn, by: ask.by })) throw notAllowed(); };

    const stored = <T>(read: () => T): T => { try { return read(); } catch (e) { throw e instanceof MetadataError || e instanceof FlagError || e instanceof ContractError || e instanceof MeasureError || e instanceof DiscussionError || e instanceof RegistryError ? new StoreError('invalid', e.message) : e; } };
    function storable(given: ProductMetadata): ProductMetadata {
      return stored(() => readMetadata(structuredClone(given)));
    }
    /** What may be stored, with every dataset's file already saved. */
    function content(w: HeldWorkspace, given: ProductContent): ProductContent {
      const metadata = storable(given.metadata);
      const want = metadata.datasets.map((d) => d.id).sort(), have = given.snapshots.map((f) => f.datasetId).sort();
      if (JSON.stringify(want) !== JSON.stringify(have)) throw new StoreError('invalid', "This can't be stored: each dataset needs one file.");
      const snapshots = given.snapshots.map(({ datasetId, sha256: hash }) => {
        const file = w.files.get(hash);
        if (!file) throw new StoreError('missing', "The data wasn't uploaded, or was cleaned up. Upload it again.");
        // The size is the file's own, whatever was claimed.
        return { datasetId, sha256: hash, bytes: file.length };
      });
      const origin = given.origin && stored(() => readOrigin(structuredClone(given.origin)));
      return { metadata, snapshots, ...(origin ? { origin } : {}) };
    }

    /** A draft you may read, as you last saw it, in a workspace being changed. */
    function draftAt(w: HeldWorkspace, { productId, revision }: DraftAt): { p: HeldProduct; draft: HeldDraft } {
      const p = w.products.find((x) => x.id === productId)!;
      if (p.draft!.revision !== revision) throw new StoreError('conflict', 'Someone changed this draft after you opened it. Open it again to see the change.');
      return { p, draft: p.draft! };
    }
    function onDraft<T>(ask: Ask, at: DraftAt, what: Act, action: AuditAction, change: (w: HeldWorkspace, p: HeldProduct, draft: HeldDraft) => { details: AuditEvent['details']; result: T }): T {
      const { w, p, role } = inside(at.productId);
      if (!p.draft || !may(role, 'draft.read', { own: own(p.draft) })) throw missing('This draft');
      allow(role, what, ask, own(p.draft));
      return act(ask, w, action, (next) => {
        const { p: product, draft } = draftAt(next, at), version = draft.version;
        return { target: { kind: 'version', id: at.productId, version }, ...change(next, product, draft) };
      });
    }
    function onVersion<T>(ask: Ask, productId: string, version: number, what: Act, action: AuditAction, change: (w: HeldWorkspace, v: HeldVersion) => { details: AuditEvent['details']; result: T }): T {
      const { w, p, role } = inside(productId);
      allow(role, what, ask);
      if (!p.versions.some((v) => v.version === version)) throw missing('This version');
      return act(ask, w, action, (next) => ({ target: { kind: 'version', id: productId, version }, ...change(next, next.products.find((x) => x.id === productId)!.versions.find((v) => v.version === version)!) }));
    }
    /** A flag of a product in a workspace you are in, that you may see. */
    function onFlag<T>(ask: Ask, flagId: string, what: Act, action: AuditAction, change: (p: HeldProduct, f: Flag) => { details: AuditEvent['details']; result: T }): T {
      const w = [...workspaces.values()].find((x) => !x.deleted && roleIn(x) && x.products.some((p) => p.flags.some((f) => f.id === flagId)));
      const p = w?.products.find((x) => x.flags.some((f) => f.id === flagId)), f = p?.flags.find((x) => x.id === flagId);
      if (!w || !p || !f || !seesFlag(w, p, f)) throw missing('This flag');
      allow(roleIn(w)!, what, ask);
      if (f.source !== 'reader_question' && p.draft?.version !== f.version) throw new StoreError('conflict', 'A published version never changes, nor do its flags.');
      return act(ask, w, action, (next) => { const q = next.products.find((x) => x.id === p.id)!; return { target: { kind: 'version', id: p.id, version: f.version }, ...change(q, q.flags.find((x) => x.id === flagId)!) }; });
    }
    /** Who may read a draft of its version, and the reader who sent it. */
    const seesFlag = (w: HeldWorkspace, p: HeldProduct, f: Flag) => (f.source === 'reader_question' && f.by?.userId === userId)
      || may(roleIn(w), 'draft.read', { own: [p.draft, ...p.versions].find((v) => v?.version === f.version)?.author.userId === userId });
    function onMember(ask: Ask, workspaceId: string, who: string, action: AuditAction, change: (w: HeldWorkspace, m: Member | undefined) => AuditEvent['details'], leaving = false): void {
      const { w, role } = open(workspaceId);
      if (!leaving) allow(role, 'member.manage', ask);
      else if ((ask.by ?? 'person') !== 'person') throw notAllowed();
      act(ask, w, action, (next) => ({ target: { kind: 'member', id: who }, details: change(next, next.members.find((m) => m.userId === who)), result: undefined }));
    }
    const keepAnOwner = (w: HeldWorkspace, who: string, role: Role | null) => { if (leavesNoOwner(w.members, who, role)) throw new StoreError('refused', 'A workspace always has an Owner. Make someone else an Owner first.'); };
    const knownRole = (role: unknown) => { if (!isRole(role)) throw new StoreError('invalid', "This role isn't one of the four."); };

    const titleOf = ({ metadata: m }: ProductContent) => m.layout.header?.title || m.datasets[0].name;
    /** The Data Products that use a measure: in what readers have, or in a draft this person may read. */
    const usesOf = (w: HeldWorkspace, id: string): MeasureUse[] => w.products.flatMap((p): MeasureUse[] => {
      const has = (v: { version: number; metadata: ProductMetadata } | null | undefined) => { const m = v?.metadata.measures?.find((x) => x.id === id); return v && m ? { version: v.version, revision: m.revision } : null; };
      const v = newest(p), d = p.draft && may(roleIn(w), 'draft.read', { own: own(p.draft) }) ? p.draft : null, published = has(v), draft = has(d);
      return published || draft ? [{ productId: p.id, title: titleOf((v ?? d)!), ...(published ? { published } : {}), ...(draft ? { draft } : {}) }] : [];
    });
    /** A measure to change or remove, once the person was told of every Data Product that uses it. */
    function measureAt(ask: Ask, workspaceId: string, { id, revision }: { id: string; revision: number }, warned: string[]) {
      const { w, role } = open(workspaceId), m = w.measures.find((x) => x.id === id);
      allow(role, 'measure.manage', ask);
      if (!m) throw missing('This measure');
      if (m.revision !== revision) throw new StoreError('conflict', 'Someone changed this measure after you opened it. Look at it again.');
      const uses = usesOf(w, id), left = notWarnedOf(uses, warned);
      if (left.length) throw new StoreError('conflict', `Data Products use this measure: ${left.slice(0, 5).map((u) => `"${u.title}"`).join(', ')}. Look at them first.`);
      return { w, products: uses.length };
    }
    function nameable(w: HeldWorkspace, given: MeasureSpec, id?: string): MeasureSpec {
      const spec = stored(() => readMeasure(structuredClone(given)));
      if (w.measures.some((m) => m.id !== id && sameName(m.name, spec.name))) throw new StoreError('conflict', 'There is a shared measure of this name already.');
      return spec;
    }

    /** Everyone but whoever did it. */
    function notify(w: HeldWorkspace, to: string[], about: Pick<HeldNotice, 'kind' | 'productId' | 'version' | 'threadId' | 'commentId'>) {
      const at = now().toISOString();
      for (const who of new Set(to)) if (who !== userId) w.notices.push({ ...about, id: newId(), userId: who, by: me, at, read: false });
    }
    const versionOf = (p: HeldProduct, n: number): HeldDraft | HeldVersion | undefined => (p.draft?.version === n ? p.draft : p.versions.find((v) => v.version === n));
    /** Whether this member may read what was said on a version: any member, but for a draft. */
    function maySeeThread(w: HeldWorkspace, p: HeldProduct, version: number, who = userId): boolean {
      const role = w.members.find((m) => m.userId === who)?.role;
      if (!role) return false;
      return p.draft?.version !== version || may(role, 'draft.read', { own: p.draft.author.userId === who });
    }
    const stateOf = (p: HeldProduct, n: number): CardState => (p.draft?.version === n ? 'draft' : p.versions.find((v) => v.version === n)?.state ?? 'deleted');
    function cardOf(w: HeldWorkspace, p: HeldProduct, card: NonNullable<HeldComment['card']>): Comment['card'] {
      const state: CardState = card.content ? stateOf(p, card.version) : 'deleted', v = versionOf(p, card.version);
      // With the reader's own access to that version.
      const opens = !!v && ((state === 'published' && mayOpen(w, p, v as HeldVersion)) || may(roleIn(w), 'draft.read', { own: v.author.userId === userId }));
      return { version: card.version, draft: card.draft, state, ...(opens && card.content && state !== 'purged' ? { content: card.content } : {}) };
    }

    const readsDraftsOf = (role: Role | null, d: Dataset) => may(role, 'draft.read', { own: d.owner.userId === userId });
    const metadata: MetadataStore = {
      async listPeople(workspaceId) {
        return open(workspaceId).w.members.map(({ userId, name, role }) => ({ userId, name, role }));
      },
      async listThreads(productId) {
        const { w, p } = inside(productId);
        return structuredClone(p.threads.filter((t) => maySeeThread(w, p, t.version)).map((t): Thread => ({
          id: t.id, productId, chart: t.chart, version: t.version, draft: p.draft?.version === t.version,
          comments: t.comments.map(({ card, ...c }) => ({ ...c, ...(card ? { card: cardOf(w, p, card) } : {}) })),
        })));
      },
      async addComment(ask, productId, at, given) {
        const { w, p, role } = inside(productId), v = versionOf(p, at.version);
        if (!v || !(may(role, 'draft.read', { own: v.author.userId === userId }) || mayOpen(w, p, v as HeldVersion))) throw missing('This version');
        allow(role, 'comment.add', ask);
        const thread = at.thread === undefined ? null : p.threads.find((t) => t.id === at.thread);
        if (at.thread !== undefined && (!thread || !maySeeThread(w, p, thread.version))) throw missing('This thread');
        if (thread && thread.comments.length >= MAX_COMMENTS) throw new StoreError('conflict', `A thread holds up to ${MAX_COMMENTS} comments. Start another one.`);
        if (!thread && at.chart !== undefined && !v.metadata.layout.tiles.some((t) => t.id === at.chart)) throw missing('This chart');
        const text = stored(() => readComment(given.text)), content = given.card === undefined ? null : stored(() => readCard(structuredClone(given.card)));
        const mentions = [...new Set(given.mentions ?? [])];
        if (mentions.length > MAX_MENTIONS) throw new StoreError('invalid', `A comment can mention up to ${MAX_MENTIONS} people.`);
        if (mentions.some((m) => !w.members.some((x) => x.userId === m))) throw new StoreError('invalid', 'Someone mentioned is not in this workspace.');
        const threadId = thread?.id ?? newId(), commentId = newId(), on = thread?.version ?? at.version, chart = thread ? thread.chart : at.chart ?? null;
        return act(ask, w, 'comment.add', (next) => {
          const product = next.products.find((x) => x.id === productId)!;
          let t = product.threads.find((x) => x.id === threadId);
          if (!t) product.threads.push(t = { id: threadId, chart, version: on, comments: [] });
          const who = t.comments.map((c) => c.by.userId);
          t.comments.push({ id: commentId, by: me, at: now().toISOString(), text, mentions, ...(content ? { card: { version: at.version, draft: product.draft?.version === at.version, content } } : {}) });
          // Nobody is told of a thread they can't read.
          const sees = (id: string) => maySeeThread(next, product, on, id), about = { productId, version: on, threadId, commentId };
          const named = mentions.filter(sees);
          notify(next, named, { ...about, kind: 'mention' });
          notify(next, who.filter((id) => sees(id) && !named.includes(id)), { ...about, kind: 'reply' });
          return { target: { kind: 'version', id: productId, version: on }, details: { thread: threadId, comment: commentId, chart: chart !== null, card: !!content, mentions: mentions.length }, result: { threadId, commentId } };
        });
      },
      async listNotices(workspaceId) {
        const { w } = open(workspaceId);
        const items = w.notices.filter((n) => n.userId === userId).flatMap((n): Notice[] => {
          const p = w.products.find((x) => x.id === n.productId), v = p && versionOf(p, n.version);
          // What they may no longer read is not said.
          if (!p || !v || !maySeeThread(w, p, n.version)) return [];
          const t = p.threads.find((x) => x.id === n.threadId), c = t?.comments.find((x) => x.id === n.commentId);
          return [{ id: n.id, kind: n.kind, productId: p.id, productTitle: titleOf(v), version: n.version, draft: p.draft?.version === n.version, by: n.by, at: n.at, read: n.read,
            ...(n.threadId ? { threadId: n.threadId } : {}), ...(t?.chart ? { chart: t.chart } : {}), ...(c ? { text: c.text.slice(0, 200) } : {}) }];
        }).reverse();
        return structuredClone({ unread: items.filter((n) => !n.read).length, items: items.slice(0, MAX_NOTICES) });
      },
      async markRead(workspaceId, ids) {
        const { w } = open(workspaceId);
        let changed = false;
        for (const n of w.notices) if (n.userId === userId && !n.read && (!ids || ids.includes(n.id))) { n.read = true; changed = true; }
        if (changed) tell();
      },

      async createWorkspace(ask, given) {
        const title = given.trim();
        if (!title || title.length > 100) throw new StoreError('invalid', 'Give the workspace a name of up to 100 characters.');
        const w: HeldWorkspace = { id: newId(), name: title, deleted: false, fourEyes: false, members: [], invites: [], works: {}, connections: [], measures: [], datasets: [], products: [], audit: [], files: new Map(), notices: [] };
        if ((ask.by ?? 'person') !== 'person') throw notAllowed();
        return act(ask, w, 'workspace.create', (next) => { next.members.push({ ...me, role: 'owner', email: myEmail }); return { target: { kind: 'workspace', id: w.id }, details: {}, result: { id: w.id }, role: 'owner' }; });
      },
      async listWorkspaces() {
        return [...workspaces.values()].flatMap((w) => { const role = w.deleted ? null : roleIn(w); return role ? [{ id: w.id, name: w.name, role, fourEyes: w.fourEyes }] : []; });
      },
      async setFourEyes(ask, workspaceId, on) {
        const { w, role } = open(workspaceId);
        allow(role, 'workspace.settings', ask);
        if (w.fourEyes === on) throw new StoreError('conflict', 'It is set that way already.');
        act(ask, w, 'workspace.settings', (next) => { next.fourEyes = on; return { target: { kind: 'workspace', id: workspaceId }, details: { fourEyes: on }, result: undefined }; });
      },
      async deleteWorkspace(ask, workspaceId) {
        const { w, role } = open(workspaceId);
        allow(role, 'workspace.delete', ask);
        act(ask, w, 'workspace.delete', (next) => {
          const details = { members: next.members.length, products: next.products.length, files: next.files.size };
          Object.assign(next, { deleted: true, members: [], invites: [], works: {}, connections: [], measures: [], datasets: [], products: [], files: new Map(), notices: [] });
          return { target: { kind: 'workspace', id: workspaceId }, details, result: undefined };
        });
      },

      async listMembers(workspaceId) {
        const { w, role } = open(workspaceId);
        if (!may(role, 'member.manage')) throw notAllowed();
        return w.members.map(({ userId, name, role }) => ({ userId, name, role }));
      },
      async invite(ask, workspaceId, { email, role }) {
        const { w, role: mine } = open(workspaceId);
        allow(mine, 'member.manage', ask);
        knownRole(role);
        const mail = emailOf(email);
        if (!mail) throw new StoreError('invalid', "This isn't an email address.");
        if (w.members.some((m) => m.email === mail)) throw new StoreError('conflict', 'They are in this workspace already. Change their role instead.');
        if (w.invites.some((i) => i.email === mail)) throw new StoreError('conflict', 'They are invited already. Cancel that invitation to change it.');
        const id = newId();
        return act(ask, w, 'member.invite', (next) => { next.invites.push({ id, email: mail, role, from: name }); return { target: { kind: 'invite', id }, details: { role }, result: { id } }; });
      },
      async listInvites(workspaceId) {
        const { w, role } = open(workspaceId);
        if (!may(role, 'member.manage')) throw notAllowed();
        return w.invites.map(({ id, email, role }) => ({ id, email, role }));
      },
      async cancelInvite(ask, workspaceId, inviteId) {
        const { w, role } = open(workspaceId);
        allow(role, 'member.manage', ask);
        if (!w.invites.some((i) => i.id === inviteId)) throw missing('This invitation');
        act(ask, w, 'member.uninvite', (next) => { next.invites = next.invites.filter((i) => i.id !== inviteId); return { target: { kind: 'invite', id: inviteId }, details: {}, result: undefined }; });
      },
      async myInvites() {
        return [...workspaces.values()].flatMap((w) => (w.deleted || roleIn(w) ? [] : w.invites.filter((i) => i.email === myEmail).map((i) => ({ id: i.id, workspace: w.name, role: i.role, from: i.from }))));
      },
      async join(ask, inviteId) {
        if ((ask.by ?? 'person') !== 'person') throw notAllowed();
        const w = [...workspaces.values()].find((x) => !x.deleted && x.invites.some((i) => i.id === inviteId && i.email === myEmail));
        if (!w) throw missing('This invitation');
        if (roleIn(w)) throw new StoreError('conflict', 'You are in this workspace already.');
        const { role } = w.invites.find((i) => i.id === inviteId)!;
        return act(ask, w, 'member.add', (next) => {
          next.invites = next.invites.filter((i) => i.id !== inviteId);
          next.members.push({ ...me, role, email: myEmail });
          return { target: { kind: 'member', id: userId }, details: { role, invite: inviteId }, result: { id: w.id } };
        });
      },
      async setRole(ask, workspaceId, who, role) {
        knownRole(role);
        onMember(ask, workspaceId, who, 'member.role', (w, m) => {
          if (!m) throw missing('This member');
          keepAnOwner(w, who, role);
          const from = m.role;
          m.role = role;
          return { from, to: role };
        });
      },
      async removeMember(ask, workspaceId, who) {
        const left = who === userId;
        onMember(ask, workspaceId, who, 'member.remove', (w, m) => {
          if (!m) throw missing('This member');
          keepAnOwner(w, who, null);
          w.members = w.members.filter((x) => x !== m);
          delete w.works[who];
          for (const p of w.products) delete p.seen[who];
          w.notices = w.notices.filter((n) => n.userId !== who);
          return { role: m.role, left };
        }, left);
      },

      async saveWork(ask, workspaceId, given) {
        const { w, role } = open(workspaceId);
        allow(role, 'work.save', ask);
        const kept = { metadata: storable(given), savedAt: now().toISOString() };
        return act(ask, w, 'work.save', (next) => { next.works[userId] = kept; return { target: { kind: 'member', id: userId }, details: held(kept.metadata), result: { savedAt: kept.savedAt } }; });
      },
      async getWork(workspaceId) { return structuredClone(open(workspaceId).w.works[userId] ?? null); },
      async deleteWork(ask, workspaceId) {
        const { w, role } = open(workspaceId);
        allow(role, 'work.save', ask);
        if (w.works[userId]) act(ask, w, 'work.delete', (next) => { delete next.works[userId]; return { target: { kind: 'member', id: userId }, details: {}, result: undefined }; });
      },

      async listConnections(workspaceId) { return structuredClone(open(workspaceId).w.connections); },
      async addConnection(ask, workspaceId, { name: given, url }) {
        const { w, role } = open(workspaceId);
        allow(role, 'connection.list', ask);
        const title = given.trim();
        if (!title || title.length > 100) throw new StoreError('invalid', 'Give the connection a name of up to 100 characters.');
        if (!isServerAddress(url)) throw new StoreError('invalid', 'Give only the address of the server, such as https://clickhouse.example.com:8443.');
        if (w.connections.some((c) => c.url === url)) throw new StoreError('conflict', 'This server is listed already.');
        if (w.connections.length >= MAX_CONNECTIONS) throw new StoreError('conflict', `A workspace lists up to ${MAX_CONNECTIONS} connections. Remove one first.`);
        const id = newId();
        return act(ask, w, 'connection.add', (next) => { next.connections.push({ id, name: title, url }); return { target: { kind: 'connection', id }, details: {}, result: { id } }; });
      },
      async removeConnection(ask, workspaceId, connectionId) {
        const { w, role } = open(workspaceId);
        allow(role, 'connection.list', ask);
        if (!w.connections.some((c) => c.id === connectionId)) throw missing('This connection');
        act(ask, w, 'connection.remove', (next) => { next.connections = next.connections.filter((c) => c.id !== connectionId); return { target: { kind: 'connection', id: connectionId }, details: {}, result: undefined }; });
      },

      async listMeasures(workspaceId) {
        const { w } = open(workspaceId);
        return structuredClone(w.measures.map((m): SharedMeasure => ({ ...m, usedBy: usesOf(w, m.id) })).sort((a, b) => a.name.localeCompare(b.name)));
      },
      async addMeasure(ask, workspaceId, given) {
        const { w, role } = open(workspaceId);
        allow(role, 'measure.manage', ask);
        const spec = nameable(w, given), id = newId();
        if (w.measures.length >= MAX_MEASURES) throw new StoreError('conflict', `A workspace holds up to ${MAX_MEASURES} shared measures. Remove one first.`);
        return act(ask, w, 'measure.add', (next) => { next.measures.push({ ...spec, id, revision: 1, by: me, at: now().toISOString() }); return { target: { kind: 'measure', id }, details: {}, result: { id } }; });
      },
      async updateMeasure(ask, workspaceId, at, given, warned) {
        const { w, products } = measureAt(ask, workspaceId, at, warned), spec = nameable(w, given, at.id), revision = at.revision + 1;
        return act(ask, w, 'measure.change', (next) => { next.measures = next.measures.map((m) => (m.id === at.id ? { ...spec, id: at.id, revision, by: me, at: now().toISOString() } : m)); return { target: { kind: 'measure', id: at.id }, details: { revision, products }, result: { revision } }; });
      },
      async removeMeasure(ask, workspaceId, at, warned) {
        const { w, products } = measureAt(ask, workspaceId, at, warned);
        act(ask, w, 'measure.remove', (next) => { next.measures = next.measures.filter((m) => m.id !== at.id); return { target: { kind: 'measure', id: at.id }, details: { products }, result: undefined }; });
      },

      async listDatasets(workspaceId) {
        const { w, role } = open(workspaceId);
        return structuredClone(w.datasets.flatMap((d): Dataset[] => {
          if (readsDraftsOf(role, d)) return [d];
          const { pipeline: _, file: __, ...shown } = d;
          return d.layer === 'gold' && d.verified && may(role, 'version.read') ? [shown] : [];
        }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
      },
      async registerDataset(ask, workspaceId, given) {
        const { w, role } = open(workspaceId);
        allow(role, 'dataset.register', ask);
        const { file, ...spec } = stored(() => readNewDataset(structuredClone(given))), bytes = w.files.get(file.sha256)?.length;
        if (bytes === undefined) throw new StoreError('missing', "The data wasn't uploaded, or was cleaned up. Upload it again.");
        const same = w.datasets.find((d) => d.owner.userId === userId && d.layer === spec.layer && d.file?.sha256 === file.sha256);
        if (!same && w.datasets.filter((d) => d.layer !== 'gold').length >= MAX_REGISTERED) throw new StoreError('conflict', `A workspace holds up to ${MAX_REGISTERED} sources. Remove one first.`);
        const held: SourceFile = { ...file, bytes }, id = same?.id ?? newId();
        return act(ask, w, 'dataset.register', (next) => {
          next.datasets = [...next.datasets.filter((d) => d.id !== id), { ...spec, id, readAt: file.pulled.at, updatedAt: now().toISOString(), owner: me, verified: false, file: held }];
          return { target: { kind: 'dataset', id }, details: { layer: spec.layer, sources: spec.lineage.sources.length, columns: file.columns.length, bytes }, result: { id } };
        });
      },
      async describeGold(ask, at, given) {
        return onDraft(ask, at, 'draft.save', 'dataset.register', (w, p, draft) => {
          const [{ columns }] = draft.metadata.datasets, facts = stored(() => readGoldFacts(structuredClone(given), columns)), [{ sha256: hash, bytes }] = draft.snapshots;
          const d = w.datasets.find((x) => x.snapshot?.productId === p.id && x.snapshot.sha256 === hash);
          if (!d) throw missing('This dataset');
          if (d.verified) throw new StoreError('conflict', 'Readers have this data already, so what is said of it stays.');
          delete d.pipeline;
          Object.assign(d, facts, { updatedAt: now().toISOString() });
          return { target: { kind: 'dataset', id: d.id }, details: { layer: 'gold', sources: facts.lineage.sources.length, columns: columns.length, bytes }, result: { id: d.id } };
        });
      },
      async removeDataset(ask, datasetId) {
        const w = [...workspaces.values()].find((x) => !x.deleted && roleIn(x) && x.datasets.some((d) => d.id === datasetId)), d = w?.datasets.find((x) => x.id === datasetId);
        if (!w || !d || !readsDraftsOf(roleIn(w), d)) throw missing('This dataset');
        allow(roleIn(w)!, 'dataset.remove', ask, d.owner.userId === userId);
        if (d.layer === 'gold') throw new StoreError('conflict', 'This is the data of a Data Product, and goes with it.');
        act(ask, w, 'dataset.remove', (next) => {
          next.datasets = next.datasets.filter((x) => x.id !== datasetId);
          return { target: { kind: 'dataset', id: datasetId }, details: { layer: d.layer, files: dropUnnamed(next, [d.file!]) }, result: undefined };
        });
      },

      async listProducts(workspaceId) {
        const { w, role } = open(workspaceId);
        const all = may(role, 'draft.read');
        return structuredClone(w.products.flatMap((p): ProductLine[] => {
          const versions = p.versions.filter((v) => all || isLive(v)).map(({ version, publishedAt, publishedBy, state }) => ({ version, publishedAt, publishedBy, state })).reverse();
          const d = p.draft && may(role, 'draft.read', { own: own(p.draft) }) ? p.draft : null;
          if (!versions.length && !d) return [];
          const shown = newest(p) ?? d ?? p.versions.at(-1)!;
          return [{ id: p.id, title: shown.metadata.layout.header?.title || shown.metadata.datasets[0].name, public: p.public, versions, ...(d ? { draft: { version: d.version, revision: d.revision, submitted: d.submitted, returned: isReturned(d), author: d.author } } : {}), ...(may(role, 'question.answer') && waitingQuestions(p.flags).length ? { questions: waitingQuestions(p.flags).length } : {}), ...(p.expiresOn && newest(p) ? { expiresOn: p.expiresOn } : {}) }];
        }));
      },
      async createDraft(ask, workspaceId, given, productId) {
        const { w, role } = open(workspaceId);
        allow(role, 'draft.create', ask);
        const kept = content(w, given);
        return act(ask, w, 'draft.create', (next) => {
          let p = next.products.find((x) => x.id === productId);
          // A withdrawn version can be followed by a better one. A product that is only someone else's draft isn't yours to see.
          if (productId && (!p || (!p.versions.length && !may(role, 'draft.read', { own: own(p.draft) })))) throw missing('This Data Product');
          if (p?.draft) throw new StoreError('conflict', 'The next version of this Data Product is already a draft. Change that one, or delete it first.');
          if (!p) { p = { id: newId(), public: false, versions: [], draft: null, flags: [], contract: null, expiresOn: null, seen: {}, threads: [] }; next.products.push(p); }
          const version = (p.versions.at(-1)?.version ?? 0) + 1;
          p.draft = { ...kept, productId: p.id, version, revision: 1, submitted: false, author: me, updatedAt: now().toISOString(), reviews: [], editors: [userId], review: null };
          // Who may check any draft is told there is one.
          notify(next, next.members.filter((m) => may(m.role, 'draft.read')).map((m) => m.userId), { kind: 'promoted', productId: p.id, version });
          return { target: { kind: 'version', id: p.id, version }, details: { revision: 1, ...counts(kept) }, result: { productId: p.id, revision: 1, version } };
        });
      },
      async getDraft(productId) {
        const { p, role } = inside(productId);
        if (!p.draft || !may(role, 'draft.read', { own: own(p.draft) })) throw missing('This draft');
        const { editors: _, review: _r, ...draft } = p.draft;
        return structuredClone(draft);
      },
      async saveDraft(ask, at, given) {
        return onDraft(ask, at, 'draft.save', 'draft.save', (w, _p, draft) => {
          const kept = content(w, given), before = { metadata: draft.metadata, snapshots: draft.snapshots }, reviews = reviewsThatHold(draft.reviews, before, kept);
          const checksDropped = draft.reviews.length - reviews.length, revision = draft.revision + 1;
          Object.assign(draft, kept, { revision, submitted: false, review: null, reviews, updatedAt: now().toISOString(), editors: [...new Set([...draft.editors, userId])] });
          dropUnnamed(w, before.snapshots);
          return { details: { revision, ...counts(kept), checksDropped }, result: { productId: at.productId, revision } };
        });
      },
      async submitForReview(ask, at, { artifact, sql, releaseNote, flags }) {
        const sqlSha256 = await sha256(new TextEncoder().encode(sql));
        onDraft(ask, at, 'draft.submit', 'draft.submit', (_w, p, draft) => {
          if (draft.submitted) throw new StoreError('conflict', 'This draft is already waiting for review.');
          const kept = stored(() => readSubmission({ artifact: structuredClone(artifact), sql }, draft.metadata, draft.snapshots[0].sha256)), note = stored(() => noteOf(releaseNote)), found = stored(() => readFlags(structuredClone(flags)));
          takeFound(p, draft.version, found, now().toISOString(), newId);
          Object.assign(draft, { submitted: true, review: { artifact: kept, sql, sqlSha256 }, submission: { by: me, at: now().toISOString(), ...(note ? { releaseNote: note } : {}) } });
          return { details: { revision: at.revision, releaseNote: !!note, errors: found.filter((f) => f.severity === 'error').length, warnings: found.filter((f) => f.severity === 'warning').length }, result: undefined };
        });
      },
      async requestChanges(ask, at, given) {
        onDraft(ask, at, 'review.record', 'draft.return', (_w, _p, draft) => {
          if (!draft.submitted) throw new StoreError('conflict', "This draft isn't waiting for review.");
          const note = stored(() => noteOf(given));
          if (!note) throw new StoreError('invalid', 'Say what to change.');
          Object.assign(draft, { submitted: false, review: null, changes: { by: me, at: now().toISOString(), note } });
          return { details: { revision: at.revision }, result: undefined };
        });
      },
      async getReview(productId, version) {
        const { p, role } = inside(productId), draft = p.draft?.version === version ? p.draft : null, v = draft ?? p.versions.find((x) => x.version === version);
        if (!v || !may(role, 'draft.read', { own: v.author.userId === userId })) throw missing('This version');
        const { review } = v;
        return structuredClone({ artifact: review?.artifact ?? null, sql: review?.sql ? readSql(review.sql) : null, sqlSha256: review?.sqlSha256 ?? null, signOff: 'signOff' in v ? v.signOff : null });
      },
      async recordReview(ask, at, { kind, item }, ok) {
        onDraft(ask, at, 'review.record', 'review.record', (_w, p, draft) => {
          if (!reviewItems(draft).some((r) => r.kind === kind && r.item === item)) throw missing('What you checked');
          draft.reviews = [...draft.reviews.filter((r) => r.kind !== kind || r.item !== item), ...(ok ? [{ kind, item, by: me, at: now().toISOString() }] : [])];
          // Checking a definition settles what was flagged about it, and taking the check back brings that back.
          if (kind === 'definition') for (const f of p.flags.filter((x) => x.version === draft.version && x.item === item && SETTLED_BY_CHECK.includes(x.kind) && (x.source === 'check' || x.source === 'person'))) {
            if (ok && f.status === 'open') { f.status = 'resolved'; f.resolved = { how: 'checked', by: me, at: now().toISOString() }; }
            else if (!ok && f.status === 'resolved' && f.resolved?.how === 'checked') { f.status = 'open'; delete f.resolved; }
          }
          return { details: { revision: at.revision, kind, item, ok }, result: undefined };
        });
      },
      async deleteDraft(ask, at) {
        onDraft(ask, at, 'draft.delete', 'draft.delete', (w, p, draft) => {
          p.draft = null;
          p.flags = p.flags.filter((f) => f.version !== draft.version);
          if (!p.versions.length) w.products = w.products.filter((x) => x !== p);
          // What was said on the draft goes with it.
          p.threads = p.threads.filter((t) => t.version !== draft.version);
          w.notices = w.notices.filter((n) => n.productId !== p.id || n.version !== draft.version);
          for (const c of p.threads.flatMap((t) => t.comments)) if (c.card?.version === draft.version) c.card.content = null;
          return { details: { revision: at.revision, files: dropUnnamed(w, draft.snapshots) }, result: undefined };
        });
      },

      async listFlags(productId) {
        const { w, p } = inside(productId);
        return structuredClone(p.flags.filter((f) => seesFlag(w, p, f)));
      },
      async raiseFlag(ask, at, { source, ...given }) {
        const flag = stored(() => readFlag(structuredClone(given))), by = ask.by ?? 'person';
        if ((source !== 'check' && source !== 'ai' && source !== 'person') || flag.kind === 'question') throw new StoreError('invalid', "This flag can't be stored: its source isn't one of the kinds allowed.");
        return onDraft(ask, at, 'flag.raise', 'flag.raise', (_w, p, draft) => {
          if (by === 'agent' && source !== 'ai') throw notAllowed();
          const mine = p.flags.filter((f) => f.version === draft.version);
          if (mine.length >= MAX_FLAGS) throw new StoreError('conflict', `A version holds up to ${MAX_FLAGS} flags. Resolve some first.`);
          if (mine.some((f) => f.source === source && f.status !== 'resolved' && sameFinding(f, flag))) throw new StoreError('conflict', 'This is flagged already.');
          const id = newId();
          p.flags.push({ ...flag, id, version: draft.version, source, status: 'open', by: source === 'check' ? null : me, at: now().toISOString() });
          return { details: { flag: id, source, kind: flag.kind, severity: flag.severity }, result: { id } };
        });
      },
      async resolveFlag(ask, flagId, given) {
        onFlag(ask, flagId, 'flag.resolve', 'flag.resolve', (_p, f) => {
          if (f.source === 'reader_question') throw new StoreError('invalid', 'Answer this question instead: a reader waits for it.');
          if (f.source === 'check' && f.severity === 'error') throw new StoreError('refused', 'A check found this error. Fix it and submit the draft again, or ask an Owner to override it.');
          if (f.status !== 'open') throw new StoreError('conflict', "This flag isn't open any more.");
          const note = stored(() => noteOf(given));
          f.status = 'resolved'; f.resolved = { how: 'person', by: me, at: now().toISOString(), ...(note ? { note } : {}) };
          return { details: { flag: flagId }, result: undefined };
        });
      },
      async overrideFlag(ask, flagId, given) {
        onFlag(ask, flagId, 'error.override', 'flag.override', (_p, f) => {
          if (!blocks({ ...f, status: 'open' })) throw new StoreError('invalid', "This flag doesn't keep the version from being published.");
          if (f.status !== 'open') throw new StoreError('conflict', "This flag isn't open any more.");
          const note = stored(() => noteOf(given));
          if (!note) throw new StoreError('invalid', 'Say why it can be published with this error. Readers see it.');
          f.status = 'overridden'; f.override = { by: me, at: now().toISOString(), note };
          return { details: { flag: flagId, kind: f.kind }, result: undefined };
        });
      },
      async sendQuestion(ask, productId, version, given) {
        const { w, p, role } = inside(productId), v = p.versions.find((x) => x.version === version);
        if (!v || !mayOpen(w, p, v)) throw missing('This version');
        allow(role, 'question.send', ask);
        const title = given.trim();
        if (!title || title.length > MAX_FLAG_TITLE) throw new StoreError('invalid', `Write a question of up to ${MAX_FLAG_TITLE.toLocaleString('en-US')} characters.`);
        const waiting = waitingQuestions(p.flags).filter((f) => f.by?.userId === userId);
        if (waiting.some((f) => f.title === title)) throw new StoreError('conflict', 'You sent this question already. It waits for an answer.');
        if (waiting.length >= MAX_WAITING) throw new StoreError('conflict', `${MAX_WAITING} of your questions wait for an answer already. Send this one when some are answered.`);
        const id = newId();
        return act(ask, w, 'question.send', (next) => {
          next.products.find((x) => x.id === productId)!.flags.push({ id, version, source: 'reader_question', kind: 'question', severity: 'info', status: 'open', title, by: me, at: now().toISOString() });
          return { target: { kind: 'version', id: productId, version }, details: { flag: id }, result: { id } };
        });
      },
      async answerQuestion(ask, flagId, { text: given, question }) {
        onFlag(ask, flagId, 'question.answer', 'question.answer', (_p, f) => {
          if (f.source !== 'reader_question') throw new StoreError('invalid', "This flag isn't a reader's question.");
          const text = stored(() => noteOf(given)), spec = question && stored(() => readAnswer(structuredClone(question)));
          if (!text) throw new StoreError('invalid', 'Write an answer.');
          f.status = 'resolved'; f.reply = { by: me, at: now().toISOString(), text, ...(spec ? { question: spec } : {}) };
          return { details: { flag: flagId, chart: !!spec }, result: undefined };
        });
      },

      async getContract(productId) {
        const { p, role } = inside(productId);
        if (![p.draft, ...p.versions].some((v) => v && may(role, 'draft.read', { own: v.author.userId === userId }))) throw missing('This contract');
        return structuredClone(p.contract);
      },
      async setContract(ask, productId, given, seen) {
        const { w, p, role } = inside(productId);
        allow(role, 'contract.set', ask);
        if ((p.contract?.revision ?? 0) !== seen) throw new StoreError('conflict', 'Someone changed this contract after you opened it. Look at it again.');
        const target = { kind: 'product' as const, id: productId }, at = (next: HeldWorkspace) => next.products.find((x) => x.id === productId)!;
        if (!given) {
          if (!p.contract) throw missing('This contract');
          return act(ask, w, 'contract.remove', (next) => { at(next).contract = null; return { target, details: {}, result: undefined }; });
        }
        const contract = stored(() => readContract(structuredClone(given))), revision = seen + 1;
        act(ask, w, 'contract.set', (next) => { at(next).contract = { contract, revision, by: me, at: now().toISOString() }; return { target, details: { revision, columns: contract.columns.length }, result: undefined }; });
      },

      async lastSeen(productId) { return inside(productId).p.seen[userId] ?? null; },
      async markSeen(productId, version) {
        const { w, p } = inside(productId), v = p.versions.find((x) => x.version === version);
        if (!v || !mayOpen(w, p, v)) throw missing('This version');
        p.seen[userId] = Math.max(p.seen[userId] ?? 0, version);
      },

      async publish(ask, at, expiresOn) {
        if (expiresOn !== undefined && !isDay(expiresOn)) throw notADay();
        return onDraft(ask, at, 'version.publish', 'version.publish', (w, p, draft) => {
          const { review, submission } = draft;
          if (!draft.submitted || !review || !submission) throw new StoreError('invalid', 'Submit this draft for review before it is published.');
          const left = uncheckedQuestions(draft);
          if (left.length) throw new StoreError('invalid', `Check every question before you publish. Still to check: ${left.slice(0, 5).map((q) => `"${q.title}"`).join(', ')}.`);
          const errors = p.flags.filter((f) => f.version === draft.version && blocks(f));
          if (errors.length) throw new StoreError('invalid', `Fix what blocks this version, or ask an Owner to override it: ${errors.slice(0, 5).map((f) => `"${f.title}"`).join(', ')}.`);
          const { metadata: m, snapshots, origin, version, author, reviews, editors } = draft, ownWork = editors.includes(userId), selfVerified = ownWork || submission.by.userId === userId, publishedAt = now().toISOString();
          if (w.fourEyes && selfVerified) throw new StoreError('refused', 'This workspace requires a different reviewer: someone who neither submitted this draft nor changed it has to approve it.');
          const overrides = p.flags.filter((f) => f.version === version && f.status === 'overridden').length;
          const signOff: SignOff = { maker: submission.by, checker: me, at: publishedAt, selfVerified, ...(submission.releaseNote ? { releaseNote: submission.releaseNote } : {}), snapshotSha256: snapshots[0].sha256, sqlSha256: review.sqlSha256 };
          p.versions.push({ metadata: m, snapshots, ...(origin ? { origin } : {}), productId: p.id, version, author, reviews, publishedBy: me, publishedAt, ownWork, state: 'published', review, signOff });
          p.draft = null;
          p.expiresOn = expiresOn ?? null;
          notify(w, w.members.map((m) => m.userId), { kind: 'published', productId: p.id, version });
          return { details: { revision: at.revision, ...counts(draft), checks: reviews.length, ownWork, selfVerified, overrides, ...(expiresOn ? { expires: expiresOn } : {}) }, result: { version } };
        });
      },
      async getPublished(productId, version) {
        const { w, p } = find(productId);
        const v = version === undefined ? newest(p) : p.versions.find((x) => x.version === version);
        if (!v || !mayOpen(w, p, v)) throw missing(version === undefined ? 'This Data Product' : 'This version');
        const { state: _, review: _r, signOff: _s, origin, ...shown } = v;
        const overrides = p.flags.filter((f) => f.version === v.version && f.status === 'overridden').map((f): Override => ({ title: f.title, ...f.override! }));
        return structuredClone({ ...shown, workspaceId: w.id, ...(overrides.length ? { overrides } : {}), ...(p.expiresOn ? { expiresOn: p.expiresOn } : {}), ...(origin && may(roleIn(w), 'draft.read', { own: v.author.userId === userId }) ? { origin } : {}) });
      },
      async withdraw(ask, productId, version) {
        onVersion(ask, productId, version, 'version.withdraw', 'version.withdraw', (_w, v) => {
          if (!isLive(v)) throw new StoreError('conflict', 'Readers can no longer open this version already.');
          v.state = 'withdrawn';
          return { details: {}, result: undefined };
        });
      },
      async purge(ask, productId, version) {
        return onVersion(ask, productId, version, 'version.purge', 'version.purge', (w, v) => {
          if (v.state === 'purged') throw new StoreError('conflict', "This version's data is gone already.");
          v.state = 'purged';
          v.review.sql = null;
          const files = dropUnnamed(w, v.snapshots), done = { files, filesKept: new Set(v.snapshots.map((f) => f.sha256)).size - files };
          return { details: done, result: done };
        });
      },
      async setExpiry(ask, productId, on) {
        const { w, p, role } = inside(productId);
        allow(role, 'product.expiry', ask);
        if (on !== null && !isDay(on)) throw notADay();
        if (!newest(p)) throw new StoreError('invalid', 'Publish a version first.');
        if (p.expiresOn === on) throw new StoreError('conflict', 'It is set that way already.');
        act(ask, w, 'product.expiry', (next) => { next.products.find((x) => x.id === productId)!.expiresOn = on; return { target: { kind: 'product', id: productId }, details: (on ? { on } : {}) as AuditEvent['details'], result: undefined }; });
      },
      async setPublic(ask, productId, isPublic) {
        const { w, p, role } = inside(productId);
        allow(role, 'product.public', ask);
        if (isPublic && !newest(p)) throw new StoreError('invalid', 'Publish a version first.');
        if (p.public === isPublic) throw new StoreError('conflict', isPublic ? 'It is public already.' : 'It is private already.');
        act(ask, w, 'product.public', (next) => {
          next.products.find((x) => x.id === productId)!.public = isPublic;
          return { target: { kind: 'product', id: productId }, details: { public: isPublic }, result: undefined };
        });
      },

      async auditLog(workspaceId, { after = 0, before, limit = 200 } = {}) {
        const { w, role } = open(workspaceId);
        if (!may(role, 'audit.read')) throw notAllowed();
        const held = w.audit.filter((e) => e.seq > after && (before === undefined || e.seq < before)), most = Math.min(limit, 1000);
        return structuredClone(before === undefined ? held.slice(0, most) : held.slice(Math.max(0, held.length - most)));
      },
    };

    const snapshots: SnapshotStore = {
      async save(workspaceId, bytes) {
        const file = bytes.slice(), hash = await sha256(file);
        // Looked up after the wait: they may have been removed meanwhile.
        const { w, role } = open(workspaceId);
        if (!may(role, 'draft.create')) throw notAllowed();
        if (!w.files.has(hash)) w.files.set(hash, file);
        return { sha256: hash, bytes: file.length };
      },
      async open(workspaceId, hash) {
        const w = workspaces.get(workspaceId), role = w && !w.deleted ? roleIn(w) : null;
        const names = (v: ProductContent) => v.snapshots.some((f) => f.sha256 === hash);
        const allowed = w && !w.deleted && w.products.some((p) => p.versions.some((v) => names(v) && mayOpen(w, p, v)) || (p.draft && names(p.draft) && may(role, 'draft.read', { own: own(p.draft) })))
          || !!w && !w.deleted && w.datasets.some((d) => d.file?.sha256 === hash && readsDraftsOf(role, d));
        const file = allowed ? w.files.get(hash) : undefined;
        if (!file) throw missing('This data');
        return checked(file.slice(), hash);
      },
      async delete(workspaceId, hash) {
        const { w, role } = open(workspaceId);
        if (!may(role, 'draft.create')) throw notAllowed();
        if (named(w).has(hash)) throw new StoreError('conflict', 'A draft or a version uses this data.');
        w.files.delete(hash);
      },
    };
    return { metadata, snapshots };
  }

  return { as, watch(changed) { watchers.add(changed); return () => void watchers.delete(changed); }, damage(workspaceId, hash) { const f = workspaces.get(workspaceId)?.files.get(hash)?.slice(); if (f) { f[0] ^= 1; workspaces.get(workspaceId)!.files.set(hash, f); } } };
}
