// The stores on Supabase. The database decides who may do what, on every request (supabase/migrations); this only asks,
// and turns its answers into the errors of core/stores.ts. Data is sent only by `snapshots.save`.
import type { SupabaseClient } from '@supabase/supabase-js';
import { readMetadata } from '../core/metadata';
import type { Dataset } from '../core/registry';
import { readSql } from '../core/reviewArtifact';
import { checked, sha256, StoreError, type Ask, type MetadataStore, type ProductContent, type SavedWork, type SnapshotStore, type StoreProblem, type Stores, type VersionReview } from '../core/stores';

export type StoresClient = Pick<SupabaseClient, 'rpc' | 'storage'>;

const BUCKET = 'snapshots';
/** What the storage takes in one file. */
export const MAX_SNAPSHOT_MB = 50;

/** The database answers with an HTTP status after PT; the others are Postgres's own. */
const PROBLEMS: Record<string, StoreProblem> = { PT404: 'missing', PT403: 'refused', PT409: 'conflict', PT422: 'invalid', '42501': 'refused', '22P02': 'missing' };
/** Nothing was said about the action itself: it may be tried again. */
export class Unreachable extends Error {}
const unreachable = () => new Unreachable("Your workspace can't be reached. Check your connection and try again.");

function refusal({ code, message }: { code?: string; message: string }): Error {
  const problem = PROBLEMS[code ?? ''];
  if (!problem) return /fetch|network|timed? ?out/i.test(message) ? unreachable() : new Error(message);
  return new StoreError(problem, code!.startsWith('PT') ? message : problem === 'missing' ? "This isn't here, or you can't open it." : "You can't do that. Sign in again, or ask an Owner.");
}

