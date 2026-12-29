// What a Workspace keeps, behind two interfaces: `MetadataStore` for specs, people and the record of who did what, and
// `SnapshotStore` for the data itself. They are written as actions. Each fully succeeds, with its Audit event, or changes
// nothing. Neither takes who is acting: a store is made for the person signed in (ADR 0004).
// `stores.contract.ts` has the tests every version of them must pass. Pure: no DOM, no I/O.
import type { AuditEvent, REVIEW_KINDS } from './audit';
import type { Contract, HeldContract } from './contract';
import type { CommentAt, NewComment, Notices, Thread } from './discussion';
import type { Flag, FoundFlag, Override } from './flags';
import type { Origin, ProductMetadata } from './metadata';
import type { ReviewArtifact, SqlEvidence, Submission } from './reviewArtifact';
import type { QuestionSpec } from './questionSpec';
import type { Dataset, GoldFacts, NewDataset } from './registry';
import type { ActorKind, Role } from './roles';
import type { MeasureSpec, SharedMeasure } from './sharedMeasures';

/**
 * Why an action was refused. `missing`: it isn't there, or isn't yours to see, and which of the two is not said.
 * `refused`: your role doesn't allow it. `conflict`: someone changed it first. `invalid`: it can't be stored.
 * `damaged`: a file isn't the one that was saved.
 */
export type StoreProblem = 'missing' | 'refused' | 'conflict' | 'invalid' | 'damaged';
export class StoreError extends Error {
  constructor(readonly problem: StoreProblem, message: string) { super(message); }
}

/** Goes with every action. `by`: a person unless said otherwise; it is what the app reports, not proof. */
export interface Ask { requestId: string; by?: Exclude<ActorKind, 'system'> }

export interface Person { userId: string; name: string }
export interface Member extends Person { role: Role }
/** Someone asked to join, as an Owner sees it. */
export interface Invite { id: string; email: string; role: Role }
/** The same, as the person asked sees it: the workspace's name, and who asked. */
export interface MyInvite { id: string; workspace: string; role: Role; from: string }

/** The file of one dataset. */
export interface SnapshotRef { datasetId: string; sha256: string; bytes: number }

export type ReviewKind = (typeof REVIEW_KINDS)[number];
/** What a check is of: a definition or a question by its ID, or words by the ID of their Tile. `header` is the dashboard's own takeaway. */
export interface ReviewItem { kind: ReviewKind; item: string }
export interface Review extends ReviewItem { by: Person; at: string }

/** What someone is working on in Explore, without its data. Only they see it. */
export interface SavedWork { metadata: ProductMetadata; savedAt: string }

export interface ProductContent {
  metadata: ProductMetadata;
  snapshots: SnapshotRef[];
  /** Given back only to those who may read drafts. Left out when a draft is saved, it stays as it was. */
  origin?: Origin;
}

/** A server an engineer lists for everyone in the workspace: its address, never how to sign in to it. */
export interface ListedConnection { id: string; name: string; url: string }

/** Which draft, and how it was when you last saw it. */
export interface DraftAt { productId: string; revision: number }

/** Who did something, and when. */
export interface Signed { by: Person; at: string }

/** The record of one publication. It never changes, and stays when the version's data is deleted. */
export interface SignOff {
  /** Who submitted it. */
  maker: Person;
  /** Who approved and published it. */
  checker: Person;
  at: string;
  /** The checker had also submitted it, or written some of it. */
  selfVerified: boolean;
  releaseNote?: string;
  snapshotSha256: string;
  /** Of the text of all its compiled SQL. */
  sqlSha256: string;
}

/** What was put before the checker, for who may read drafts. A version published before there were any has none. */
export interface VersionReview {
  artifact: ReviewArtifact | null;
  /** Evidence, which nothing runs. Null once the version's data was deleted. */
  sql: SqlEvidence[] | null;
  sqlSha256: string | null;
  /** Null for a draft. */
  signOff: SignOff | null;
}

export interface DraftVersion extends ProductContent {
  productId: string;
  /** The number it gets when it is published. */
  version: number;
  /** Goes up with every change to what it holds. */
  revision: number;
  /** Waiting for a checker, with a Review Artifact. Saving a change takes it back: what is published is what was submitted. */
  submitted: boolean;
  author: Person;
  updatedAt: string;
  /** Who submitted it last, and what they said is new. It stays when changes are asked for. */
  submission?: Signed & { releaseNote?: string };
  /** What a checker asked to change last. */
  changes?: Signed & { note: string };
  /** What an engineer has checked. A check goes when what it was of changes. */
  reviews: Review[];
}

