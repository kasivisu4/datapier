// App state and the flow between Tools, Skills and the Brief.
import { useMemo } from 'react';
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import type { BriefField, CheckResult, DatasetProfile, QuestionMode, Source } from '../core/types';
import { emptyBrief, reduceBrief, type BriefAction } from '../core/brief';
import { withHistory, type Doc, type DocHistory, type Edit } from '../core/edit';
import { emptyLayout, resolveTiles, type LayoutOp, type Tile, type TileView } from '../core/layout';
import { factsQuery, parseFacts, type TileFacts } from '../core/tileFacts';
import { pickQuestions } from '../core/questions';
import { PERSONAS, type PanelId, type PersonaId } from '../core/personas';
import { RAW_TABLE, quoteIdent, type DomainPack } from '../core/pack';
import { packById, pickPack } from '../domain';
import { fieldsUsedBy } from '../domain/shared';
import { applyView, guardedQuery, loadFile, profile as runProfile, query, type Row } from '../engine/duckdb';
import { discover, listModels, loadSettings, saveSettings, type LlmSettings } from '../llm/client';
import { draftBriefWithModel, planAnswer, type AnswerPlan } from '../llm/skills';
import { logEvent } from './log';

export type ChartKind = AnswerPlan['chart'];

export interface Answer {
  id: string;
  question: string;
  status: 'thinking' | 'clarify' | 'done' | 'error';
  plan?: AnswerPlan;
  rows?: Row[];
  columns?: string[];
  error?: string;
  /** Snapshot of the Brief fields the answer used, with their status at the time. */
  uses?: { id: string; label: string; value: string; status: string }[];
}

/** Rows behind a SQL or answer Tile. Results, not Layout: they are re-run, never undone. */
export interface TileData {
  rows: Row[];
  columns: string[];
  error?: string;
}

/** A pinned answer's Tile id, so the answer can tell whether it is still on the dashboard. */
export const answerTileId = (answerId: string) => `answer_${answerId}`;

export type ChatItem =
  | { kind: 'note'; id: string; text: string }
  | { kind: 'user'; id: string; text: string }
  | { kind: 'answer'; id: string; answerId: string }
  /** A prompt the model worked on: what it called, what it said, and any Proposal waiting for approval. */
  | { kind: 'run'; id: string; status: 'running' | 'done' | 'proposed' | 'applied' | 'discarded' | 'error'; step: number; calls: { tool: string; ok: boolean; note: string; label?: string }[]; message?: string; proposal?: ProposalItem[]; applied?: string[] }
  /** A prompt rule understood the request but more than one Tile fits. `chosen` is set once answered. */
  | { kind: 'choice'; id: string; text: string; understood: string[]; options: { label: string; calls: { tool: string; args: Record<string, unknown> }[] }[]; chosen?: string };

/** One change in a Proposal: a Tool call the model made, and what it would change. */
export interface ProposalItem {
  id: string;
  label: string;
  effect: 'view' | 'meaning';
  /** For a change to the Brief: the headline number before and after. */
  headline?: { metric: string; unit: string; before: number; after: number } | null;
}

export const addChat = (item: ChatItem) => set((s) => ({ chat: [...s.chat, item] }));
export const updateChat = (id: string, patch: Partial<ChatItem>) =>
  set((s) => ({ chat: s.chat.map((c) => (c.id === id ? ({ ...c, ...patch } as ChatItem) : c)) }));
export const newId = () => Math.random().toString(36).slice(2, 9);

export type SqlRun = { ok: true; rows: Row[]; columns: string[]; ms: number; sql: string } | { ok: false; reason: string; blocked: boolean; sql: string };

export interface State {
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
  checks: CheckResult[];
  filterActive: boolean;
  answers: Record<string, Answer>;
  chat: ChatItem[];
  tileData: Record<string, TileData>;
  /** What the data looks like in each pack chart's Tile, keyed by Tile id. Measured after each build. */
  tileFacts: Record<string, TileFacts>;
  persona: PersonaId;
  panel: PanelId;
  sqlText: string;
  sqlRun: SqlRun | null;
  llm: LlmSettings;
  llmStatus: 'checking' | 'ok' | 'offline';
  llmModels: string[];
  llmError: string;
  settingsOpen: boolean;
  /** The Tile the prompt bar is aimed at, if any. Navigation, not history. */
  selectedTile: string | null;
  historyOpen: boolean;
}