/** `asking` is told of each request by name, never what is in it, and gives what to call when it is done. */
export function cloudStores(client: () => Promise<StoresClient>, asking: (what: string) => (error?: string) => void = () => () => {}): Stores {
  async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    const done = asking(name.replaceAll('_', ' ').replace(/^./, (x) => x.toUpperCase()));
    try {
      const { data, error } = await (await client()).rpc(name, args);
      if (error) throw refusal(error);
      done();
      return data as T;
    } catch (e) {
      const known = e instanceof TypeError ? unreachable() : e as Error;
      done(known.message);
      throw known;
    }
  }
  const act = <T = void>(name: string, { requestId, by = 'person' }: Ask, args: Record<string, unknown>) => rpc<T>(name, { request_id: requestId, acted_by: by, ...args });
  const bucket = async () => (await client()).storage.from(BUCKET);

  /** Deletes files nothing names any more. The action is done already, and nobody can open them, so a failure waits for `tidy`. */
  const drop = async (workspaceId: string, files: string[]) => { if (files.length) await bucket().then((b) => b.remove(files.map((f) => `${workspaceId}/${f}`))).catch(() => {}); };
  const tidy = (workspaceId: string) => void rpc<string[]>('loose_files', { workspace: workspaceId }).then((files) => drop(workspaceId, files)).catch(() => {});
  const known = <T extends ProductContent>(v: T): T => ({ ...v, metadata: readMetadata(v.metadata) });
  const content = ({ metadata, snapshots, origin }: ProductContent) => ({ metadata, files: snapshots, ...(origin ? { origin } : {}) });

  const metadata: MetadataStore = {
    createWorkspace: (ask, name) => act('create_workspace', ask, { name }),
    listWorkspaces: () => rpc('list_workspaces'),
    setFourEyes: (ask, workspace, on) => act('set_four_eyes', ask, { workspace, different_reviewer: on }),
    async deleteWorkspace(ask, workspace) { await drop(workspace, (await act<{ loose: string[] }>('delete_workspace', ask, { workspace })).loose); },

    listMembers: (workspace) => rpc('list_members', { workspace }),
    invite: (ask, workspace, { email, role }) => act('invite', ask, { workspace, address: email, new_role: role }),
    listInvites: (workspace) => rpc('list_invites', { workspace }),
    cancelInvite: (ask, workspace, invitation) => act('cancel_invite', ask, { workspace, invitation }),
    myInvites: () => rpc('my_invites'),
    join: (ask, invitation) => act('join_workspace', ask, { invitation }),
    setRole: (ask, workspace, person, role) => act('set_role', ask, { workspace, person, new_role: role }),
    removeMember: (ask, workspace, person) => act('remove_member', ask, { workspace, person }),

    saveWork: (ask, workspace, work) => act('save_work', ask, { workspace, metadata: work }),
    async getWork(workspace) { const w = await rpc<SavedWork | null>('get_work', { workspace }); return w && { ...w, metadata: readMetadata(w.metadata) }; },
    deleteWork: (ask, workspace) => act('delete_work', ask, { workspace }),

    listConnections: (workspace) => rpc('list_connections', { workspace }),
    addConnection: (ask, workspace, { name, url }) => act('add_connection', ask, { workspace, name, url }),
    removeConnection: (ask, workspace, connection) => act('remove_connection', ask, { workspace, connection }),

    listMeasures: (workspace) => rpc('list_measures', { workspace }),
    addMeasure: (ask, workspace, measure) => act('add_measure', ask, { workspace, measure }),
    updateMeasure: (ask, workspace, { id, revision }, measure, warned) => act('update_measure', ask, { workspace, id, revision, measure, warned }),
    removeMeasure: (ask, workspace, { id, revision }, warned) => act('remove_measure', ask, { workspace, id, revision, warned }),

    listDatasets: async (workspace) => (await rpc<Dataset[]>('list_datasets', { workspace })).map((d) => ({ ...d, readAt: new Date(d.readAt).toISOString(), updatedAt: new Date(d.updatedAt).toISOString() })),
    registerDataset: (ask, workspace, { file, pipeline, ...dataset }) => act('register_dataset', ask, { workspace, dataset, file, ...(pipeline ? { pipeline } : {}) }),
    describeGold: (ask, { productId, revision }, { pipeline, ...gold }) => act('describe_gold', ask, { product: productId, revision, gold, ...(pipeline ? { pipeline } : {}) }),
    async removeDataset(ask, dataset) { const r = await act<{ workspaceId: string; loose: string[] }>('remove_dataset', ask, { dataset }); await drop(r.workspaceId, r.loose); },

    listProducts: (workspace) => rpc('list_products', { workspace }),
    async createDraft(ask, workspace, given, product) {
      const made = await act<{ productId: string; revision: number; version: number }>('create_draft', ask, { workspace, ...content(given), ...(product ? { product } : {}) });
      tidy(workspace);
      return made;
    },
    getDraft: async (product) => known(await rpc('get_draft', { product })),
    async saveDraft(ask, { productId, revision }, given) {
      const r = await act<{ revision: number; workspaceId: string; loose: string[] }>('save_draft', ask, { product: productId, revision, ...content(given) });
      await drop(r.workspaceId, r.loose);
      return { productId, revision: r.revision };
    },
    submitForReview: (ask, { productId, revision }, { artifact, sql, releaseNote, flags }) => act('submit_draft', ask, { product: productId, revision, artifact, evidence: sql, flags, ...(releaseNote ? { note: releaseNote } : {}) }),
    requestChanges: (ask, { productId, revision }, note) => act('request_changes', ask, { product: productId, revision, note }),
    async getReview(product, version) { const { sql, ...review } = await rpc<Omit<VersionReview, 'sql'> & { sql: string | null }>('get_review', { product, version }); return { ...review, sql: sql === null ? null : readSql(sql) }; },
    recordReview: (ask, { productId, revision }, { kind, item }, ok) => act('record_review', ask, { product: productId, revision, kind, item, ok }),
    async deleteDraft(ask, { productId, revision }) {
      const r = await act<{ workspaceId: string; loose: string[] }>('delete_draft', ask, { product: productId, revision });
      await drop(r.workspaceId, r.loose);
    },

    listFlags: (product) => rpc('list_flags', { product }),
    raiseFlag: (ask, { productId, revision }, { source, ...flag }) => act('raise_flag', ask, { product: productId, revision, flag_source: source, flag }),
    resolveFlag: (ask, flag, note) => act('resolve_flag', ask, { flag, ...(note ? { note } : {}) }),
    overrideFlag: (ask, flag, note) => act('override_flag', ask, { flag, note }),
    sendQuestion: (ask, product, version, question) => act('send_question', ask, { product, version, question }),
    answerQuestion: (ask, flag, { text, question }) => act('answer_question', ask, { flag, answer: text, ...(question ? { question } : {}) }),
    getContract: (product) => rpc('get_contract', { product }),
    setContract: (ask, product, contract, seen) => act('set_contract', ask, { product, contract, seen }),
    lastSeen: (product) => rpc('last_seen', { product }),
    markSeen: (product, version) => rpc('mark_seen', { product, version }),

    publish: (ask, { productId, revision }, expires) => act('publish_draft', ask, { product: productId, revision, ...(expires === undefined ? {} : { expires }) }),
    getPublished: async (product, version) => known(await rpc('get_published', { product, ...(version === undefined ? {} : { wanted: version }) })),
    withdraw: (ask, product, version) => act('withdraw_version', ask, { product, version }),
    async purge(ask, product, version) {
      const { workspaceId, loose, ...done } = await act<{ workspaceId: string; loose: string[]; files: number; filesKept: number }>('purge_version', ask, { product, version });
      await drop(workspaceId, loose);
      return done;
    },
    setExpiry: (ask, product, expires) => act('set_expiry', ask, { product, expires }),
    setPublic: (ask, product, isPublic) => act('set_public', ask, { product, is_public: isPublic }),

    listPeople: (workspace) => rpc('list_people', { workspace }),
    listThreads: (product) => rpc('list_threads', { product }),
    addComment: (ask, product, { version, thread, chart }, { text, mentions = [], card }) => act('add_comment', ask, { product, version, body: text, mentions, ...(thread ? { thread } : {}), ...(chart ? { chart } : {}), ...(card ? { card } : {}) }),
    listNotices: (workspace) => rpc('list_notifications', { workspace }),
    markRead: (workspace, ids) => rpc('mark_notifications', { workspace, ...(ids ? { ids } : {}) }),

    auditLog: (workspace, { after = 0, before, limit = 200 } = {}) => rpc('audit_log', { workspace, after, most: limit, ...(before === undefined ? {} : { before }) }),
  };

  const snapshots: SnapshotStore = {
    async save(workspaceId, bytes) {
      if (bytes.length > MAX_SNAPSHOT_MB * 1024 * 1024) throw new StoreError('invalid', `This data is ${Math.ceil(bytes.length / 1024 / 1024)} MB after compression; a version can hold ${MAX_SNAPSHOT_MB} MB. Nothing was uploaded.`);
      const file = bytes.slice(), hash = await sha256(file);
      await rpc('check_upload', { workspace: workspaceId });
      const { error } = await (await bucket()).upload(`${workspaceId}/${hash}`, new Blob([file], { type: 'application/gzip' }), { contentType: 'application/gzip', cacheControl: '0' });
      // The same bytes are there already, which is as good.
      if (error && !/already exists|duplicate/i.test(error.message)) throw /fetch|network/i.test(error.message) ? unreachable() : new StoreError('refused', "The data couldn't be uploaded. Try again.");
      return { sha256: hash, bytes: file.length };
    },
    async open(workspaceId, hash) {
      const { data, error } = await (await bucket()).download(`${workspaceId}/${hash}`);
      if (error && /fetch|network/i.test(error.message)) throw unreachable();
      if (error || !data) throw new StoreError('missing', "This data isn't here, or you can't open it.");
      return checked(new Uint8Array(await data.arrayBuffer()), hash);
    },
    async delete(workspaceId, hash) {
      await rpc('check_delete', { workspace: workspaceId, sha: hash });
      const { error } = await (await bucket()).remove([`${workspaceId}/${hash}`]);
      if (error) throw refusal(error);
    },
  };
  return { metadata, snapshots };
}