export interface PublishedVersion extends ProductContent {
  productId: string;
  workspaceId: string;
  version: number;
  author: Person;
  publishedBy: Person;
  publishedAt: string;
  /** The person who verified it had also written some of it. */
  ownWork: boolean;
  reviews: Review[];
  /** The errors an Owner let it be published with, and why. */
  overrides?: Override[];
  /** The last day the Data Product is current, as 2027-01-31 (core/expiry.ts). Left out: it doesn't expire. */
  expiresOn?: string;
}

/** A line of a version's history: it stays when the version can't be read any more. */
export interface VersionLine { version: number; publishedAt: string; publishedBy: Person; state: 'published' | 'withdrawn' | 'purged' }

export interface ProductLine {
  id: string;
  title: string;
  public: boolean;
  /** Newest first: the ones you may read, and from Engineer up every one there was. */
  versions: VersionLine[];
  /** Its draft, when you may read it. */
  draft?: { version: number; revision: number; submitted: boolean; /** A checker asked for changes, and it wasn't submitted again. */ returned: boolean; author: Person };
  /** How many readers wait for an answer, for who may answer them. Left out: none. */
  questions?: number;
  /** The last day what is published is current. */
  expiresOn?: string;
}

export interface MetadataStore {
  createWorkspace(ask: Ask, name: string): Promise<{ id: string }>;
  /** The workspaces you are in. */
  listWorkspaces(): Promise<{ id: string; name: string; role: Role; /** "Require a different reviewer": nobody approves a draft they submitted or wrote part of. */ fourEyes: boolean }[]>;
  setFourEyes(ask: Ask, workspaceId: string, on: boolean): Promise<void>;
  /** Its audit log is kept, closed. */
  deleteWorkspace(ask: Ask, workspaceId: string): Promise<void>;

  listMembers(workspaceId: string): Promise<Member[]>;
  /** Lets whoever signs in with this address join. Nothing is sent to them. */
  invite(ask: Ask, workspaceId: string, invite: Omit<Invite, 'id'>): Promise<{ id: string }>;
  listInvites(workspaceId: string): Promise<Invite[]>;
  cancelInvite(ask: Ask, workspaceId: string, inviteId: string): Promise<void>;
  /** The ones waiting for you, by the confirmed address of your account. */
  myInvites(): Promise<MyInvite[]>;
  /** Your name in the workspace is the one on your account, not one an Owner gave you. */
  join(ask: Ask, inviteId: string): Promise<{ id: string }>;
  setRole(ask: Ask, workspaceId: string, userId: string, role: Role): Promise<void>;
  /** Yourself too: anyone may leave, but the last Owner. */
  removeMember(ask: Ask, workspaceId: string, userId: string): Promise<void>;

  /** One for each person in a workspace: the next takes its place. */
  saveWork(ask: Ask, workspaceId: string, metadata: ProductMetadata): Promise<{ savedAt: string }>;
  getWork(workspaceId: string): Promise<SavedWork | null>;
  deleteWork(ask: Ask, workspaceId: string): Promise<void>;

  listConnections(workspaceId: string): Promise<ListedConnection[]>;
  addConnection(ask: Ask, workspaceId: string, connection: Omit<ListedConnection, 'id'>): Promise<{ id: string }>;
  removeConnection(ask: Ask, workspaceId: string, connectionId: string): Promise<void>;

  /** The shared measures, by name, each with the Data Products that use it, as far as you may see them. */
  listMeasures(workspaceId: string): Promise<SharedMeasure[]>;
  addMeasure(ask: Ask, workspaceId: string, measure: MeasureSpec): Promise<{ id: string }>;
  /** `warned`: the Data Products you know use it. Refused, naming them, while there are others. Drafts and versions keep the one they have. */
  updateMeasure(ask: Ask, workspaceId: string, at: { id: string; revision: number }, measure: MeasureSpec, warned: string[]): Promise<{ revision: number }>;
  removeMeasure(ask: Ask, workspaceId: string, at: { id: string; revision: number }, warned: string[]): Promise<void>;

  /** The registry, the last changed first: verified Gold for every member, and the rest for who may read a draft of its owner's. */
  listDatasets(workspaceId: string): Promise<Dataset[]>;
  /** Keeps a raw or Silver dataset. Its file is saved first. The same file again is the same dataset. */
  registerDataset(ask: Ask, workspaceId: string, dataset: NewDataset): Promise<{ id: string }>;
  /** Says what the Gold in a draft was made from. Refused once readers have it. */
  describeGold(ask: Ask, at: DraftAt, facts: GoldFacts): Promise<{ id: string }>;
  /** A raw or Silver dataset, with its file. Gold goes with its Data Product. */
  removeDataset(ask: Ask, datasetId: string): Promise<void>;

