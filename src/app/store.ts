// App state and the flow between Tools, Skills and the Brief.
import { useMemo } from 'react';
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import type { Brief as BriefDoc, BriefField, CheckResult, DatasetProfile, QuestionMode, Source } from '../core/types';
import { changesView, emptyBrief, reduceBrief, type BriefAction } from '../core/brief';
import { MAX_SILVER, silverStep } from '../core/silver';
import { withHistory, type Doc, type DocHistory, type Edit } from '../core/edit';
import { emptyLayout, isBlock, resolveTiles, type BlockSource, type LayoutOp, type Tile } from '../core/layout';
import { fitScales, type ChartPatch, type ChartSpec } from '../core/chartSpec';
import { semanticTypes, type FieldInfo } from '../core/semantic';
import type { ChartShape } from '../core/chartShape';
import { columnLabel } from '../core/filterPresets';
import { andWhere, checkFilter, filterColumn, filterSays, filterHash, filterWhere, readsAround, scopeSql, type Filter } from '../core/filter';
import { specOf } from '../spec/buildSpec';
import { drillWhere, endsZoom, zoomsOf } from '../core/drill';
import { compile, compileQuery, compileQuestion } from '../spec/compile';
import { factsQuery, parseFacts, type TileFacts } from '../core/tileFacts';
import { pickQuestions } from '../core/questions';
import type { SelectedPart } from '../core/chartParts';
import { goTo, showAnswers, showPanel, showSettings, startPlace, stepBack, type PanelId, type Place, type SettingsId, type WorkspaceId } from '../core/workspaces';
import { checksOf, EXAMPLES } from '../core/dataChecks';
import { RAW_TABLE, SILVER_VIEW, quoteIdent, type DomainPack } from '../core/pack';
import { PACKS, packById, pickPack } from '../domain';
import { answerKind, questionTile, type QuestionChart, type QuestionSpec } from '../core/questionSpec';
import { fieldsUsedBy } from '../domain/shared';
import { resolveLink } from '../core/dataLink';
import { DEFAULT_ROW_CAP, chosenPart, datasetOf, readParts, type DatasetPart } from '../core/hfDataset';
import { download } from './download';
import { startCopy, useConnection } from './connection';
import { DEFAULT_COPY_ROWS, copyName, queryBody } from '../core/clickhouse';
import { addFilteredView, applyView, clean, guardedQuery, isLive, liveBody, useLive, useLoaded, dropSources, loadArrowStream, loadFile, loadParquetLinks, loadShared, profile as runProfile, query, type Row } from '../engine/duckdb';
import { discover, listModels, loadSettings, saveSettings, type LlmSettings } from '../llm/client';
import { plainProblem } from '../llm/problems';
import { draftBriefWithModel, planAnswer, type AnswerPlan } from '../llm/skills';
import { briefFrom, readShare, withNewScales, type SharedColumn } from '../core/share';
import { layoutOfMetadata, type LeftOutColumn, type MetaQuestion, type Origin, type Pulled } from '../core/metadata';
import type { DraftVersion, PublishedVersion } from '../core/stores';
import { madeBy as compilerFor } from '../spec/versions';
import { logEvent } from './log';
import { myRole, seesBuild } from './person';
import type { Forecast } from '../core/forecast';
import { sourceTable, type BuildReport, type OpenSource, type Pipeline } from '../core/pipeline';

export type ChartKind = AnswerPlan['chart'];

/** A Hugging Face dataset, and its parts to choose from. */
export interface DatasetChoice {
  repo: string;
  parts: DatasetPart[];
  /** The part picked first: the one the link pointed at, else the largest training part. */
  part: string;
}

export interface Answer {
  id: string;
  question: string;
  status: 'thinking' | 'clarify' | 'done' | 'error';
  /** What was asked, as a spec. Left out when only SQL can say it: then `plan.sql` was written by a model. */
  spec?: QuestionSpec;
  /** `sql` is what ran. */
  plan?: AnswerPlan;
  rows?: Row[];
  columns?: string[];
  error?: string;
  /** The exact reason behind `error`, for the person to open. */
  why?: string;
  /** The model failed, and the same question can be asked again. */
  retry?: true;
  /** The dashboard Filters in force when it ran: `applied` false when its SQL reads around them. */
  filtered?: { applied: boolean; filters: string[] };
  /** Snapshot of the Brief fields the answer used, with their status at the time. */
  uses?: { id: string; label: string; value: string; status: string }[];
  /** The question of the open Data Product it answers, by id. */
  keptAs?: string;
  /** While a Data Product is open: the definitions it was worked out with. */
  brief?: BriefDoc;
  /** Set when a model runner predicted it. Its numbers can't be fetched again with SQL, so it can't be pinned. */
  forecast?: Forecast;
}

/** Rows behind a SQL or answer Tile. Results, not Layout: they are re-run, never undone. */
export interface TileData {
  rows: Row[];
  columns: string[];
  error?: string;
  /** The SQL these rows came from: when a Tile's query changes, its rows are fetched again. */
  sql?: string;
  /** The Filter clause applied to them, for answer Tiles: when it changes they are fetched again. */
  where?: string;
}

/** A pinned answer's Tile id, so the answer can tell whether it is still on the dashboard. */
export const answerTileId = (answerId: string) => `answer_${answerId}`;

/** Brief and Explore each have a conversation of their own. */
export type Talk = 'explore' | 'brief';
/** `talk` is set on what belongs to Brief; without it, an item is Explore's. */
export type ChatItem = { talk?: 'brief' } & (
  /** `undone`: the change this message reported was reverted with Undo. */
  | { kind: 'note'; id: string; text: string; undone?: boolean }
  | { kind: 'user'; id: string; text: string }
  | { kind: 'answer'; id: string; answerId: string }
  /** A prompt the model worked on: what it called, what it said, and any Proposal waiting for approval. `by` names the MCP agent that made the change instead. */
  | { kind: 'run'; id: string; by?: string; status: 'running' | 'done' | 'proposed' | 'applied' | 'discarded' | 'error'; step: number; calls: { tool: string; ok: boolean; note: string; label?: string; sql?: string }[]; message?: string; /** The exact reason it stopped, for the person to open. */ why?: string; /** It failed, and the same prompt can be sent again. */ retry?: true; /** The reply so far, while the model writes it. */ draft?: string; /** Questions the model suggests next. */ next?: string[]; proposal?: ProposalItem[]; applied?: string[]; undone?: boolean }
  /** A prompt rule understood the request but more than one Tile fits. `chosen` is set once answered. */
  | { kind: 'choice'; id: string; text: string; understood: string[]; options: { label: string; calls: { tool: string; args: Record<string, unknown> }[] }[]; chosen?: string }
  /** A file an MCP agent opened from a link, or asks to open in place of this one. */
  | { kind: 'open'; id: string; by: string; link: string; /** For a Hugging Face dataset: which part. */ part?: string; name: string; from: string; status: 'waiting' | 'opened' | 'declined' | 'failed'; problem?: string });

/** What shows in one conversation. What an AI agent did or asks for shows in both, so it is never missed. */
export const inTalk = (chat: ChatItem[], talk: Talk) => chat.filter((c) => (c.kind === 'run' && c.by) || c.kind === 'open' || (c.talk ?? 'explore') === talk);
export const useTalk = (talk: Talk): ChatItem[] => {
  const chat = useApp((s) => s.chat);
  return useMemo(() => inTalk(chat, talk), [chat, talk]);
};
/** The conversation of the prompt being worked on, which stays its own when the person goes elsewhere. */
let running: Talk | null = null;
export async function talkingIn<T>(talk: Talk, work: () => Promise<T>): Promise<T> {
  running = talk;
  try { return await work(); } finally { running = null; }
}
/** One prompt is worked on at a time, in either conversation. */
export const isWorking = (s: Pick<State, 'chat'>) => s.chat.some((c) => c.kind === 'run' && c.status === 'running');
export const talkHere = (): Talk => (get().workspace === 'brief' ? 'brief' : 'explore');
const said = <T extends ChatItem>(item: T, talk: Talk): T => (talk === 'brief' ? { ...item, talk } : item);

/** One change in a Proposal: a Tool call the model made, and what it would change. */
export interface ProposalItem {
  id: string;
  label: string;
  effect: 'view' | 'meaning';
  /** For a change to the Brief: the headline number before and after. */
  headline?: { metric: string; unit: string; before: number; after: number } | null;
}

export const addChat = (item: ChatItem, talk: Talk = 'explore') => set((s) => ({ chat: [...s.chat, said(item, talk)] }));
export const updateChat = (id: string, patch: Partial<ChatItem>) =>
  set((s) => ({ chat: s.chat.map((c) => (c.id === id ? ({ ...c, ...patch } as ChatItem) : c)) }));
/** Lets a person stop what a model is working on. One thing runs at a time. */
let working: AbortController | null = null;
export const startWork = () => (working = new AbortController()).signal;
export const stopWork = () => working?.abort();
export const newId = () => Math.random().toString(36).slice(2, 9);

export type SqlRun = { ok: true; rows: Row[]; columns: string[]; ms: number; sql: string } | { ok: false; reason: string; blocked: boolean; sql: string };