const uid = () => Math.random().toString(36).slice(2, 9);

// In development, a hot reload of this file keeps the existing store, so editing code doesn't drop the
// dataset loaded in the tab. (The DuckDB engine lives in its own module and survives the same way.)
export const useApp: UseBoundStore<StoreApi<State>> = import.meta.hot?.data.useApp ?? create<State>(() => ({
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
  checks: [],
  filterActive: false,
  answers: {},
  chat: [],
  tileData: {},
  tileFacts: {},
  persona: 'analyst',
  panel: 'dashboard',
  sqlText: '',
  sqlRun: null,
  llm: loadSettings(),
  llmStatus: 'checking',
  llmModels: [],
  llmError: '',
  settingsOpen: false,
  selectedTile: null,
  historyOpen: false,
}));
if (import.meta.hot) import.meta.hot.data.useApp = useApp;

const set = useApp.setState;
const get = useApp.getState;
export const note = (text: string) => set((s) => ({ chat: [...s.chat, { kind: 'note', id: uid(), text }] }));

export const brief = () => get().history.present.brief;
/** The Tiles a Doc shows: its Layout over the charts the pack builds from its Brief. */
const resolveDoc = (doc: Doc): Tile[] => resolveTiles(doc.layout, pack().charts(doc.brief).map((c) => c.id));
export const tiles = () => resolveDoc(get().history.present);
/** React hook for the Tiles the dashboard shows. */
export const useTiles = (): Tile[] => {
  const doc = useApp((s) => s.history.present);
  const packId = useApp((s) => s.packId);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => resolveDoc(doc), [doc, packId]);
};
export const pack = (): DomainPack => packById(get().packId);
/** React hook for the Domain pack in use. */
export const usePack = (): DomainPack => packById(useApp((s) => s.packId));
/** Tables user and model SQL may read: the loaded file and the view built from the Brief. */
export const readableTables = () => [RAW_TABLE, pack().viewName];
export const questions = () => {
  const s = get();
  return s.built ? [] : pickQuestions(s.history.present.brief, s.mode, new Set(s.skipped));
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

export async function loadDataset(file: File | { name: string; url: string }, packId?: string) {
  const prev = get().profile;
  set({ phase: 'loading', error: null, progress: 'Reading the file in your browser…' });
  try {
    await loadFile(file);
    set({ progress: 'Profiling columns…' });
    const profile = await runProfile(file.name);
    const sameShape = prev && prev.columns.every((c) => profile.columns.some((p) => p.name === c.name));
    set({ profile, fileName: file.name });

    if (sameShape && brief().order.length) {
      // New version of the same data: keep the Brief, recheck what was confirmed.
      dispatch({ type: 'dataChanged', fingerprint: profile.fingerprint });
      note(`Loaded a new version of the data (${profile.rows.toLocaleString()} rows). Fields you confirmed are marked for rechecking.`);
      await refresh();
      set({ phase: 'ready' });
      return;
    }

    await startBrief(profile, packId);
  } catch (e) {
    set({ phase: prev ? 'ready' : 'empty', error: e instanceof Error ? e.message : String(e) });
  }
}


/** Pick a Domain pack, draft the Brief, build the view and measure question impact. */
async function startBrief(profile: DatasetProfile, packId?: string) {
  const chosen = packId ? packById(packId) : pickPack(profile);
  set({ packId: chosen.id, progress: 'Drafting the Brief…', built: false, skipped: [], tileData: {}, tileFacts: {}, answers: {}, chat: [], checks: [], sqlRun: null });
  logEvent({ kind: 'app', source: 'Pick Domain pack', title: `Domain pack: ${chosen.label}`, status: 'ok', response: { pack: chosen.id, fit: chosen.fit(profile) } });
  const rules = chosen.draftFields(profile);
  let fields: BriefField[] = rules;
  if (get().llmStatus === 'ok') {
    try {
      set({ progress: `Drafting the Brief with ${get().llm.model}. Local models can take 20–60 s…` });
      fields = await draftBriefWithModel(get().llm, chosen, profile, rules);
    } catch (e) {
      note(`The model could not draft the Brief (${(e as Error).message}), so column-name rules were used instead.`);
    }
  }
  set({ history: { present: { brief: reduceBrief(emptyBrief(), { type: 'draft', fields }), layout: emptyLayout() }, past: [] } });
  logEvent({
    kind: 'brief', source: fields !== rules ? 'Model' : 'Rule', status: 'ok',
    title: `draft: ${fields.length} fields drafted`,
    request: { type: 'draft' },
    response: { changed: fields.map((f) => ({ id: f.id, from: null, to: { value: f.value, status: f.value == null ? 'open' : 'assumed' } })) },
  });
  await applyView(chosen.viewName, chosen.compileSelect(brief()));
  const example = chosen.sqlExamples(brief())[0];
  set({ sqlText: example?.sql ?? `SELECT *\nFROM ${quoteIdent(chosen.viewName)}\nLIMIT 20` });
  set({ progress: 'Measuring how much each question matters…' });
  await computeImpacts();
  set({ phase: 'ready', panel: PERSONAS[get().persona].startPanel });
  const modelUsed = fields !== rules;
  note(`I profiled ${profile.rows.toLocaleString()} rows and ${profile.columns.length} columns, used the ${chosen.label} Domain pack, and drafted the Brief ${modelUsed ? `with ${get().llm.model}` : 'from column names'}. Everything is assumed until you confirm it.`);
  if (get().mode === 'auto' || questions().length === 0) await build();
}

/** For each question, run the headline number under every option. A Tool: no model. */
async function computeImpacts() {
  const b = brief();
  const p = pack();
  for (const id of b.order) {
    const f = b.fields[id];
    if (!f.affectsNumbers || f.options.length < 2 || f.kind === 'role') continue;
    const { metric, sql, unit } = p.impactMetric(id);
    const values: Record<string, number> = {};
    for (const o of f.options) {
      const variant = reduceBrief(b, { type: 'set', id, value: o.id, by: 'rule' });
      try {
        const [r] = await query(`WITH ${quoteIdent(p.viewName)} AS (${p.compileSelect(variant)}) ${sql}`, `Evidence: ${f.label} = ${o.label}`);
        values[o.id] = Number(r?.v ?? NaN);
      } catch {
        values[o.id] = NaN;
      }
    }
    const nums = Object.values(values).filter(Number.isFinite);
    const spread = nums.length ? Math.max(...nums) - Math.min(...nums) : 0;
    dispatch({ type: 'impact', id, impact: { metric, unit, values, spread } });
  }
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
    title: `${action.type}${'id' in action ? ` ${action.id}` : ''}: ${changed.length} field${changed.length === 1 ? '' : 's'} changed`,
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
  const asUser = edits.map((e): Edit => (e.on === 'brief' && e.action.type === 'set' ? { on: 'brief', action: { ...e.action, by: 'user', fingerprint } } : e));
  const { before, after } = commit(asUser);
  if (before.brief.fields !== after.brief.fields) await refresh();
  else await syncTileData();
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
  const briefChanged = h.present.brief.fields !== get().history.present.brief.fields;
  set({ history: h });
  if (briefChanged) await refresh();
  else await syncTileData();
}

/** Apply a proposed Doc as one undo step. */
export async function applyDoc(doc: Doc) {
  const now = get().history;
  const briefChanged = doc.brief.fields !== now.present.brief.fields;
  set({ history: { present: doc, past: [...now.past, now.present].slice(-50) } });
  if (briefChanged) await refresh();
  else await syncTileData();
}

export const dispatch = (action: BriefAction) => commit([{ on: 'brief', action }]);

/** Change the Layout. Several ops are one undo step. */
export async function editLayout(...ops: LayoutOp[]) {
  commit(ops.map((op) => ({ on: 'layout' as const, op })));
  await syncTileData();
}

/** Any change to the Brief rebuilds the view, then everything that reads it. */
async function refresh() {
  await applyView(pack().viewName, pack().compileSelect(brief()));
  set((s) => ({ viewVersion: s.viewVersion + 1 }));
  if (get().built) await Promise.all([runChecks(), measureTiles()]);
  await syncTileData(true);
  await computeImpacts();
}

/** A person's choice confirms the field; the model's stays assumed. */
export async function setField(id: string, value: string, by: Source = 'user') {
  dispatch({ type: 'set', id, value, by, fingerprint: by === 'user' ? get().profile?.fingerprint : undefined });
  await refresh();
  if (!get().built && questions().length === 0) await build();
}

export async function confirmField(id: string) {
  dispatch({ type: 'confirm', id, by: 'user', fingerprint: get().profile?.fingerprint ?? '' });
  if (!get().built && questions().length === 0) await build();
}

/** Undo the last change to the Brief or the Layout. */
export async function undo() {
  const { before, after } = commit('undo');
  if (before.brief.fields !== after.brief.fields) await refresh();
  else await syncTileData();
}

export async function skipQuestion(id: string) {
  set((s) => ({ skipped: [...s.skipped, id] }));
  if (questions().length === 0) await build();
}

export async function skipAll() {
  set((s) => ({ skipped: [...s.skipped, ...questions().map((q) => q.id)] }));
  await build();
}

export async function setMode(mode: QuestionMode) {
  set({ mode });
  if (get().phase === 'ready' && !get().built && questions().length === 0) await build();
}

// ---------- Build and check ----------

export async function build() {
  set((s) => ({ built: true, viewVersion: s.viewVersion + 1 }));
  note('Built the dashboard from the Brief. Running Checks now; results stay "unchecked" until they finish.');
  await Promise.all([runChecks(), measureTiles()]);
  for (const fn of afterBuild.values()) await fn();
}

const afterBuild = new Map<string, () => Promise<void> | void>();
/** Run something once the dashboard is built and its Tiles measured. Keyed, so reloading a module replaces it. */
export const onBuilt = (key: string, fn: () => Promise<void> | void) => void afterBuild.set(key, fn);

/** Tile facts for every pack chart: one small query each over the Brief's view. A Tool: no model. */
async function measureTiles() {
  const p = pack();
  const entries = await Promise.all(p.charts(brief()).map(async (c): Promise<[string, TileFacts] | null> => {
    const sql = factsQuery(c.chart, p.viewName);
    if (!sql) return null;
    try {
      const [row] = await query(sql, `Tile facts: ${c.title}`);
      return [c.id, parseFacts(c.chart, row ?? {})];
    } catch {
      return null;
    }
  }));
  set({ tileFacts: Object.fromEntries(entries.filter((e): e is [string, TileFacts] => e != null)) });
}

export async function runChecks() {
  const specs = pack().checks(brief());
  set({ checks: specs.map((c) => ({ id: c.id, label: c.label, status: 'unchecked' })) });
  const results: CheckResult[] = [];
  for (const c of specs) {
    try {
      const [row] = await query(c.sql, `Check: ${c.label}`);
      results.push({ id: c.id, label: c.label, ...c.evaluate(row ?? {}) });
    } catch (e) {
      results.push({ id: c.id, label: c.label, status: 'failed', detail: `The check could not run: ${(e as Error).message}` });
    }
    set({ checks: [...results, ...specs.slice(results.length).map((s) => ({ id: s.id, label: s.label, status: 'unchecked' as const }))] });
  }
}

// ---------- Q&A ----------

/** `echo: false` when the caller already showed the question in the chat. */
export async function ask(question: string, opts: { noClarify?: boolean; echo?: boolean } = {}) {
  const id = uid();
  const answer: Answer = { id, question, status: 'thinking' };
  set((s) => ({
    answers: { ...s.answers, [id]: answer },
    chat: [...s.chat, ...(opts.echo === false ? [] : [{ kind: 'user' as const, id: uid(), text: question }]), { kind: 'answer', id: uid(), answerId: id }],
  }));
  const update = (patch: Partial<Answer>) => set((s) => ({ answers: { ...s.answers, [id]: { ...s.answers[id], ...patch } } }));

  if (get().llmStatus !== 'ok') {
    update({ status: 'error', error: 'Questions need a model. Connect LM Studio or Ollama in Model settings. Everything else works without one.' });
    return;
  }
  const b = brief();
  const profile = get().profile!;
  try {
    let plan = await planAnswer(get().llm, pack(), b, profile, question, opts);
    if (plan.kind === 'clarify' && plan.options?.length) {
      update({ status: 'clarify', plan });
      return;
    }
    let run = await guardedQuery(plan.sql, readableTables(), `Q&A: ${question}`);
    // One repair attempt: small models often fix their own SQL given the error.
    if (!run.ok && !run.blocked) {
      plan = await planAnswer(get().llm, pack(), b, profile, question, { noClarify: true, previousError: { sql: plan.sql, error: run.reason } });
      run = await guardedQuery(plan.sql, readableTables(), `Q&A (fixed SQL): ${question}`);
    }
    if (!run.ok) {
      update({ status: 'error', plan, error: run.blocked ? `Blocked: ${run.reason}` : `The SQL did not run: ${run.reason}` });
      return;
    }
    update(finishAnswer(plan, b, run));
  } catch (e) {
    update({ status: 'error', error: e instanceof Error ? e.message : String(e) });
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

/** Show the answer to a question as a temporary card in the chat, from SQL the model wrote. Throws if the SQL can't run. */
export async function showAnswer(question: string, sql: string, title: string, chart: ChartKind, explanation: string) {
  const run = await guardedQuery(sql, readableTables(), `Answer: ${question}`);
  if (!run.ok) throw new Error(run.blocked ? `Blocked: ${run.reason}` : `The SQL did not run: ${run.reason}`);
  const id = uid();
  const plan: AnswerPlan = { kind: 'sql', title, sql, chart, uses: [], explanation, clarify_question: '', options: [] };
  const answer = { id, question, ...finishAnswer(plan, brief(), run) } as Answer;
  set((s) => ({ answers: { ...s.answers, [id]: answer }, chat: [...s.chat, { kind: 'answer', id: uid(), answerId: id }] }));
  return { answer: id, rows: run.rows.length, columns: run.columns };
}

export async function pinAnswer(answerId: string) {
  const a = get().answers[answerId];
  if (!a?.plan || !a.rows) return;
  const id = answerTileId(answerId);
  set((s) => ({ tileData: { ...s.tileData, [id]: { rows: a.rows!, columns: a.columns! } } }));
  await editLayout({
    type: 'add',
    tile: { id, source: { kind: 'answer', sql: a.plan.sql, question: a.question, uses: a.plan.uses ?? [] }, view: { title: a.plan.title || a.question, chart: a.plan.chart } },
  });
}

// ---------- SQL explorer ----------

export async function runSql(sql = get().sqlText) {
  const r = await guardedQuery(sql, readableTables(), 'SQL explorer');
  set({ sqlRun: { ...r, sql } as SqlRun });
}

export async function pinSql(title: string) {
  const r = get().sqlRun;
  if (!r?.ok) return;
  const chart: ChartKind = r.columns.length >= 2 && r.rows.length > 1 ? 'bar' : r.rows.length === 1 && r.columns.length === 1 ? 'number' : 'table';
  const id = `sql_${uid()}`;
  set((s) => ({ tileData: { ...s.tileData, [id]: { rows: r.rows, columns: r.columns } } }));
  await editLayout({ type: 'add', tile: { id, source: { kind: 'sql', sql: r.sql }, view: { title, chart } } });
}

export const removeTile = (id: string) => editLayout({ type: 'remove', tile: id });
export const setTileView = (id: string, patch: TileView) => editLayout({ type: 'view', tile: id, patch });
export const moveTile = (id: string, to: number) => editLayout({ type: 'move', tile: id, to });

/** Run the SQL behind SQL and answer Tiles: those missing rows, or all of them after the Brief changed. */
async function syncTileData(all = false) {
  const todo = tiles().filter((t) => t.source.kind !== 'brief' && (all || !get().tileData[t.id]));
  if (!todo.length) return;
  const results = await Promise.all(todo.map(async (t): Promise<[string, TileData]> => {
    const sql = t.source.kind === 'brief' ? '' : t.source.sql;
    const r = await guardedQuery(sql, readableTables(), `Tile: ${t.view.title ?? t.id}`);
    return [t.id, r.ok ? { rows: r.rows, columns: r.columns } : { rows: [], columns: [], error: r.reason }];
  }));
  set((s) => ({ tileData: { ...s.tileData, ...Object.fromEntries(results) } }));
}

// ---------- Layout ----------

export const openPanel = (panel: PanelId) => set({ panel });

export function setPersona(persona: PersonaId) {
  set({ persona, panel: PERSONAS[persona].startPanel });
}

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