  listProducts(workspaceId: string): Promise<ProductLine[]>;
  /** A new product, or the next version of one that has no draft. Its files are saved first. */
  createDraft(ask: Ask, workspaceId: string, content: ProductContent, productId?: string): Promise<DraftAt & { version: number }>;
  getDraft(productId: string): Promise<DraftVersion>;
  saveDraft(ask: Ask, at: DraftAt, content: ProductContent): Promise<DraftAt>;
  /** Freezes its Review Artifact. Refused when that is of something else than the draft holds. */
  submitForReview(ask: Ask, at: DraftAt, given: Submission): Promise<void>;
  /** Sends a submitted draft back to its maker, with a note. For who may check it. */
  requestChanges(ask: Ask, at: DraftAt, note: string): Promise<void>;
  /** The review of a submitted draft, or of a version whatever became of it. */
  getReview(productId: string, version: number): Promise<VersionReview>;
  /** An engineer checked this, or with `ok: false` takes the check back. */
  recordReview(ask: Ask, at: DraftAt, item: ReviewItem, ok: boolean): Promise<void>;
  /** A product that was never published goes with its draft. */
  deleteDraft(ask: Ask, at: DraftAt): Promise<void>;

  /** The flags of a product. Who may read its drafts sees all of them, and anyone else the questions they sent. Oldest first. */
  listFlags(productId: string): Promise<Flag[]>;
  /** Raises a flag on a draft. One an agent raises is always a suggestion. A check that is there already isn't raised twice. */
  raiseFlag(ask: Ask, at: DraftAt, flag: FoundFlag & { source: 'check' | 'ai' | 'person' }): Promise<{ id: string }>;
  /** Settles a flag of a draft. An error a check found goes when it is fixed, or an Owner overrides it. */
  resolveFlag(ask: Ask, flagId: string, note?: string): Promise<void>;
  /** An Owner lets a version be published with an error, and says why. Readers see the note. */
  overrideFlag(ask: Ask, flagId: string, note: string): Promise<void>;
  /** A reader's question about the version they read, for its Engineers. */
  sendQuestion(ask: Ask, productId: string, version: number, question: string): Promise<{ id: string }>;
  /** The answer, which the reader who asked sees. With a question spec, it is worked out again on every version. */
  answerQuestion(ask: Ask, flagId: string, answer: { text: string; question?: QuestionSpec }): Promise<void>;

  /** What its data has to be like, or null. For who may read one of its drafts or versions as it was reviewed. */
  getContract(productId: string): Promise<HeldContract | null>;
  /** `seen`: the revision you last saw, 0 for none. Null takes the contract away. */
  setContract(ask: Ask, productId: string, contract: Contract | null, seen: number): Promise<void>;

  /** The newest version you have seen of a product, or null. Only you can ask, and it isn't in the audit log. */
  lastSeen(productId: string): Promise<number | null>;
  /** You have seen this version. It never goes back. */
  markSeen(productId: string, version: number): Promise<void>;

  /** Makes a submitted draft the version readers see, and signs it off. Every question in it has to be checked, and no error may be open. The day the last version expired on doesn't stay: `expiresOn` is this one's. */
  publish(ask: Ask, at: DraftAt, expiresOn?: string): Promise<{ version: number }>;
  /** The newest version that can be read, or this one. */
  getPublished(productId: string, version?: number): Promise<PublishedVersion>;
  /** Readers get the one before, if there is one. */
  withdraw(ask: Ask, productId: string, version: number): Promise<void>;
  /** Deletes a version's data and its SQL for good. The sign-off and the hashes stay. A file another version uses is kept, and counted. */
  purge(ask: Ask, productId: string, version: number): Promise<{ files: number; filesKept: number }>;
  /** The last day what is published is current, or null for no such day. */
  setExpiry(ask: Ask, productId: string, on: string | null): Promise<void>;
  /** Anyone signed in may read its newest version, or only the workspace. */
  setPublic(ask: Ask, productId: string, isPublic: boolean): Promise<void>;

  /** Everyone in the workspace, for any member: who can be mentioned. */
  listPeople(workspaceId: string): Promise<Member[]>;
  /** The threads of a product, oldest first, for members. One started on a draft is only for who may read that draft. */
  listThreads(productId: string): Promise<Thread[]>;
  /** A new thread on the product or one of its charts, or a reply. It notifies who is mentioned, and for a reply who took part. */
  addComment(ask: Ask, productId: string, at: CommentAt, comment: NewComment): Promise<{ threadId: string; commentId: string }>;
  /** Yours in this workspace, newest first. */
  listNotices(workspaceId: string): Promise<Notices>;
  /** Without `ids`, all of them. Only you can, and it isn't in the audit log. */
  markRead(workspaceId: string, ids?: string[]): Promise<void>;