export interface State extends Place {
  phase: 'empty' | 'loading' | 'ready';
  progress: string;
  error: string | null;
  fileName: string;
  profile: DatasetProfile | null;
  /** The Domain pack in use. Chosen from the data; the user can switch. */
  packId: string;
  /** The Brief and the Layout, with one undo history over both. */
  history: DocHistory;
  mode: QuestionMode;
  skipped: string[];
  built: boolean;
  viewVersion: number;
  /** Charts are waiting for facts about their data. One whose facts are in is drawn; the others show a sketch. */
  measuring: boolean;
  /** How much each question changes the numbers is being worked out, so which to ask isn't known yet. */
  weighing: boolean;
  /** The link typed on the start page, kept in case it has to be corrected. */
  link: string;
  /** A Hugging Face dataset with several parts, waiting on the start page for the person to pick one. */
  datasetChoice: DatasetChoice | null;
  checks: CheckResult[];
  filterActive: boolean;
  /** What is selected on the dashboard's charts, as SQL and in words. It stays when the dashboard closes, so a question in Brief can be about it. */
  selection: { where: string; words: string } | null;
  answers: Record<string, Answer>;
  chat: ChatItem[];
  tileData: Record<string, TileData>;
  /** What the data looks like in each pack chart's Tile, keyed by Tile id. Measured after each build. */
  tileFacts: Record<string, TileFacts>;
  /** For charts with a highlight by rank: the categories it picks right now, worked out from the data. */
  highlights: Record<string, string[]>;
  /** Each chart's overall value (its measure over every row), printed in the legend under it. */
  overalls: Record<string, number>;
  /** How many rows the charts use, before filters: the Brief can leave some of the file out. Null until counted. */
  keptRows: number | null;
  /** For a chart with a filter of its own: the rows that filter keeps, counted like keptRows (before the dashboard's filters). */
  tileRows: Record<string, number>;
  /** The views Filters made: the dashboard's ('' when unfiltered) and each filtered chart's. `viewFor` reads them. */
  views: { shown: string; tiles: Record<string, string> };
  sqlText: string;
  sqlRun: SqlRun | null;
  llm: LlmSettings;
  llmStatus: 'checking' | 'ok' | 'offline';
  llmModels: string[];
  llmError: string;
  settingsOpen: boolean;
  /** The source picker is open over the data that is loaded, to choose other data. */
  choosing: boolean;
  /** The Tile the prompt bar is aimed at, if any. Navigation, not history. */
  selectedTile: string | null;
  /** The part of a chart that is selected: an axis, a bar, its title. */
  selectedPart: SelectedPart | null;
  /** The inspector is docked beside the dashboard, for the selected Tile. */
  inspecting: boolean;
  historyOpen: boolean;
  shareOpen: boolean;
  /** The title of the link this dashboard was opened from, if it was. */
  openedShare: string | null;
  /** The Data Product that is open, if one is. */
  product: OpenProduct | null;
  /** Its questions, which come with their specs. */
  reviewed: MetaQuestion[];
  /** Where the open data came from and when. Left out of work saved before this was recorded. */
  pulled: (Pulled & Origin) | null;
  /** Everything open at once (app/sources.ts). Empty while there is one: then its rows are the open data, and nothing else is kept. */
  sources: OpenSource[];
  /** How the open data was made of them, and what was counted. Null while it is the first of them as it was read. */
  combined: { pipeline: Pipeline; report: BuildReport } | null;
  /** The data of the open draft is being put right in place (app/repair.ts): its sources are open, as someone's own would be. */
  repair: Repair | null;
  promoteOpen: boolean;
  /** The Data Product the Promote dialog starts on: one whose draft was sent back. */
  promoteTo: string | null;
  /** The ClickHouse query of the open Live dataset, '' when the dataset is Loaded. */
  liveSql: string;
  /** Build's list of drafts and curated datasets, even while a dataset is open. */
  buildHome: boolean;
}

/** `from`: where its sources were had. `leftOut`: columns that stay out of the Data Product. `gone`: ones that were left out before, whose values aren't here. `landed`: the rows on screen are other ones than the draft's file has. */
export interface Repair { from: 'sources' | 'file' | 'draft'; leftOut: string[]; gone: LeftOutColumn[]; landed: boolean }

/** A draft, or a published version, open in place of the person's own data. */
export type OpenProduct = { title: string } & ({ kind: 'draft'; at: DraftVersion } | { kind: 'published'; at: PublishedVersion });

/** Open, but not the person's own work: nothing done to it is kept as theirs. */
export const isGuest = (s: Pick<State, 'openedShare' | 'product'>) => !!s.openedShare || !!s.product;

/** What was open beside it, or it was made of, is gone when other data takes its place. */
const ONE_SOURCE: Pick<State, 'sources' | 'combined' | 'repair'> = { sources: [], combined: null, repair: null };
const NOTHING_SELECTED: Pick<State, 'selectedTile' | 'selectedPart' | 'inspecting'> = { selectedTile: null, selectedPart: null, inspecting: false };
const uid = () => Math.random().toString(36).slice(2, 9);

// In development, a hot reload of this file keeps the existing store, so editing code doesn't drop the
// dataset loaded in the tab. (The DuckDB engine lives in its own module and survives the same way.)
/** A fresh app state. */
const initialState = (): State => ({
  phase: 'empty',
  progress: '',
  error: null,
  fileName: '',
  profile: null,
  packId: 'generic',
  history: { present: { brief: emptyBrief(), layout: emptyLayout() }, past: [] },
  mode: 'hybrid',
  skipped: [],
  built: false,
  viewVersion: 0,
  measuring: false,
  weighing: false,
  link: '',
  datasetChoice: null,
  checks: [],
  filterActive: false,
  keptRows: null,
  tileRows: {},
  selection: null,
  answers: {},
  chat: [],
  tileData: {},
  tileFacts: {},
  highlights: {},
  overalls: {},
  views: { shown: '', tiles: {} },
  ...startPlace(),
  sqlText: '',
  sqlRun: null,
  llm: loadSettings(),
  llmStatus: 'checking',
  llmModels: [],
  llmError: '',
  settingsOpen: false,
  choosing: false,
  ...NOTHING_SELECTED,
  historyOpen: false,
  shareOpen: false,
  openedShare: null,
  product: null,
  reviewed: [],
  pulled: null,
  ...ONE_SOURCE,
  promoteOpen: false,
  promoteTo: null,
  liveSql: '',
  buildHome: false,
});

export const useApp: UseBoundStore<StoreApi<State>> = import.meta.hot?.data.useApp ?? create<State>(initialState);
if (import.meta.hot) {
  // A kept store may predate fields added since: give those their initial values, keep everything else.
  if (import.meta.hot.data.useApp) useApp.setState((s) => ({ ...initialState(), ...s }));
  import.meta.hot.data.useApp = useApp;
}

const set = useApp.setState;
const get = useApp.getState;
export const note = (text: string, talk?: Talk) => addChat({ kind: 'note', id: uid(), text }, talk);

export const brief = () => get().history.present.brief;
const NONE: ReadonlySet<string> = new Set();
const leftOutOf = new WeakMap<OpenProduct['at'], ReadonlySet<string>>();
/**
 * The pack's charts the open Data Product was made without: its own definitions build them, and it doesn't list
 * them. They stay out, or the draft on screen would never be the draft that is stored.
 */
function leftOut({ product, profile, packId }: Pick<State, 'product' | 'profile' | 'packId'>): ReadonlySet<string> {
  if (!product || !profile || product.at.metadata.made.pack.id !== packId) return NONE;
  let out = leftOutOf.get(product.at);
  if (!out) {
    const { metadata: m } = product.at, listed = new Set(m.layout.tiles.map((t) => t.id)), from = packById(packId);
    out = new Set(from.charts(briefFrom(m, from, profile)).map((c) => c.id).filter((id) => !listed.has(id)));
    leftOutOf.set(product.at, out);
  }
  return out;
}

/** The Tiles a Doc shows: its Layout over the charts the pack builds from its Brief. */
const resolveDoc = (doc: Doc): Tile[] => resolveTiles(doc.layout, pack().charts(doc.brief).map((c) => c.id), leftOut(get()));
export const tiles = () => resolveDoc(get().history.present);
/** React hook for the Tiles the dashboard shows. */
export const useTiles = (): Tile[] => {
  const doc = useApp((s) => s.history.present);
  const packId = useApp((s) => s.packId), product = useApp((s) => s.product);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => resolveDoc(doc), [doc, packId, product]);
};
export const pack = (): DomainPack => packById(get().packId);
/** React hook for the Domain pack in use. */
export const usePack = (): DomainPack => packById(useApp((s) => s.packId));
/** Tables user and model SQL may read: the loaded file, what the cleaning query makes of it, and the view built from the Brief. */
export const readableTables = () => [RAW_TABLE, ...(brief().silver ? [SILVER_VIEW] : []), pack().viewName];
export const questions = () => {
  const s = get();
  return pickQuestions(s.history.present.brief, s.mode, new Set(s.skipped));
};

// ---------- Model connection ----------

export async function connectModel(next?: Partial<LlmSettings>) {
  const llm = { ...get().llm, ...next };
  set({ llm, llmStatus: 'checking', llmError: '' });
  saveSettings(llm);
  try {
    const models = await listModels(llm);
    const model = models.includes(llm.model) ? llm.model : models[0] ?? '';
    const updated = { ...llm, model };
    saveSettings(updated);
    set({ llm: updated, llmModels: models, llmStatus: models.length ? 'ok' : 'offline', llmError: models.length ? '' : 'The server has no chat model loaded.' });
  } catch (e) {
    // On first start, look for a local server on the usual ports before giving up.
    const found = !next ? await discover() : null;
    if (found && found !== llm.baseUrl) return connectModel({ baseUrl: found });
    set({ llmStatus: 'offline', llmModels: [], llmError: e instanceof Error ? e.message : String(e) });
  }
}

// ---------- Load, profile, draft ----------

