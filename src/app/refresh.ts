// One-click refresh: reads a published Data Product's data again, from where it came or from a new file, and makes the
// draft of its next version with the same charts, questions and definitions. Then it runs every check on it and says
// what differs from what readers have. It never publishes. Rows go only into the snapshot, never into metadata.
import { create } from 'zustand';
import { DEFAULT_COPY_ROWS, copyName, queryBody } from '../core/clickhouse';
import { resolveLink } from '../core/dataLink';
import { blocking, stillConfirmed, type FoundFlag } from '../core/flags';
import { DEFAULT_ROW_CAP, chosenPart, datasetOf, readParts } from '../core/hfDataset';
import type { Pulled } from '../core/metadata';
import { RAW_TABLE } from '../core/pack';
import type { Since } from '../core/reviewArtifact';
import { isReturned, type PublishedVersion } from '../core/stores';
import { packById } from '../domain';
import { loadArrowStream, loadFile, loadParquetLinks, profile as runProfile, query, useLoaded, writeSnapshot } from '../engine/duckdb';
import { renew, PromoteError } from '../spec/promote';
import { madeWith } from '../spec/versions';
import { backToMyWork, saveNow } from './autosave';
import { startCopy, useConnection } from './connection';
import { useContract, loadContract } from './contracts';
import { download } from './download';
import { loadFlags } from './governance';
import { useWorkspace } from './person';
import { agreedIn, draftToReplace, hasChanges, openDraft, openPublished, reviewNow, silverFits, upload, useProducts } from './products';
import { closeData, plainAddress, useApp } from './store';
import { asked, stores } from './workspace';

/** Where a version's data can be read from again. */
export type RefreshSource = { from: 'clickhouse'; address: string; query: string } | { from: 'link'; address: string };

/** Null for data that came from a file, or whose address wasn't kept: then a new file is asked for. */
export function sourceOfVersion({ metadata: { datasets: [d] }, origin }: Pick<PublishedVersion, 'metadata' | 'origin'>): RefreshSource | null {
  const from = d.pulled?.from;
  if (from === 'clickhouse' && origin?.address && origin.query) return { from, address: origin.address, query: origin.query };
  return from === 'link' && origin?.address ? { from, address: origin.address } : null;
}

/** What the refresh found, beside the version readers have. Counts and names only. */
export interface RefreshReport {
  product: string;
  version: number;
  sha256: string;
  last: { version: number; rows?: number; inCharts?: number };
  rows: number;
  inCharts?: number;
  since?: Since;
  /** Null: the product has no data contract. Otherwise how many times the data breaks it. */
  contract: number | null;
  questions: { ran: number; failed: number };
  checks: { failed: number; warned: number };
  /** How many of what was found keeps it from being published. */
  blocking: number;
}

export const useRefresh = create<{
  /** The product whose dialog is open. */
  open: string | null;
  /** The new file someone chose or dropped. */
  file: File | null;
  progress: string;
  report: RefreshReport | null;
}>(() => ({ open: null, file: null, progress: '', report: null }));

const say = (progress: string) => { useRefresh.setState({ progress }); useApp.setState({ progress }); };

/** Puts the rows of the source, or of the file, where a file that is opened goes. */
async function read(source: RefreshSource | null, file: File | null, name: string): Promise<{ name: string; quarters: string[]; total?: number; pulled: Pulled['from']; address?: string; query?: string }> {
  if (file) return { name: file.name, quarters: await loadFile(file), pulled: 'file' };
  if (source!.from === 'clickhouse') {
    const sql = source!.query, copy = await startCopy(sql, DEFAULT_COPY_ROWS);
    const quarters = await loadArrowStream(copy.name, copy.stream, (p) => say(p.replace(/^Reading/, 'Copying')));
    const [{ n }] = await query(`SELECT count(*)::INTEGER AS n FROM ${RAW_TABLE}`, 'Count the copied rows');
    const total = Number(n) >= DEFAULT_COPY_ROWS ? await copy.countAll().catch(() => undefined) : undefined;
    return { name: copyName(queryBody(sql)), quarters, total, pulled: 'clickhouse', address: source!.address, query: queryBody(sql) };
  }
  const { address } = source!, set = datasetOf(address);
  if (set) {
    const parts = await readParts(set.repo, (url, init) => fetch(url, init));
    // The part it was is in its name, as "owner/repo (config/split)".
    const part = chosenPart(parts, { ...set, part: /\(([^()]*)\)$/.exec(name)?.[1] });
    const quarters = await loadParquetLinks(name, part.urls, DEFAULT_ROW_CAP, say);
    return { name, quarters, total: part.rows || undefined, pulled: 'link', address };
  }
  const got = await download(resolveLink(address), say);
  return { name: got.name, quarters: await loadFile(got), pulled: 'link', address: plainAddress(address) };
}

/** Back to what was on screen before. */
async function restore(was: ReturnType<typeof useApp.getState>['product']) {
  await (was?.kind === 'published' ? openPublished(was.at.productId, was.at.version) : was ? openDraft(was.at.productId) : backToMyWork()).catch(() => backToMyWork());
}