  /** Oldest first. With `before`, the last ones there were before that. */
  auditLog(workspaceId: string, page?: { after?: number; before?: number; limit?: number }): Promise<AuditEvent[]>;
}

/** Files named by the SHA-256 of their exact bytes, in a workspace. A file counts for nothing until a draft names it. */
export interface SnapshotStore {
  /** The same bytes twice are one file. */
  save(workspaceId: string, bytes: Uint8Array): Promise<{ sha256: string; bytes: number }>;
  /** Only if you may read a draft or a version that names it, or a draft of whoever registered it as a source. Checked: these are the bytes that were saved. */
  open(workspaceId: string, sha256: string): Promise<Uint8Array>;
  /** Only a file no draft, version or registered source names, such as one left by an upload that was given up. */
  delete(workspaceId: string, sha256: string): Promise<void>;
}

export interface Stores { metadata: MetadataStore; snapshots: SnapshotStore }

/** An address as it is compared, or null for something that isn't one. */
export function emailOf(text: string): string | null {
  const mail = text.trim().toLowerCase();
  return mail.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail) ? mail : null;
}

export const MAX_CONNECTIONS = 50;
/** Only where the server is: no path, name, password or key. */
export const isServerAddress = (url: string) => url.length <= 300 && /^https?:\/\/[^\s/?#@]+$/.test(url);

export async function sha256(bytes: Uint8Array): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The bytes, once they are known to be the ones named. For every store to use on what it was sent. */
export async function checked(bytes: Uint8Array, name: string): Promise<Uint8Array> {
  if ((await sha256(bytes)) !== name) throw new StoreError('damaged', "This version's data isn't what was published, so it wasn't opened. Try again, or tell the person who published it.");
  return bytes;
}

// ---------- What a check is of ----------

/** Everything in a draft that can be checked. */
export function reviewItems({ metadata: m }: Pick<ProductContent, 'metadata'>): ReviewItem[] {
  return [
    ...m.brief.map((f) => ({ kind: 'definition' as const, item: f.id })),
    ...m.questions.map((q) => ({ kind: 'question' as const, item: q.id })),
    ...(m.layout.header?.takeaway ? [{ kind: 'text' as const, item: 'header' }] : []),
    ...m.layout.tiles.filter((t) => t.takeaway || t.source.kind === 'text' || t.source.kind === 'heading').map((t) => ({ kind: 'text' as const, item: t.id })),
  ];
}

/** What someone looked at when they checked it. If any of this changes, they haven't checked what is there now. */
function seen({ metadata: m, snapshots }: ProductContent, { kind, item }: ReviewItem): string {
  const data = [m.made, m.datasets, snapshots, m.groupings ?? null, m.silver ?? null];
  if (kind === 'definition') return JSON.stringify([m.brief.find((f) => f.id === item) ?? null, data]);
  const it = kind === 'question' ? m.questions.find((q) => q.id === item) : item === 'header' ? m.layout.header : m.layout.tiles.find((t) => t.id === item);
  // Its numbers follow the definitions, and words about a dashboard follow its filters.
  return JSON.stringify([it ?? null, data, m.brief, kind === 'text' ? m.layout.filters ?? null : null, m.measures ?? null]);
}

/** The checks that still hold after a change. */
export const reviewsThatHold = (reviews: Review[], before: ProductContent, after: ProductContent) => {
  const there = new Set(reviewItems(after).map((r) => `${r.kind} ${r.item}`));
  return reviews.filter((r) => there.has(`${r.kind} ${r.item}`) && seen(before, r) === seen(after, r));
};

/** A checker asked for changes, and nobody submitted it again since. */
export const isReturned = (d: Pick<DraftVersion, 'submitted' | 'submission' | 'changes'>) => !d.submitted && !!d.changes && (!d.submission || d.changes.at >= d.submission.at);

/** It was changed since, by a person or by promoting it again, and only has to be submitted. */
export const isReworked = (d: Pick<DraftVersion, 'submitted' | 'submission' | 'changes' | 'updatedAt'>) => isReturned(d) && d.updatedAt > d.changes!.at;

/** The questions nobody has checked: a published one says "Verified by", so none may be left. */
export const uncheckedQuestions = (d: Pick<DraftVersion, 'metadata' | 'reviews'>) =>
  d.metadata.questions.filter((q) => !d.reviews.some((r) => r.kind === 'question' && r.item === q.id));
