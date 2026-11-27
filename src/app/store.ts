// App state and the flow between Tools, Skills and the Brief.
import { create } from 'zustand';
import type { BriefField, CheckResult, DatasetProfile, QuestionMode } from '../core/types';
import { emptyBrief, withHistory, reduceBrief, type BriefAction, type BriefHistory } from '../core/brief';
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
  pinned?: boolean;
}

export interface Pin {
  id: string;
  kind: 'qa' | 'sql';
  title: string;
  sql: string;
  chart: ChartKind;
  uses: string[];
  rows: Row[];
  columns: string[];
  error?: string;
}

export type ChatItem =
  | { kind: 'note'; id: string; text: string }
  | { kind: 'user'; id: string; text: string }
  | { kind: 'answer'; id: string; answerId: string };

export type SqlRun = { ok: true; rows: Row[]; columns: string[]; ms: number; sql: string } | { ok: false; reason: string; blocked: boolean; sql: string };

interface State {
  phase: 'empty' | 'loading' | 'ready';
  progress: string;
  error: string | null;
  fileName: string;
  profile: DatasetProfile | null;
  /** The Domain pack in use. Chosen from the data; the user can switch. */
  packId: string;
  brief: BriefHistory;
  mode: QuestionMode;
  skipped: string[];
  built: boolean;
  viewVersion: number;
  checks: CheckResult[];
  filterActive: boolean;
  answers: Record<string, Answer>;
  chat: ChatItem[];
  pins: Pin[];
  persona: PersonaId;
  panel: PanelId;
  sqlText: string;
  sqlRun: SqlRun | null;
  llm: LlmSettings;
  llmStatus: 'checking' | 'ok' | 'offline';
  llmModels: string[];
  llmError: string;
  settingsOpen: boolean;
}

const uid = () => Math.random().toString(36).slice(2, 9);

export const useApp = create<State>(() => ({
  phase: 'empty',
  progress: '',
  error: null,
  fileName: '',
  profile: null,
  packId: 'generic',
  brief: { present: emptyBrief(), past: [] },
  mode: 'hybrid',
  skipped: [],
  built: false,
  viewVersion: 0,
  checks: [],
  filterActive: false,
  answers: {},
  chat: [],
  pins: [],
  persona: 'analyst',
  panel: 'dashboard',
  sqlText: '',
  sqlRun: null,
  llm: loadSettings(),
  llmStatus: 'checking',
  llmModels: [],
  llmError: '',
  settingsOpen: false,
}));

const set = useApp.setState;
const get = useApp.getState;
const note = (text: string) => set((s) => ({ chat: [...s.chat, { kind: 'note', id: uid(), text }] }));