/**
 * Make the draft of the next version of a published Data Product from new data, and check it. `from`: its source, read
 * with this person's own sign-in, or the file they chose. When it can't be made, nothing is stored and what was open
 * comes back.
 */
export async function refreshProduct(productId: string, from: 'source' | 'file') {
  const workspace = useWorkspace.getState().current?.id;
  if (!workspace) throw new Error('Open a workspace first.');
  const line = useProducts.getState().lines.find((l) => l.id === productId);
  if (line?.draft && !line.draft.returned) throw new PromoteError('This Data Product already has a draft. Publish or delete it first.');
  if (hasChanges()) throw new PromoteError('Save the changes to the open draft first.');
  const { metadata: store } = stores(), last = await store.getPublished(productId), main = last.metadata.datasets[0];
  const source = sourceOfVersion(last), file = from === 'file' ? useRefresh.getState().file : null;
  if (from === 'file' && !file) throw new PromoteError('Choose the new file first.');
  if (from === 'source') {
    if (!source) throw new PromoteError("This data can't be read again from where it came. Choose the new file.");
    if (source.from === 'clickhouse' && useConnection.getState().address?.url !== source.address) throw new PromoteError(`Connect to ${source.address} with your own sign-in first, in Settings under ClickHouse.`);
  }
  // Data that came before there were reviews has no counts to compare with.
  const then = await store.getReview(productId, last.version).then((r) => r.artifact, () => null);
  const was = useApp.getState().product;
  useRefresh.setState({ report: null });
  await saveNow(); // What is open is the person's own work, and the new rows take its place in the engine.
  closeData();
  useApp.setState({ phase: 'loading' });
  try {
    const replaces = await draftToReplace(productId);
    useLoaded();
    say('Reading the new data…');
    const got = await read(source, file, main.name);
    say('Checking it against the last version…');
    const profile = await runProfile(got.name, got.quarters), pack = packById(last.metadata.made.pack.id), base = replaces?.metadata ?? last.metadata;
    const at: Pulled = { from: got.pulled, at: new Date().toISOString() };
    const next = (columns: { name: string; type: string }[], pulled: Pulled) => renew(base, { pack, profile }, { made: madeWith(pack), name: got.name, columns, pulled });
    // Said before any row is copied, when it can't be.
    next(profile.columns, at);
    const names = base.datasets[0].columns.map((c) => c.name);
    await silverFits(base.silver, names, false);
    const { data, columns, rows } = await writeSnapshot(names);
    const given = next(columns, { ...at, ...(got.total && got.total > rows ? { totalRows: got.total } : {}) });
    const metadata = { ...given, brief: stillConfirmed(given.brief, agreedIn(last)) };
    const leftOut = profile.columns.filter((c) => !names.includes(c.name)).map((c) => ({ name: c.name }));
    say('Uploading the draft…');
    await upload(workspace, { metadata, file: new Uint8Array(await data.arrayBuffer()), origin: { leftOut, ...(got.address ? { address: got.address } : {}), ...(got.query ? { query: got.query } : {}) }, ...(replaces ? { replaces } : {}) }, productId);
  } catch (e) {
    say('');
    await restore(was);
    throw e;
  }
  await openDraft(productId, 'build');
  say('Running the checks…');
  try { return await checkDraft(last, then); } finally { say(''); }
}

/** Runs the fixed checks, the data contract and the reviewed questions on the open draft, and raises what they find. */
async function checkDraft(last: PublishedVersion, then: Awaited<ReturnType<ReturnType<typeof stores>['metadata']['getReview']>>['artifact']): Promise<RefreshReport> {
  const made = await reviewNow(), { product, checks } = useApp.getState();
  if (product?.kind !== 'draft') throw new Error('The draft was closed before its checks ran.');
  const { at } = product;
  for (const f of made.flags) await stores().metadata.raiseFlag(asked(), at, { ...f, source: 'check' });
  await Promise.all([loadFlags(), loadContract()]);
  const found = (kind: FoundFlag['kind']) => made.flags.filter((f) => f.kind === kind).length, a = made.artifact;
  const failed = found('question_failed');
  const report: RefreshReport = {
    product: at.productId, version: at.version, sha256: at.snapshots[0].sha256,
    last: { version: last.version, ...(then ? { rows: then.data.rows, inCharts: then.steps?.brief } : {}) },
    rows: a.data.rows, inCharts: a.steps?.brief, since: a.since,
    contract: useContract.getState().held ? found('contract') : null,
    questions: { ran: at.metadata.questions.length, failed },
    checks: { failed: checks.filter((c) => c.status === 'failed').length, warned: checks.filter((c) => c.status === 'warning').length },
    blocking: blocking(made.flags.map((f, i) => ({ ...f, id: String(i), version: at.version, source: 'check' as const, status: 'open' as const, by: null, at: '' })), at.version).length,
  };
  useRefresh.setState({ report });
  return report;
}

/** Opens the dialog of a product, with nothing chosen yet. */
export const askRefresh = (open: string | null) => useRefresh.setState({ open, file: null, progress: '' });