type From = Pick<Pulled, 'from'> & Origin;
export async function loadDataset(file: File | { name: string; url: string }, packId?: string, from: From = { from: 'file' }) {
  await loadWith(file.name, `Reading ${file.name} in your browser…`, from, () => loadFile(file), undefined, packId);
}
/** A link as it may be kept: what follows a ? or # can be a key, and what is before an @ a password. */
export const plainAddress = (link: string) => link.trim().replace(/[?#].*$/, '').replace(/\/\/[^/]*@/, '//').slice(0, 2000);

/**
 * Load rows into the engine with `read`, then profile them and keep the Brief or draft a new one. `totalRows`: how
 * many rows the data has where it came from, when `read` takes only the first ones, or a function that says so once
 * `read` is done. `made`: it is made of the sources that are open, which stay.
 */
async function loadWith(fileName: string, progress: string, from: From, read: () => Promise<string[]>, totalRows?: number | (() => number | undefined), packId?: string, made?: Made) {
  const { profile: prev, fileName: prevName, product } = get();
  set({ phase: 'loading', error: null, progress, datasetChoice: null });
  try {
    useLoaded();
    set({ liveSql: '' });
    const quarters = await read();
    set({ progress: 'Profiling columns…' });
    const counted = await runProfile(fileName, quarters);
    const total = typeof totalRows === 'function' ? totalRows() : totalRows;
    const personal = new Set(made?.personal);
    const profile = { ...counted, ...(total && total > counted.rows ? { totalRows: total } : {}), ...(personal.size ? { columns: counted.columns.map((c) => (personal.has(c.name) ? { ...c, personal: true as const } : c)) } : {}) };
    const sameShape = prev && !product && prev.columns.every((c) => profile.columns.some((p) => p.name === c.name));
    set({ profile, fileName, openedShare: null, ...(made?.sources.repair ? {} : { product: null, reviewed: [] }), choosing: false, buildHome: false, pulled: { ...from, at: made?.at ?? new Date().toISOString(), ...(profile.totalRows ? { totalRows: profile.totalRows } : {}) }, ...ONE_SOURCE, ...made?.sources });
    if (!made && !isLive()) await dropSources().catch(() => {});
    if (!made?.sources.repair && await restoreInto?.(profile)) return;

    if ((sameShape || made?.sources.repair) && brief().order.length) {
      // New version of the same data: keep the Brief, recheck what was confirmed.
      dispatch({ type: 'dataChanged', fingerprint: profile.fingerprint });
      note(`${made?.said ?? 'Loaded a new version of the data'} (${rowsLoaded(profile)}). Fields you confirmed are marked for rechecking.`);
      await refresh(true);
      set({ phase: 'ready' });
      return;
    }

    await startBrief(profile, packId, made && !product ? { brief: brief(), filters: get().history.present.layout.filters } : undefined);
  } catch (e) {
    // A Loaded dataset is still in the browser's tables when a Live one fails to open, so it comes back. A Live one
    // that was open is gone: its views were the next one's.
    if (isLive()) useLoaded();
    const back = prev && !prev.live;
    set({
      phase: back ? 'ready' : 'empty', liveSql: '', ...(back ? { profile: prev, fileName: prevName } : { profile: null, fileName: '' }),
      error: e instanceof Error ? e.message : String(e),
    });
  }
}

/** Data made of sources that are open: what is known of it besides its rows. */
interface Made { /** With `repair`, the open draft stays open over its new rows. */ sources: Pick<State, 'sources' | 'combined'> & Partial<Pick<State, 'repair'>>; /** The columns that may say who someone is. */ personal: string[]; /** When the oldest of its rows were read. */ at: string; said: string }
/** Puts what the sources make, or one of them, in place of what the charts read. The dashboard stays when every column it had is still there. */
export const loadMade = (name: string, progress: string, from: From, read: () => Promise<void>, made: Made, totalRows?: number) => loadWith(name, progress, from, async () => { await read(); return []; }, totalRows, undefined, made);

/** Set by app/autosave.ts: puts saved work back over a file that was opened again. True when it did. */
let restoreInto: ((profile: DatasetProfile) => Promise<boolean>) | null = null;
export const onLoaded = (fn: typeof restoreInto) => { restoreInto = fn; };

/** What saved work holds besides the data. */
export type SavedState = Pick<State, 'history' | 'packId' | 'mode' | 'skipped' | 'chat' | 'answers' | 'sqlText' | 'workspace' | 'buildPanel'> & Partial<Pick<State, 'pulled' | 'sources' | 'combined'>>;

/** Put saved work back over the data that is loaded now, and work out everything that is read from the data again. */
export async function resume(fileName: string, profile: DatasetProfile, saved: SavedState, savedFrom: string) {
  drafts++;
  const p = packById(saved.packId);
  set({ ...saved, ...goTo({ ...startPlace(), buildPanel: saved.buildPanel }, saved.workspace === 'build' && !seesBuild(myRole()) ? 'explore' : saved.workspace), pulled: saved.pulled ?? null, sources: saved.sources ?? [], combined: saved.combined ?? null, profile, fileName, packId: p.id, openedShare: null, product: null, reviewed: [], choosing: false, buildHome: false, error: null, keptRows: null, tileRows: {}, tileData: {}, tileFacts: {}, highlights: {}, overalls: {}, checks: [], sqlRun: null, ...NOTHING_SELECTED, views: { shown: '', tiles: {} } });
  // The same columns with other rows: what was confirmed is marked for rechecking.
  if (profile.fingerprint !== savedFrom) dispatch({ type: 'dataChanged', fingerprint: profile.fingerprint });
  await applyBrief(true);
  await syncViews();
  set((s) => ({ phase: 'ready', built: true, measuring: true, viewVersion: s.viewVersion + 1 }));
  await Promise.all([runChecks(), measureTiles(), resolveHighlights(), resolveOveralls(), syncTileData(true)]);
}

/** "1,000 rows", or "the first 1,000,000 of 16,558,052 rows" when only some were loaded. */
export const rowsLoaded = (p: Pick<DatasetProfile, 'rows' | 'totalRows'>) =>
  p.totalRows ? `the first ${p.rows.toLocaleString('en-US')} of ${p.totalRows.toLocaleString('en-US')} rows` : `${p.rows.toLocaleString('en-US')} rows`;

/** The parts of the Hugging Face dataset a link leads to, or null for any other link. `ask`: there is a choice to make, with several parts and none named, or more rows than load at once. */
export async function partsBehind(text: string, part?: string): Promise<{ choice: DatasetChoice; ask: boolean } | null> {
  const dataset = datasetOf(text);
  if (!dataset) return null;
  const parts = await readParts(dataset.repo, (url, init) => fetch(url, init)), choice = { repo: dataset.repo, parts, part: chosenPart(parts, { ...dataset, part }).id };
  const several = !part && !dataset.config && !dataset.split && parts.length > 1;
  return { choice, ask: several || (parts.find((p) => p.id === choice.part)?.rows ?? 0) > DEFAULT_ROW_CAP };
}

/**
 * Load the data behind a link a person pasted. Only the website that holds it is contacted. A Hugging Face dataset
 * page with several parts waits for the person to pick one, unless `part` says which or `pick` is false.
 */
export async function loadLink(text: string, opts: { part?: string; pick?: boolean } = {}) {
  const prev = get().profile;
  set({ phase: 'loading', error: null, progress: 'Finding the file…', link: text, datasetChoice: null });
  const failed = (e: unknown) => set({ phase: prev ? 'ready' : 'empty', error: e instanceof Error ? e.message : String(e) });
  const dataset = datasetOf(text);
  if (dataset) {
    let choice: DatasetChoice, ask: boolean;
    try {
      set({ progress: `Finding the parts of ${dataset.repo} on Hugging Face…` });
      ({ choice, ask } = (await partsBehind(text, opts.part))!);
    } catch (e) {
      return failed(e);
    }
    if (opts.pick !== false && ask) return set({ phase: prev ? 'ready' : 'empty', choosing: !!prev, datasetChoice: choice });
    return openDatasetPart(choice);
  }
  let file: File;
  try {
    file = await download(resolveLink(text), (progress) => set({ progress }));
  } catch (e) {
    return failed(e);
  }
  await loadDataset(file, undefined, { from: 'link', address: plainAddress(text) });
}

/** Open one part of a Hugging Face dataset: its first `limit` rows. */
export async function openDatasetPart(choice: DatasetChoice, limit = DEFAULT_ROW_CAP) {
  const part = choice.parts.find((p) => p.id === choice.part) ?? choice.parts[0];
  const name = `${choice.repo} (${part.id})`;
  const cap = Math.max(1, Math.floor(limit));
  await loadWith(name, `Reading ${name} from Hugging Face…`, { from: 'link', address: `https://huggingface.co/datasets/${choice.repo}` }, () => loadParquetLinks(name, part.urls, cap, (progress) => set({ progress })), part.rows || undefined);
}

/**
 * Copy at most `limit` rows of a query from the ClickHouse Connection into the browser, as a Loaded dataset. When the
 * copy is cut short by `limit`, ClickHouse counts every row, so the dashboard can say it shows only the first.
 */
export async function copyFromClickHouse(sql: string, limit = DEFAULT_COPY_ROWS) {
  const cap = Math.max(1, Math.floor(limit));
  let total: number | undefined;
  await loadWith(copyName(sql.trim()), 'Asking ClickHouse for the rows…', { from: 'clickhouse', address: useConnection.getState().address?.url, query: queryBody(sql) }, async () => {
    const copy = await startCopy(sql, cap);
    const quarters = await loadArrowStream(copy.name, copy.stream, (progress) => set({ progress: progress.replace(/^Reading/, 'Copying') }));
    const [{ n }] = await query(`SELECT count(*)::INTEGER AS n FROM ${RAW_TABLE}`, 'Count the copied rows');
    if (Number(n) >= cap) total = await copy.countAll().catch(() => undefined);
    return quarters;
  }, () => total);
}

/**
 * Open a query of the ClickHouse Connection as a Live dataset: nothing is copied, and every chart, KPI and answer
 * runs as a query on the server, read-only. What needs DuckDB (sharing the data, the SQL guard) is not offered.
 */
export async function openLive(sql: string) {
  const body = queryBody(sql);
  await loadWith(copyName(body), 'Asking ClickHouse about the query…', { from: 'clickhouse', address: useConnection.getState().address?.url, query: body }, async () => {
    useLive(await liveBody(body));
    set({ liveSql: body });
    return [];
  });
}

export const cancelDatasetChoice = () => set({ datasetChoice: null });

/**
 * Open a dashboard that comes with its data, in place of what is open. `fetchIt` gets both, and nothing in it is trusted.
 * What was open before stays when that fails.
 */
async function openCopy(what: string, progress: string, fetchIt: () => Promise<{ data: Blob; columns: SharedColumn[]; packId: string; show: (p: DomainPack, profile: DatasetProfile) => Doc; fileName: string; totalRows?: number; state: Partial<State>; go: WorkspaceId; said?: (profile: DatasetProfile) => string }>) {
  const prev = get().profile;
  let replaced = false;
  set({ phase: 'loading', error: null, progress });
  try {
    const { data, columns, packId, show, fileName, totalRows, state, go, said } = await fetchIt();
    const p = packById(packId);
    set({ progress: 'Reading the data in your browser…' });
    replaced = true;
    drafts++; // A draft still being written is about the file that was open before.
    useLoaded();
    set({ liveSql: '' });
    await loadShared(data, columns);
    await dropSources().catch(() => {});
    const profile = { ...await runProfile(fileName), ...(totalRows ? { totalRows } : {}) }, doc = show(p, profile);
    set({
      ...goTo(get(), go), // First: it gives back all it was given.
      openedShare: null, product: null, reviewed: [], pulled: null, ...ONE_SOURCE, ...state, choosing: false, buildHome: false, profile, fileName, packId: p.id, history: { present: doc, past: [] },
      built: false, skipped: [], keptRows: null, tileRows: {}, tileData: {}, tileFacts: {}, answers: {}, chat: [], checks: [], sqlRun: null, selection: null, ...NOTHING_SELECTED,
      sqlText: p.sqlExamples(doc.brief)[0]?.sql ?? `SELECT *\nFROM ${quoteIdent(p.viewName)}\nLIMIT 20`,
    });
    // Its numbers would be others without it, so it doesn't open when the cleaning query can't run.
    await clean(doc.brief.silver, true).catch((e: Error) => { throw new Error(`Its cleaning query can't run. ${e.message}`); });
    await applyView(p.viewName, p.compileSelect(doc.brief));
    await syncViews();
    const built = build();
    if (said) note(said(profile));
    await Promise.all([built, syncTileData(true)]);
    await computeImpacts();
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    if (prev && !replaced) {
      // What was open before is untouched: go back to it and say why.
      set({ phase: 'ready', historyOpen: true });
      note(`${what} couldn't be opened. ${error}`);
    } else {
      set({ phase: 'empty', profile: null, fileName: '', openedShare: null, product: null, reviewed: [], ...ONE_SOURCE, error });
    }
  }
}

/** Open a dashboard someone shared (see core/share). */
export const openShared = (fetchIt: () => Promise<{ title: string; fileName: string; doc: unknown; data: Blob }>) => openCopy('The link', 'Opening the shared dashboard…', async () => {
  const { title, fileName, doc, data } = await fetchIt(), share = readShare(doc, PACKS.map((p) => p.id));
  return {
    data, columns: share.columns, packId: share.pack, fileName, go: 'explore', state: { openedShare: title, pulled: { from: 'share', at: new Date().toISOString() } },
    show: (p, profile) => { const b = briefFrom(share, p, profile); return { brief: b, layout: withNewScales(share.layout, p.charts(b), b, profile) }; },
    said: (profile) => `Opened "${title}", shared with you: ${profile.rows.toLocaleString()} rows. What you change here stays on your screen.`,
  };
});

/** Open a draft in Build or a published version in Brief, on its own snapshot. The stores checked the file (core/stores.ts). */
export const openProduct = (title: string, fetchIt: () => Promise<{ product: OpenProduct; data: Uint8Array; /** Where to look at it first, when not where its kind usually opens. */ go?: WorkspaceId }>) => openCopy(`"${title}"`, `Opening ${title}…`, async () => {
  const { product, data, go } = await fetchIt(), { metadata: m, origin } = product.at, [{ name, columns, pulled }] = m.datasets;
  compilerFor(m.made, PACKS); // Never the nearest pack or compiler: other SQL could give other numbers.
  return {
    data: new Blob([data as Uint8Array<ArrayBuffer>]), columns, packId: m.made.pack.id, fileName: name, totalRows: pulled?.totalRows, go: go ?? (product.kind === 'draft' ? 'build' : 'brief'),
    state: { product, reviewed: m.questions, pulled: pulled ? { ...pulled, ...origin } : null },
    show: (p, profile) => ({ brief: briefFrom(m, p, profile), layout: layoutOfMetadata(m) }),
  };
});

/** Nothing open, as at the start. */
export function closeData() {
  drafts++;
  useLoaded();
  set((s) => ({ ...goTo(s, 'explore'), phase: 'empty', error: null, profile: null, fileName: '', openedShare: null, product: null, reviewed: [], pulled: null, ...ONE_SOURCE, liveSql: '', built: false, buildHome: false, history: { present: { brief: emptyBrief(), layout: emptyLayout() }, past: [] }, answers: {}, chat: [], checks: [], ...NOTHING_SELECTED }));
}

/** Counts the drafts started, so what a background step finds out about an earlier one is dropped. */
let drafts = 0;

/**
 * Pick a Domain pack, draft the Brief and show the dashboard. A connected model decides which column fills each
 * role, and the charts wait for it; the column-name rules draft it only when no model is connected or the model
 * fails. What takes longer comes after, beside the charts: how much each question matters.
 */
async function startBrief(profile: DatasetProfile, packId?: string, was?: { brief: BriefDoc; filters?: Filter[] }) {
  const mine = ++drafts;
  const chosen = packId ? packById(packId) : pickPack(profile);
  set({ packId: chosen.id, progress: 'Choosing charts…', built: false, skipped: [], keptRows: null, tileRows: {}, tileData: {}, tileFacts: {}, answers: {}, chat: [], checks: [], sqlRun: null, ...NOTHING_SELECTED, highlights: {}, overalls: {} });
  logEvent({ kind: 'app', source: 'Pick Domain pack', title: `Domain pack: ${chosen.label}`, status: 'ok', response: { pack: chosen.id, fit: chosen.fit(profile) } });
  const rules = chosen.draftFields(profile);
  const byModel = (await modelReady()) ? await draftWithModel(chosen, profile, rules) : null;
  if (mine !== drafts) return;
  const fields = byModel ?? rules;
  set({ history: { present: { brief: reduceBrief(emptyBrief(), { type: 'draft', fields }), layout: emptyLayout() }, past: [] }, views: { shown: '', tiles: {} } });
  logDraft(byModel ? 'Model' : 'Rule', fields);
  await applyBrief(true);
  // The same rows made another way: what they were narrowed to still holds, for every column that is still there.
  const kept = was?.filters && keptFilters(was.filters, was.brief);
  if (kept?.length) set((s) => ({ history: { ...s.history, present: { ...s.history.present, layout: { ...s.history.present.layout, filters: kept } } } }));
  const example = chosen.sqlExamples(brief())[0];
  set({ sqlText: example?.sql ?? `SELECT *\nFROM ${quoteIdent(chosen.viewName)}\nLIMIT 20` });
  // New data opens on its dashboard, or in Brief for someone who was there.
  set((s) => goTo(s, s.workspace === 'brief' ? 'brief' : 'explore'));
  const built = build();
  const by = byModel ? `${get().llm.model} drafted the Brief from your columns` : 'drafted the Brief from column names, since no model is connected';
  note(`I profiled ${rowsLoaded(profile)} and ${profile.columns.length} columns, used the ${chosen.label} Domain pack, and ${by}. Everything is assumed until you confirm it.`);
  await built;
  if (mine === drafts) await computeImpacts();
}

/** Filters set over another Brief, as they are written over this one. One whose column is gone, or that no longer fits it, is left out. */
function keptFilters(filters: readonly Filter[], was: BriefDoc): Filter[] {
  const now = brief(), as = filters.flatMap((f): Filter[] => {
    try {
      const column = filterColumn(f, was), b = 'role' in f ? now.fields[f.role] : undefined;
      if ('field' in f || b?.value === column) return [f];
      const { role: _, ...rest } = f;
      return [{ ...rest, field: column }];
    } catch { return []; }
  });
  return usableFilters(as).fit;
}
/** What the dashboard is filtered by now: the columns, by the names people say. */
export const filteredBy = (): { column: string; label: string }[] => usableFilters(get().history.present.layout.filters).fit.map((f) => { const column = filterColumn(f, brief()); return { column, label: columnLabel(brief(), column) }; });

const logDraft = (source: 'Rule' | 'Model', fields: BriefField[]) => logEvent({
  kind: 'brief', source, status: 'ok',
  title: `draft: ${fields.length} fields drafted`,
  request: { type: 'draft' },
  response: { changed: fields.map((f) => ({ id: f.id, from: null, to: { value: f.value, status: f.value == null ? 'open' : 'assumed' } })) },
});

/** Whether a model can draft the Brief. A file opened while the first look for a model is still going waits for it, a few seconds at most. */
function modelReady(): Promise<boolean> {
  if (get().llmStatus !== 'checking') return Promise.resolve(get().llmStatus === 'ok');
  return new Promise((resolve) => {
    const done = (ok: boolean) => { clearTimeout(timer); stop(); resolve(ok); };
    const timer = setTimeout(() => done(false), 8000);
    const stop = useApp.subscribe((s) => { if (s.llmStatus !== 'checking') done(s.llmStatus === 'ok'); });
  });
}

/** The model reads the columns before the charts are drawn. If it fails, the column-name rules draft the Brief instead, and a note says why. */
async function draftWithModel(chosen: DomainPack, profile: DatasetProfile, rules: BriefField[]): Promise<BriefField[] | null> {
  const { llm } = get();
  set({ progress: `${llm.model} is reading your columns…` });
  try {
    return await draftBriefWithModel(llm, chosen, profile, rules);
  } catch (e) {
    const { plain, why } = modelProblem(e);
    note(`The model could not draft the Brief, so it was drafted from column names. ${plain ?? why}`);
    return null;
  }
}

/** Which run of `computeImpacts` is the latest: an older one stops, since the Brief it read is gone. */
let weighings = 0;

/** For each question, run the headline number under every option. A Tool: no model. */
export async function computeImpacts() {
  const mine = ++weighings;
  const b = brief();
  const p = pack();
  set({ weighing: true });
  for (const id of b.order) {
    const f = b.fields[id];
    if (!f.affectsNumbers || f.options.length < 2 || f.kind === 'role') continue;
    const { metric, sql, unit } = p.impactMetric(id);
    const values: Record<string, number> = {};
    for (const o of f.options) {
      const variant = reduceBrief(b, { type: 'set', id, value: o.id, by: 'rule' });
      try {
        if (mine !== weighings) return;
        const [r] = await query(`WITH ${quoteIdent(p.viewName)} AS (${p.compileSelect(variant)}) ${sql}`, `Evidence: ${f.label} = ${o.label}`);
        values[o.id] = Number(r?.v ?? NaN);
      } catch {
        values[o.id] = NaN;
      }
    }
    const nums = Object.values(values).filter(Number.isFinite);
    const spread = nums.length ? Math.max(...nums) - Math.min(...nums) : 0;
    if (mine !== weighings) return;
    dispatch({ type: 'impact', id, impact: { metric, unit, values, spread } });
  }
  set({ weighing: false });
}

// ---------- Brief edits ----------

/** The only writer of the Brief and the Layout. Returns the Doc before and after. */
function commit(edits: Edit[] | 'undo'): { before: Doc; after: Doc } {
  const before = get().history.present;
  set((s) => ({ history: withHistory(s.history, edits, resolveDoc) }));
  const after = get().history.present;
  if (recorder && edits !== 'undo' && after !== before) recorder.push(...edits.filter((e) => !(e.on === 'brief' && e.action.type === 'impact')));
  const briefAction = edits === 'undo' ? { type: 'undo' as const } : edits.find((e) => e.on === 'brief')?.action;
  if (briefAction && briefAction.type !== 'impact') logBriefChange(briefAction, before, after);
  return { before, after };
}

function logBriefChange(action: BriefAction | { type: 'undo' }, beforeDoc: Doc, afterDoc: Doc) {
  const before = beforeDoc.brief;
  const after = afterDoc.brief;
  const changed = after.order.filter((id) => before.fields[id]?.value !== after.fields[id].value || before.fields[id]?.status !== after.fields[id].status);
  if (action.type === 'undo' && changed.length === 0) return;
  logEvent({
    kind: 'brief', source: 'by' in action ? (action.by === 'user' ? 'You' : action.by === 'model' ? 'Model' : 'Rule') : action.type === 'undo' ? 'You' : 'Tool',
    title: action.type === 'groupings' ? `groupings: ${action.groupings.length} saved` : `${action.type}${'id' in action ? ` ${action.id}` : ''}: ${changed.length} field${changed.length === 1 ? '' : 's'} changed`,
    status: 'ok', request: action,
    response: { changed: changed.map((id) => ({ id, from: before.fields[id] ? { value: before.fields[id].value, status: before.fields[id].status } : null, to: { value: after.fields[id].value, status: after.fields[id].status } })) },
  });
}

/**
 * Run several actions as one undo step: whatever they change, one Undo returns to the state before.
 * Used when one prompt makes several changes.
 */
export async function inOneStep<T>(fn: () => Promise<T>): Promise<T> {
  const start = get().history;
  try {
    return await fn();
  } finally {
    const now = get().history;
    if (now.present !== start.present) set({ history: { present: now.present, past: [...start.past, start.present].slice(-50) } });
  }
}

export const historyNow = () => get().history;

/**
 * Turn everything changed since `start` into one undo step, as `inOneStep` does for something that is over at once.
 * Does nothing if it was all taken back, or if the history is another one by now.
 */
export function asOneStep(start: DocHistory) {
  const { past, present } = get().history;
  const at = past.indexOf(start.present);
  if (at >= 0 && at < past.length - 1) set({ history: { present, past: past.slice(0, at + 1) } });
}

let recorder: Edit[] | null = null;
/** Run something and return the Edits it committed (impact numbers left out), e.g. one Tool call in a model run. */
export async function recordEdits<T>(fn: () => Promise<T>): Promise<{ result: T; edits: Edit[] }> {
  const outer = recorder;
  const mine: Edit[] = [];
  recorder = mine;
  try {
    const result = await fn();
    return { result, edits: mine };
  } finally {
    outer?.push(...mine);
    recorder = outer;
  }
}

/**
 * Apply Edits a person approved, as one undo step. Approving is the person's own action, so a
 * Brief value the model set becomes confirmed, as if they had chosen it themselves.
 */
export async function approveEdits(edits: Edit[]) {
  const fingerprint = get().profile?.fingerprint;
  const asUser = edits.map((e): Edit => (e.on === 'brief' && e.action.type === 'set' ? { on: 'brief', action: { ...e.action, by: 'user', fingerprint } } : e.on === 'layout' ? { on: 'layout', op: accepted(e.op) } : e));
  const { before, after } = commit(asUser);
  if (changesView(before.brief, after.brief)) await refresh();
  else await relayout();
}

/** The same change without "Suggested" on its words: the person who approves it accepts them. */
function accepted(op: LayoutOp): LayoutOp {
  const plain = <T extends object>(x: T): T => { const { suggested: _, rows: _rows, ...rest } = x as T & { suggested?: true; rows?: string }; return rest as T; };
  if (op.type === 'takeaway' && op.takeaway) return { ...op, takeaway: plain(op.takeaway) };
  if (op.type === 'header' && op.header.takeaway) return { ...op, header: { ...op.header, takeaway: plain(op.header.takeaway) } };
  if (op.type === 'block') return { ...op, source: plain(op.source) };
  if (op.type === 'add' && isBlock(op.tile)) return { ...op, tile: { ...op.tile, source: plain(op.tile.source) } };
  return op;
}

/** The headline number for a Brief field, under the current Brief and with one change. A Tool: no model. */
export async function headlineFor(action: BriefAction): Promise<{ metric: string; unit: string; before: number; after: number } | null> {
  if (action.type !== 'set') return null;
  const p = pack();
  const b = brief();
  const { metric, sql, unit } = p.impactMetric(action.id);
  const at = async (variant: typeof b) => {
    const [r] = await query(`WITH ${quoteIdent(p.viewName)} AS (${p.compileSelect(variant)}) ${sql}`, `Proposal: ${metric}`);
    return Number(r?.v ?? NaN);
  };
  try {
    return { metric, unit, before: await at(b), after: await at(reduceBrief(b, { ...action, by: 'rule' })) };
  } catch {
    return null;
  }
}

/** Put back an earlier history: a run's changes become a Proposal instead of staying applied. */
export async function resetHistory(h: DocHistory) {
  const briefChanged = changesView(h.present.brief, get().history.present.brief);
  set({ history: h });
  if (briefChanged) await refresh();
  else await relayout();
}

/** Apply a proposed Doc as one undo step. */
export async function applyDoc(doc: Doc) {
  const now = get().history;
  const briefChanged = changesView(doc.brief, now.present.brief);
  set({ history: { present: doc, past: [...now.past, now.present].slice(-50) } });
  if (briefChanged) await refresh();
  else await relayout();
}

/** Puts back what someone changed in the open draft. Undo goes back to the draft as it is stored. */
export async function bringBack(doc: Doc, reviewed: MetaQuestion[]) {
  set({ reviewed });
  if (JSON.stringify(doc) !== JSON.stringify(get().history.present)) await applyDoc(doc);
}

export const dispatch = (action: BriefAction) => commit([{ on: 'brief', action }]);

/** Change the Layout. Several ops are one undo step. */
export async function editLayout(...ops: LayoutOp[]) {
  commit(ops.map((op) => ({ on: 'layout' as const, op })));
  // A chart that now shows something else needs its Tile facts measured again, for readable defaults.
  await relayout();
}

/**
 * What the charts read: the cleaning query's rows when there is one, and the definitions on them. On new data that query
 * may not run any more. Then it is left out, and the conversation says so.
 */
async function applyBrief(newData = false) {
  try {
    if (brief().silver) await clean(brief().silver, newData);
  } catch (e) {
    dispatch({ type: 'silver', sql: null, by: 'user' });
    note(`The cleaning query was left out, because it can't run on this data. ${(e as Error).message}`);
  }
  await applyView(pack().viewName, pack().compileSelect(brief()));
  // Only once nothing reads it.
  if (!brief().silver) await clean(undefined, newData);
}

/** Put a cleaning query between the file and the definitions, or take it away. Nothing changes when it can't be used. */
export async function setSilver(sql: string | null) {
  const next = sql?.trim().replace(/;\s*$/, '') || null, was = brief().silver;
  if ((next ?? undefined) === was) return;
  if (get().product?.kind === 'published') throw new Error("A published version doesn't change. Start the next version first.");
  if (next && next.length > MAX_SILVER) throw new Error(`A cleaning query can be ${MAX_SILVER.toLocaleString('en-US')} characters long.`);
  if (next) await clean(next);
  dispatch({ type: 'silver', sql: next, by: 'user' });
  await refresh();
}

/** Any change to the Brief rebuilds the view, then everything that reads it. */
export async function refresh(newData = false) {
  await applyBrief(newData);
  await syncViews();
  set((s) => ({ viewVersion: s.viewVersion + 1 }));
  if (get().built) await Promise.all([runChecks(), measureTiles(), resolveHighlights(), resolveOveralls()]);
  await syncTileData(true);
  await computeImpacts();
}

/** A person's choice confirms the field; the model's stays assumed. */
export async function setField(id: string, value: string, by: Source = 'user') {
  dispatch({ type: 'set', id, value, by, fingerprint: by === 'user' ? get().profile?.fingerprint : undefined });
  await refresh();
}

export async function confirmField(id: string) {
  dispatch({ type: 'confirm', id, by: 'user', fingerprint: get().profile?.fingerprint ?? '' });
}

/**
 * Which chat message made each Doc: the Doc a run or a prompt rule left behind, by identity. When Undo
 * reverts exactly that Doc, the message is marked undone, so neither the person nor the model reads a
 * reverted change as still in place.
 */
const madeBy = new WeakMap<Doc, string>();

/** Credit the change since `start` to a chat message. Call it right after the change, before anything else edits. */
export function creditChange(chatId: string, start: Doc) {
  const now = get().history.present;
  if (now !== start) madeBy.set(now, chatId);
}

/** Undo the last change to the Brief or the Layout. */
export async function undo() {
  const { before, after } = commit('undo');
  const by = before !== after ? madeBy.get(before) : undefined;
  if (by) updateChat(by, { undone: true });
  if (changesView(before.brief, after.brief)) await refresh();
  // Filters, zooms and what charts show may all be back to what they were.
  else await relayout();
}

export const skipQuestion = (id: string) => set((s) => ({ skipped: [...s.skipped, id] }));
export const skipAll = () => set((s) => ({ skipped: [...s.skipped, ...questions().map((q) => q.id)] }));
export const setMode = (mode: QuestionMode) => set({ mode });

// ---------- Build and check ----------

/** Show the dashboard and work out what its charts need. Each chart appears as soon as its own facts are in. */
async function build() {
  set((s) => ({ phase: 'ready', built: true, measuring: true, viewVersion: s.viewVersion + 1 }));
  note('Built the dashboard from the Brief. Running Checks now; results stay "unchecked" until they finish.');
  await Promise.all([runChecks(), measureTiles(), resolveHighlights(), resolveOveralls()]);
  for (const fn of afterBuild.values()) await fn();
}

const afterBuild = new Map<string, () => Promise<void> | void>();
/** Run something once the dashboard is built and its Tiles measured. Keyed, so reloading a module replaces it. */
export const onBuilt = (key: string, fn: () => Promise<void> | void) => void afterBuild.set(key, fn);

/** The view's columns and what kind of thing each is. Fixed rules, from the profile. */
export const fieldTypes = (): Record<string, FieldInfo> => {
  const profile = get().profile;
  return profile ? semanticTypes(profile, pack().derivedColumns, brief()) : {};
};

/**
 * The view a chart reads: its own filtered view, else the dashboard's, else the Brief's. Every reader of
 * chart data asks here, so charts, Tile facts, highlights, overall values and KPIs all see the same rows.
 */
export function viewFor(tileId?: string): string {
  const v = get().views;
  return (tileId && v?.tiles[tileId]) || v?.shown || pack().viewName;
}

/** Which rows a filtered view keeps, as a takeaway remembers them: the hash in its name, or '' for all rows. */
export const writtenFor = (shown: string | undefined): string => (shown ? shown.slice(`${pack().viewName}_f`.length) : '');

/**
 * Create the views the Filters need. A view's name carries a hash of its WHERE clause: Mosaic caches
 * results by SQL text, so different filters need a different name. A filter that no longer fits (a
 * role unset, say) is left out; the filter bar shows why.
 */
async function syncViews() {
  const p = pack();
  const ctx = { brief: brief(), fields: fieldTypes() };
  const make = async (name: string, from: string, where: string) => {
    const sql = `SELECT * FROM ${quoteIdent(from)} ${where}`;
    await addFilteredView(name, sql);
    viewSql.set(name, sql);
    return name;
  };
  const dashWhere = narrowing().where;
  const shown = dashWhere ? await make(`${p.viewName}_f${filterHash(dashWhere)}`, p.viewName, dashWhere) : '';
  const own: Record<string, string> = {};
  const counts: Promise<[string, number] | null>[] = [];
  for (const t of tiles()) {
    if (t.source.kind !== 'brief' && t.source.kind !== 'chart') continue;
    const spec = tileSpec(t);
    // Every zoom in sight is in the dashboard's view already; a hidden chart keeps its own to itself.
    const where = andWhere(usableFilters(spec.filter, ctx).where, spec.look?.hidden ? drillWhere(spec, ctx) : '');
    if (!where) continue;
    const from = shown || p.viewName;
    own[t.id] = await make(`${from}_t${filterHash(where)}`, from, where);
    counts.push(countRows(p.viewName, where, t.id));
  }
  const next = { shown, tiles: own };
  if (JSON.stringify(next) !== JSON.stringify(get().views)) set({ views: next });
  // Not waited for: a change is done when its charts can draw, and a slow count must not hold it up. Only the latest counts.
  const at = ++counting;
  void Promise.all(counts).then((all) => {
    if (at !== counting) return;
    const tileRows = Object.fromEntries(all.filter((c): c is [string, number] => c != null));
    if (JSON.stringify(tileRows) !== JSON.stringify(get().tileRows)) set({ tileRows });
  });
}
let counting = 0;
/** What each filtered view keeps. Its name has a hash of it, so one name is always the same rows. */
const viewSql = new Map<string, string>();
/** The views the charts read now, with their SQL: the definitions first, then the filters on them. */
export const viewsBehind = (): { id: string; sql: string }[] => {
  const v = get().views, named = [...new Set([v?.shown, ...tiles().map((t) => v?.tiles[t.id])])].filter((x): x is string => !!x);
  const { silver } = brief();
  return [...(silver ? [silverStep(silver)] : []), { id: pack().viewName, sql: pack().compileSelect(brief()) }, ...named.flatMap((id) => (viewSql.has(id) ? [{ id, sql: viewSql.get(id)! }] : []))];
};

/** Rows a chart's own filter keeps, counted like keptRows: before the dashboard's filters, which every chart shares. */
const countRows = (view: string, where: string, tileId: string) =>
  query(`SELECT count(*) AS n FROM ${quoteIdent(view)} ${where}`, `Count the rows of ${tileId}`).then(([r]): [string, number] | null => [tileId, Number(r?.n)], () => null);

/** The Filters that still fit the data, and their WHERE clause. One that no longer fits is left out. */
function usableFilters(filters: readonly Filter[] | undefined, ctx = { brief: brief(), fields: fieldTypes() }) {
  const fit = (filters ?? []).filter((f) => {
    try { checkFilter(f, ctx); return true; } catch { return false; }
  });
  return { fit, where: filterWhere(fit, ctx) };
}

/**
 * What narrows the whole dashboard: its filters, and every part a chart is zoomed in on. The one answer to
 * "which rows are we looking at", for the charts, the numbers on top and answers alike. `except`: leave out this chart's zoom.
 */
export function narrowing(except?: string): { where: string; says: string[] } {
  const b = brief();
  const { fit, where } = usableFilters(get().history.present.layout.filters);
  const zooms = zoomsOf(tiles().filter((t) => t.id !== except).map((t) => ({ id: t.id, spec: tileSpec(t) })), { brief: b, fields: fieldTypes() });
  const fields = fieldTypes();
  const says = fit.map((f) => filterSays(f, b, fields));
  return { where: zooms.reduce((w, z) => andWhere(w, z.where), where), says: [...says, ...zooms.map((z) => z.name)] };
}

/** What a question in Brief is narrowed to besides the filters. Brief shows it over the prompt box, with a way to let go. */
export const selectedRows = () => (get().workspace === 'brief' ? get().selection : null);

/**
 * How a question's SQL runs next to a filtered dashboard: it names the Brief's view and reads only the
 * rows the dashboard shows, so the answer matches it. `filtered` is what the answer says about that. `asked`: for a
 * question, which also reads only what is selected; a pinned answer doesn't, as a selection comes and goes.
 */
export function answerScope(sql: string, asked = false): { wrap: (body: string) => string; where: string; filtered?: Answer['filtered'] } {
  const all = narrowing(), picked = asked ? selectedRows() : null;
  const where = andWhere(all.where, picked?.where ?? ''), filters = picked ? [...all.says, picked.words] : all.says;
  const unwrapped = { wrap: (body: string) => body, where: '' };
  if (!where) return unwrapped;
  if (readsAround(sql, RAW_TABLE) || (brief().silver && readsAround(sql, SILVER_VIEW))) return { ...unwrapped, filtered: { applied: false, filters } };
  return { wrap: (body) => scopeSql(body, pack().viewName, where), where, filtered: { applied: true, filters } };
}

/** After the Layout changes: views first, then everything that reads them. */
async function relayout() {
  await syncViews();
  await Promise.all([syncTileData(), measureTiles(true), resolveHighlights(true), resolveOveralls(true)]);
}

/** A chart Tile's full Chart spec: the pack's, with what was changed. Null for SQL and answer tiles. */
export function tileSpec(tile: Tile): ChartSpec {
  const packChart = tile.source.kind === 'brief' ? pack().charts(brief()).find((c) => c.id === (tile.source as { chartId: string }).chartId) : undefined;
  return specOf(tile, packChart);
}

/** What a chart Tile draws once compiled, or null when it can't be drawn. */
export function tileShape(tile: Tile): ChartShape | null {
  if (tile.source.kind !== 'brief' && tile.source.kind !== 'chart') return null;
  const out = compile(tileSpec(tile), { brief: brief(), measures: pack().measures(brief()), fields: fieldTypes(), view: viewFor(tile.id) });
  return out.ok ? out.shape : null;
}

/** Tile facts for every chart Tile, as it is drawn now: one small query each over the Brief's view. A Tool: no model. */
/** The SQL that ranks a category chart's categories by value, largest first. */
export function rankQuery(shape: ChartShape, view: string): string | null {
  if (shape.type !== 'bar-by-category' && shape.type !== 'ranked-bars' && shape.type !== 'dot-plot') return null;
  const dim = shape.type === 'bar-by-category' ? shape.x : shape.y;
  const value = shape.type === 'bar-by-category' ? shape.y : shape.x;
  const cat = typeof dim === 'string' ? quoteIdent(dim) : dim.sql;
  return `SELECT CAST(${cat} AS VARCHAR) AS c, ${value} AS v FROM ${quoteIdent(view)} GROUP BY 1 ORDER BY 2 DESC NULLS LAST`;
}

/** The ranking each highlight was last worked out with: a chart is ranked again only when it changes. */
const rankedWith = new Map<string, string>();

/** Turn "top 1" / "bottom 1" highlights into the categories they pick now. Fixed rules over the data, no model. */
async function resolveHighlights(changedOnly = false) {
  const p = pack();
  // A chart whose rank highlight was removed keeps nothing picked: drop it before working out the rest.
  const ranks = new Set(tiles().filter((t) => { const h = tileShape(t)?.notes?.highlight; return !!(h?.top || h?.bottom); }).map((t) => t.id));
  const stale = Object.keys(get().highlights ?? {}).filter((id) => !ranks.has(id));
  if (stale.length) {
    for (const id of stale) rankedWith.delete(id);
    set((s) => ({ highlights: Object.fromEntries(Object.entries(s.highlights).filter(([id]) => ranks.has(id))) }));
  }
  const todo = tiles().flatMap((t) => {
    const shape = tileShape(t);
    const h = shape?.notes?.highlight;
    if (!shape || !h || (!h.top && !h.bottom)) return [];
    const sql = rankQuery(shape, viewFor(t.id));
    const key = `${sql}|${h.top}|${h.bottom}`;
    if (!sql || (changedOnly && rankedWith.get(t.id) === key)) return [];
    return [{ t, sql, h, key }];
  });
  if (!todo.length) return;
  const picked = await Promise.all(todo.map(async ({ t, sql, h, key }): Promise<[string, string[]]> => {
    try {
      const rows = await query(sql, `Highlight: ${t.id}`);
      rankedWith.set(t.id, key);
      const names = rows.map((r) => String(r.c));
      return [t.id, [...names.slice(0, h.top ?? 0), ...(h.bottom ? names.slice(-h.bottom) : [])]];
    } catch {
      return [t.id, []];
    }
  }));
  set((s) => ({ highlights: { ...s.highlights, ...Object.fromEntries(picked) } }));
}

/** The query each overall value was last worked out with. */
const overallWith = new Map<string, string>();

/** Each chart's overall value, from the data: one row per chart, never from a model. */
async function resolveOveralls(changedOnly = false) {
  const todo = tiles().flatMap((t) => {
    const o = tileShape(t)?.overall;
    if (!o) return [];
    const sql = `SELECT ${o.sql} AS v FROM ${o.view}`;
    return changedOnly && overallWith.get(t.id) === sql ? [] : [{ t, sql }];
  });
  if (!todo.length) return;
  const found = await Promise.all(todo.map(async ({ t, sql }): Promise<[string, number][]> => {
    try {
      const v = Number((await query(sql, `Overall: ${t.id}`))[0]?.v);
      overallWith.set(t.id, sql);
      return Number.isFinite(v) ? [[t.id, v]] : [];
    } catch {
      return [];
    }
  }));
  set((s) => ({ overalls: { ...s.overalls, ...Object.fromEntries(found.flat()) } }));
}

/** The facts query each Tile was last measured with: a Tile is measured again only when it changes. */
const measuredWith = new Map<string, string>();

/** `changedOnly`: measure only Tiles whose shape changed since they were last measured (after a Layout edit). */
async function measureTiles(changedOnly = false) {
  const p = pack();
  const todo = tiles().flatMap((t) => {
    const shape = tileShape(t);
    const sql = shape && factsQuery(shape, viewFor(t.id));
    if (!shape || !sql || (changedOnly && measuredWith.get(t.id) === sql)) return [];
    return [{ t, shape, sql }];
  });
  if (changedOnly && !todo.length) return;
  const entries = await Promise.all(todo.map(async ({ t, shape, sql }): Promise<[string, TileFacts] | null> => {
    try {
      const [row] = await query(sql, `Tile facts: ${t.id}`);
      measuredWith.set(t.id, sql);
      const facts = parseFacts(shape, row ?? {});
      if (get().measuring) set((s) => ({ tileFacts: { ...s.tileFacts, [t.id]: facts } }));
      return [t.id, facts];
    } catch {
      return null;
    }
  }));
  const fresh = Object.fromEntries(entries.filter((e): e is [string, TileFacts] => e != null));
  set((s) => ({ tileFacts: changedOnly ? { ...s.tileFacts, ...fresh } : fresh, measuring: false }));
}

async function countKept() {
  const version = get().viewVersion;
  const kept = await query(`SELECT count(*) AS n FROM ${quoteIdent(pack().viewName)}`, 'Count the rows the charts use').then(([r]) => Number(r?.n), () => null);
  if (version === get().viewVersion) set({ keptRows: kept });
}

export async function runChecks() {
  const specs = checksOf(pack(), brief(), get().profile);
  void countKept();
  set({ checks: specs.map((c) => ({ id: c.id, label: c.label, status: 'unchecked' })) });
  const results: CheckResult[] = [];
  for (const c of specs) {
    try {
      const [row] = await query(c.sql, `Check: ${c.label}`);
      const result = c.evaluate(row ?? {});
      // Without its examples a result still stands.
      const rows = result.status !== 'passed' && c.rows ? await query(`${c.rows.few ?? c.rows.sql}\nLIMIT ${EXAMPLES}`, `Examples: ${c.label}`).catch(() => []) : [];
      const examples = rows.length ? c.rows!.say(rows) : '';
      results.push({ id: c.id, label: c.label, ...result, ...(examples ? { examples } : {}) });
    } catch (e) {
      results.push({ id: c.id, label: c.label, status: 'failed', detail: `The check could not run: ${(e as Error).message}` });
    }
    set({ checks: [...results, ...specs.slice(results.length).map((s) => ({ id: s.id, label: s.label, status: 'unchecked' as const }))] });
  }
}

// ---------- Q&A ----------

/** A model's failure as a person reads it: what to do first, and the exact words behind it. */
export function modelProblem(e: unknown): { says: string; /** Null when nothing plainer can be said. */ plain: string | null; why: string } {
  const why = e instanceof Error ? e.message : String(e), plain = plainProblem(e, { server: get().llm.baseUrl, page: globalThis.location?.origin });
  return { says: plain ?? "The model couldn't finish this.", plain, why };
}

/** Asks a question again whose answer failed. The new answer takes the place of the failed one. */
export async function askAgain(answerId: string) {
  const a = get().answers[answerId], at = get().chat.find((c) => c.kind === 'answer' && c.answerId === answerId);
  if (!a?.retry || !at) return;
  set((s) => ({ chat: s.chat.filter((c) => c !== at), answers: Object.fromEntries(Object.entries(s.answers).filter(([id]) => id !== answerId)) }));
  await ask(a.question, { echo: false });
}

/** `echo: false` when the caller already showed the question in the chat. */
export async function ask(question: string, opts: { noClarify?: boolean; echo?: boolean } = {}) {
  const id = uid();
  const answer: Answer = { id, question, status: 'thinking' };
  const talk = talkHere();
  if (opts.echo !== false) addChat({ kind: 'user', id: uid(), text: question }, talk);
  set((s) => ({ answers: { ...s.answers, [id]: answer } }));
  addChat({ kind: 'answer', id: uid(), answerId: id }, talk);
  const update = (patch: Partial<Answer>) => set((s) => ({ answers: { ...s.answers, [id]: { ...s.answers[id], ...patch } } }));

  if (get().product) return update({ status: 'error', error: 'On a Data Product, ask in the box: this kind of answer is written as SQL.' });
  if (get().llmStatus !== 'ok') {
    update({ status: 'error', error: 'Questions need a model. Connect LM Studio or Ollama in Model settings. Everything else works without one.' });
    return;
  }
  const b = brief();
  const profile = get().profile!, signal = startWork();
  try {
    let plan = await planAnswer(get().llm, pack(), b, profile, question, { ...opts, run: id, signal });
    if (plan.kind === 'clarify' && plan.options?.length) {
      update({ status: 'clarify', plan });
      return;
    }
    let scope = answerScope(plan.sql, true);
    let run = await guardedQuery(plan.sql, readableTables(), `Q&A: ${question}`, 1000, scope.wrap);
    // One repair attempt: small models often fix their own SQL given the error.
    if (!run.ok && !run.blocked) {
      plan = await planAnswer(get().llm, pack(), b, profile, question, { noClarify: true, previousError: { sql: plan.sql, error: run.reason }, run: id, signal });
      scope = answerScope(plan.sql, true);
      run = await guardedQuery(plan.sql, readableTables(), `Q&A (fixed SQL): ${question}`, 1000, scope.wrap);
    }
    if (!run.ok) {
      update({ status: 'error', plan, error: "I couldn't answer that.", why: run.blocked ? `Blocked: ${run.reason}` : `The SQL did not run: ${run.reason}` });
      return;
    }
    update({ ...finishAnswer(plan, b, run), filtered: scope.filtered });
  } catch (e) {
    if (signal.aborted) return update({ status: 'error', error: 'Stopped.' });
    const { says, why } = modelProblem(e);
    update({ status: 'error', error: says, why, retry: true });
  }
}

/** The SQL itself decides which Brief fields an answer rests on, not the model's claim. */
function finishAnswer(plan: AnswerPlan, b: ReturnType<typeof brief>, run: { rows: Row[]; columns: string[] }): Partial<Answer> {
  const p = { ...plan, uses: fieldsUsedBy(plan.sql, b, pack()) };
  const uses = p.uses.filter((u) => b.fields[u] && b.fields[u].kind !== 'role').map((u) => {
    const f = b.fields[u];
    return { id: u, label: f.label, value: f.options.find((o) => o.id === f.value)?.label ?? String(f.value), status: f.status };
  });
  return { status: 'done', plan: p, rows: run.rows, columns: run.columns, uses };
}

/** What the compiler needs to know about the data and the Brief. */
export const compileContext = (view = pack().viewName) => ({ brief: brief(), measures: pack().measures(brief()), fields: fieldTypes(), view });

/** Show the answer to a question as a temporary card in the chat, from its spec, or from SQL where a spec can't say it. Throws if it can't run. */
export async function showAnswer(question: string, title: string, explanation: string, asks: { spec: QuestionChart } | { sql: string; chart: ChartKind }, how: { keptAs?: string; /** Kept out of the conversation. */ quiet?: boolean; talk?: Talk } = {}) {
  const spec: QuestionSpec | undefined = 'spec' in asks ? { question, title, chart: asks.spec, explanation } : undefined;
  const made = spec ? compileQuestion(spec.chart, compileContext(), pack().viewName) : null;
  if (made && !made.ok) throw new Error(made.error);
  const { sql, chart } = 'spec' in asks ? { sql: (made as { sql: string }).sql, chart: answerKind(asks.spec) } : asks;
  const scope = answerScope(sql, true);
  const run = await guardedQuery(sql, readableTables(), `Answer: ${question}`, 1000, scope.wrap);
  if (!run.ok) throw new Error(run.blocked ? `Blocked: ${run.reason}` : `The SQL did not run: ${run.reason}`);
  const id = uid();
  const plan: AnswerPlan = { kind: 'sql', title, sql, chart, uses: [], explanation, clarify_question: '', options: [] };
  const answer = { id, question, ...(spec ? { spec } : {}), ...finishAnswer(plan, brief(), run), filtered: scope.filtered, ...(how.keptAs ? { keptAs: how.keptAs } : {}), ...(get().product ? { brief: brief() } : {}) } as Answer;
  set((s) => ({ answers: { ...s.answers, [id]: answer } }));
  if (!how.quiet) addChat({ kind: 'answer', id: uid(), answerId: id }, how.talk ?? running ?? talkHere());
  return { answer: id, rows: run.rows.length, columns: run.columns, ...(scope.filtered ? { filtered: scope.filtered } : {}) };
}

export async function pinAnswer(answerId: string) {
  const a = get().answers[answerId];
  if (!a?.plan || !a.rows) return;
  if (a.forecast) throw new Error("A prediction can't be pinned yet.");
  const id = answerTileId(answerId);
  if (a.spec) return editLayout({ type: 'add', tile: questionTile(id, a.spec) });
  // Shown at once; fetched again when the dashboard's filters aren't the ones these rows were read under.
  const same = JSON.stringify(answerScope(a.plan.sql).filtered) === JSON.stringify(a.filtered);
  set((s) => ({ tileData: { ...s.tileData, [id]: { rows: a.rows!, columns: a.columns!, sql: a.plan!.sql, where: same ? answerScope(a.plan!.sql).where : undefined } } }));
  await editLayout({
    type: 'add',
    tile: { id, source: { kind: 'answer', sql: a.plan.sql, question: a.question, uses: a.plan.uses ?? [] }, patch: { title: a.plan.title || a.question, mark: a.plan.chart } },
  });
}

/** Add a chart of what one SELECT returns, for a number no spec can say. It follows the dashboard's filters, as an answer does. Returns its id. */
export async function addSqlChart(title: string, sql: string, chart: ChartKind): Promise<{ id: string; rows: number }> {
  const scope = answerScope(sql), run = await guardedQuery(sql, readableTables(), `Chart: ${title}`, 1000, scope.wrap);
  if (!run.ok) throw new Error(run.blocked ? `Blocked: ${run.reason}` : `The SQL did not run: ${run.reason}`);
  const drawn = run.columns.some((c) => run.rows.some((r) => typeof r[c] === 'number'));
  if (!run.rows.length) throw new Error('The SQL returned no rows, so there is nothing to draw.');
  if ((chart === 'bar' || chart === 'line') && (run.columns.length < 2 || !drawn)) throw new Error(`A ${chart} chart needs two columns from the SQL: first what to group by, then the number.`);
  const id = `chart_${uid()}`;
  set((s) => ({ tileData: { ...s.tileData, [id]: { rows: run.rows, columns: run.columns, sql, where: scope.where } } }));
  await editLayout({ type: 'add', tile: { id, source: { kind: 'answer', sql, question: title, uses: fieldsUsedBy(sql, brief(), pack()) }, patch: { title, mark: chart } } });
  return { id, rows: run.rows.length };
}

/** Show a prediction as a card in the chat. `sql` is what read the past values. */
export function showForecast(question: string, { title, sql, explanation, forecast, filtered }: { title: string; sql: string; explanation: string; forecast: Forecast; filtered?: Answer['filtered'] }): string {
  const id = uid();
  const plan: AnswerPlan = { kind: 'sql', title, sql, chart: 'line', uses: [], explanation, clarify_question: '', options: [] };
  const answer = { id, question, ...finishAnswer(plan, brief(), { rows: [], columns: [] }), filtered, forecast } as Answer;
  set((s) => ({ answers: { ...s.answers, [id]: answer } }));
  addChat({ kind: 'answer', id: uid(), answerId: id }, running ?? talkHere());
  return id;
}

// ---------- SQL explorer ----------

export async function runSql(sql = get().sqlText) {
  // The sources can be looked at here. Nothing else reads them, so a chart always has the rows it was made with.
  const r = await guardedQuery(sql, [...readableTables(), ...get().sources.map((x) => sourceTable(x.id))], 'SQL explorer');
  set({ sqlRun: { ...r, sql } as SqlRun });
}

export async function pinSql(title: string) {
  const r = get().sqlRun;
  if (!r?.ok) return;
  const { sources } = get(), read = sources.find((x) => new RegExp(`\\b${sourceTable(x.id)}\\b`, 'i').test(r.sql));
  if (read) throw new Error(`This query reads ${read.name} on its own, and a chart on the dashboard reads the open data. Combine it first, or read ${RAW_TABLE}.`);
  const chart: ChartKind = r.columns.length >= 2 && r.rows.length > 1 ? 'bar' : r.rows.length === 1 && r.columns.length === 1 ? 'number' : 'table';
  const id = `sql_${uid()}`;
  set((s) => ({ tileData: { ...s.tileData, [id]: { rows: r.rows, columns: r.columns, sql: r.sql } } }));
  await editLayout({ type: 'add', tile: { id, source: { kind: 'sql', sql: r.sql }, patch: { title, mark: chart } } });
}

export const removeTile = (id: string) => editLayout({ type: 'remove', tile: id });
export const setTilePatch = (id: string, patch: ChartPatch) => {
  const t = tiles().find((x) => x.id === id);
  if (!t) return editLayout({ type: 'spec', tile: id, patch });
  const fits = fitScales(tileSpec(t), patch);
  return editLayout({ type: 'spec', tile: id, patch: endsZoom(tileSpec(t), patch) ? { ...fits, drill: null } : fits });
};
/** Add a chart made from a Chart spec, after the last Tile. Returns its id. */
export async function addChart(spec: ChartPatch): Promise<string> {
  const id = `chart_${uid()}`;
  await editLayout({ type: 'add', tile: { id, source: { kind: 'chart' }, patch: spec } });
  return id;
}

/** Put a block of words on the grid, in front of a Tile or last. Returns its id. */
export async function addBlock(source: BlockSource, width: number, before?: string): Promise<string> {
  const id = `block_${uid()}`;
  await editLayout({ type: 'add', tile: { id, source, patch: { look: { width } } }, before });
  return id;
}

export const resetTile = (id: string) => editLayout({ type: 'reset', tile: id });
export const dismissSuggestion = (id: string, suggestion: string) => editLayout({ type: 'dismiss', tile: id, suggestion });
export const moveTile = (id: string, to: number) => editLayout({ type: 'move', tile: id, to });

/** The query behind a Tile, to read: its own, or for a chart what its spec compiles to, every row of it. */
export function sqlBehind(t: Tile): string | null {
  const own = tileQuery(t);
  if (own || isBlock(t)) return own;
  const view = viewFor(t.id);
  const q = compileQuery({ ...tileSpec(t), mark: 'table' }, compileContext(view), view, true);
  return q.ok ? q.sql : null;
}

/** Whether a Tile's spec comes to something that can be drawn. */
export const canDraw = (t: Tile) => isBlock(t) || !!tileQuery(t) || !!tileShape(t);

/** Run the SQL behind SQL and answer Tiles: those missing rows, or all of them after the Brief changed. */
/** The SQL behind a Tile drawn from rows: a SQL or answer tile, or a number or table chart. Null for Mosaic charts. */
function tileQuery(t: Tile): string | null {
  if (isBlock(t)) return null;
  if (t.source.kind === 'sql' || t.source.kind === 'answer') return t.source.sql;
  const spec = tileSpec(t);
  if (spec.mark !== 'number' && spec.mark !== 'table') return null;
  const q = compileQuery(spec, { brief: brief(), measures: pack().measures(brief()), fields: fieldTypes(), view: viewFor(t.id) }, viewFor(t.id));
  return q.ok ? q.sql : null;
}

async function syncTileData(all = false) {
  const todo = tiles().flatMap((t) => {
    const sql = tileQuery(t);
    if (!sql) return [];
    // Answer tiles follow the dashboard's filters; your own SQL tiles show what your SQL says.
    const scope = t.source.kind === 'answer' ? answerScope(sql) : null;
    const where = scope?.where ?? '';
    const had = get().tileData[t.id];
    return all || had?.sql !== sql || (had.where ?? (t.source.kind === 'answer' ? undefined : '')) !== where ? [{ t, sql, where, wrap: scope?.wrap }] : [];
  });
  if (!todo.length) return;
  const results = await Promise.all(todo.map(async ({ t, sql, where, wrap }): Promise<[string, TileData]> => {
    // A number or table chart's SQL is compiled here and reads its own filtered view.
    const tables = t.source.kind === 'chart' || t.source.kind === 'brief' ? [...readableTables(), viewFor(t.id)] : readableTables();
    const r = await guardedQuery(sql, tables, `Tile: ${tileSpec(t).title ?? t.id}`, 1000, wrap);
    return [t.id, r.ok ? { rows: r.rows, columns: r.columns, sql, where } : { rows: [], columns: [], error: r.reason, sql, where }];
  }));
  set((s) => ({ tileData: { ...s.tileData, ...Object.fromEntries(results) } }));
}

// ---------- Layout ----------

// Where the person is. Navigation, so none of it is in the undo history.
const notForViewers = () => { if (!seesBuild(myRole())) throw new Error('Build is for the people who make and check drafts. A Viewer reads what is published.'); };
export const openPanel = (panel: PanelId) => { if (panel !== 'dashboard') notForViewers(); set((s) => ({ ...showPanel(s, panel), buildHome: false })); };
export const openWorkspace = (workspace: WorkspaceId) => { if (workspace === 'build') notForViewers(); set((s) => ({ ...goTo(s, workspace), buildHome: false })); };
/** Build's Needs review and Curated datasets, even while a dataset is open. */
export const openBuildHome = () => { notForViewers(); set((s) => ({ ...goTo(s, 'build'), buildHome: true })); };
export const openAnswers = (open: boolean) => set((s) => showAnswers(s, open));
export const openSettings = (section: SettingsId) => set((s) => showSettings(s, section));
/** Focus mode is for charts and conversation; turned on in Build, it goes to the dashboard. */
export const setFocus = (focus: boolean) => set((s) => ({ ...(focus && s.workspace === 'build' ? goTo(s, 'explore') : {}), focus, ...(focus ? { settings: null } : {}) }));
export const goBack = () => set((s) => stepBack(s));

/** Select a chart, or one part of it. The prompt bar is then aimed at it, and an open inspector turns to it. */
export const selectTile = (tile: string, part: Omit<SelectedPart, 'tile'> | null = null) => set({ selectedTile: tile, selectedPart: part && { tile, ...part } });
/** Open the inspector on a chart. The conversation makes room: the dashboard can't give up both sides. */
export const inspect = (tile: string) => set((s) => ({ selectedTile: tile, selectedPart: s.selectedPart?.tile === tile ? s.selectedPart : null, inspecting: true, historyOpen: false }));
/**
 * The chart whose source shows on the right without its options: one selected on purpose (its title, a part of it, or
 * Ask). Not while its options are open (they have it too), the conversation is open, or in Focus, and not for a bar or a
 * row clicked to narrow the dashboard: that is a filter, and the panel would cover what it narrows.
 */
export const sourceShownFor = (s: Pick<State, 'selectedTile' | 'selectedPart' | 'inspecting' | 'focus' | 'historyOpen'>): string | null =>
  s.selectedTile && !s.inspecting && !s.focus && !s.historyOpen && !(s.selectedPart?.tile === s.selectedTile && s.selectedPart.part === 'marks') ? s.selectedTile : null;
/** Let go of the selected chart. Its inspector closes with it. */
export const letGo = () => set(NOTHING_SELECTED);

/** Rebuild the Brief with another Domain pack. */
export async function switchPack(packId: string) {
  const p = get().profile;
  if (!p || packId === get().packId) return;
  // The file is already loaded as the raw table; only the draft and view change.
  set({ phase: 'loading', progress: 'Switching Domain pack…' });
  try {
    await startBrief(p, packId);
  } catch (e) {
    set({ phase: 'ready', error: e instanceof Error ? e.message : String(e) });
  }
}