export const brief = () => get().brief.present;
export const pack = (): DomainPack => packById(get().packId);
/** React hook for the Domain pack in use. */
export const usePack = (): DomainPack => packById(useApp((s) => s.packId));
/** Tables user and model SQL may read: the loaded file and the view built from the Brief. */
export const readableTables = () => [RAW_TABLE, pack().viewName];
export const questions = () => {
  const s = get();
  return s.built ? [] : pickQuestions(s.brief.present, s.mode, new Set(s.skipped));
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

    if (sameShape && get().brief.present.order.length) {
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
  set({ packId: chosen.id, progress: 'Drafting the Brief…', built: false, skipped: [], pins: [], answers: {}, chat: [], checks: [], sqlRun: null });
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
  set({ brief: { present: reduceBrief(emptyBrief(), { type: 'draft', fields }), past: [] } });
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

export function dispatch(action: BriefAction | { type: 'undo' }) {
  const before = get().brief.present;
  set((s) => ({ brief: withHistory(s.brief, action) }));
  if (action.type !== 'impact') {
    const after = get().brief.present;
    const changed = after.order.filter((id) => before.fields[id]?.value !== after.fields[id].value || before.fields[id]?.status !== after.fields[id].status);
    logEvent({
      kind: 'brief', source: 'by' in action ? (action.by === 'user' ? 'You' : action.by === 'model' ? 'Model' : 'Rule') : action.type === 'undo' ? 'You' : 'Tool',
      title: `${action.type}${'id' in action ? ` ${action.id}` : ''}: ${changed.length} field${changed.length === 1 ? '' : 's'} changed`,
      status: 'ok', request: action,
      response: { changed: changed.map((id) => ({ id, from: before.fields[id] ? { value: before.fields[id].value, status: before.fields[id].status } : null, to: { value: after.fields[id].value, status: after.fields[id].status } })) },
    });
  }
}

/** Any change to the Brief rebuilds the view, then everything that reads it. */
async function refresh() {
  await applyView(pack().viewName, pack().compileSelect(brief()));
  set((s) => ({ viewVersion: s.viewVersion + 1 }));
  if (get().built) await runChecks();
  await rerunPins();
  await computeImpacts();
}

export async function setField(id: string, value: string) {
  dispatch({ type: 'set', id, value, by: 'user', fingerprint: get().profile?.fingerprint });
  await refresh();
  if (!get().built && questions().length === 0) await build();
}

export async function confirmField(id: string) {
  dispatch({ type: 'confirm', id, by: 'user', fingerprint: get().profile?.fingerprint ?? '' });
  if (!get().built && questions().length === 0) await build();
}

export async function undo() {
  dispatch({ type: 'undo' });
  await refresh();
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
  await runChecks();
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

export async function ask(question: string, opts: { noClarify?: boolean } = {}) {
  const id = uid();
  const answer: Answer = { id, question, status: 'thinking' };
  set((s) => ({
    answers: { ...s.answers, [id]: answer },
    chat: [...s.chat, { kind: 'user', id: uid(), text: question }, { kind: 'answer', id: uid(), answerId: id }],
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
    // The SQL itself decides which Brief fields the answer rests on, not the model's claim.
    plan = { ...plan, uses: fieldsUsedBy(plan.sql, b, pack()) };
    const uses = plan.uses.filter((u) => b.fields[u] && b.fields[u].kind !== 'role').map((u) => {
      const f = b.fields[u];
      return { id: u, label: f.label, value: f.options.find((o) => o.id === f.value)?.label ?? String(f.value), status: f.status };
    });
    update({ status: 'done', plan, rows: run.rows, columns: run.columns, uses });
  } catch (e) {
    update({ status: 'error', error: e instanceof Error ? e.message : String(e) });
  }
}

export function pinAnswer(answerId: string) {
  const a = get().answers[answerId];
  if (!a?.plan || !a.rows) return;
  set((s) => ({
    answers: { ...s.answers, [answerId]: { ...a, pinned: true } },
    pins: [...s.pins, { id: uid(), kind: 'qa', title: a.plan!.title || a.question, sql: a.plan!.sql, chart: a.plan!.chart, uses: a.plan!.uses ?? [], rows: a.rows!, columns: a.columns! }],
  }));
}

// ---------- SQL explorer ----------

export async function runSql(sql = get().sqlText) {
  const r = await guardedQuery(sql, readableTables(), 'SQL explorer');
  set({ sqlRun: { ...r, sql } as SqlRun });
}

export function pinSql(title: string) {
  const r = get().sqlRun;
  if (!r?.ok) return;
  const chart: ChartKind = r.columns.length >= 2 && r.rows.length > 1 ? 'bar' : r.rows.length === 1 && r.columns.length === 1 ? 'number' : 'table';
  set((s) => ({ pins: [...s.pins, { id: uid(), kind: 'sql', title, sql: r.sql, chart, uses: [], rows: r.rows, columns: r.columns }] }));
}

export const removePin = (id: string) => set((s) => ({ pins: s.pins.filter((p) => p.id !== id) }));

async function rerunPins() {
  const pins = await Promise.all(get().pins.map(async (p) => {
    const r = await guardedQuery(p.sql, readableTables(), `Pinned tile: ${p.title}`);
    return r.ok ? { ...p, rows: r.rows, columns: r.columns, error: undefined } : { ...p, error: r.reason };
  }));
  set({ pins });
}

// ---------- Layout ----------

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
