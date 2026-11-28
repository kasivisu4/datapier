// Every action in the app, as Tools. The UI calls these through `run`, and so will the model.
// Loading a file and model or privacy settings stay plain store functions: they take a
// File or a secret, and only a person can do them, so they are never offered to the model.
import { s } from '../core/schema';
import { defineTool, invoke, visibleTo, type Caller, type Tool, type ToolResult } from '../core/tool';
import { PANEL_IDS, PERSONA_IDS } from '../core/personas';
import type { DomainPack } from '../core/pack';
import { PACKS } from '../domain';
import { guardedQuery } from '../engine/duckdb';
import { logEvent } from '../app/log';
import type { Tile, TileView } from '../core/layout';
import { TILE_OPTIONS } from '../spec/buildSpec';
import { suggest, type Suggestion } from '../core/tileFacts';
import type { RuleCall, RuleTile } from '../core/promptRules';
import { buildIndex, type ToolIndex } from '../core/toolIndex';
import {
  answerTileId, showAnswer, brief as currentBrief, inOneStep, confirmField, editLayout, moveTile, note, onBuilt, openPanel, pack, pinAnswer, pinSql, questions, readableTables, removeTile, runChecks, runSql,
  setField, setMode, setPersona, setTileView, skipAll, skipQuestion, switchPack, tiles, undo, useApp, type State,
} from '../app/store';

export interface ToolContext {
  state: State;
  pack: DomainPack;
}

const ctx = (): ToolContext => ({ state: useApp.getState(), pack: pack() });
const noArgs = () => s.object({});
const fieldIds = (c: ToolContext) => c.state.history.present.brief.order;

/** Most rows a `read` Tool returns. The model needs the shape of a result, not all of it. */
const READ_ROWS = 20;

// ---------- data: read only ----------

const data = {
  'data.query': defineTool({
    id: 'data.query', group: 'data', effect: 'read', model: true,
    keywords: ['query', 'select', 'sql', 'look up', 'how many', 'count', 'which', 'top', 'most'],
    summary: 'Check something for yourself with one read-only SELECT. The person does NOT see this result; to answer their question, use answer.show.',
    args: () => s.object({ sql: s.string({ minLength: 1 }) }),
    run: async ({ sql }) => {
      const r = await guardedQuery(sql, readableTables(), 'Tool: data.query', READ_ROWS);
      if (!r.ok) throw new Error(r.blocked ? `Blocked: ${r.reason}` : r.reason);
      return { columns: r.columns, rows: r.rows.slice(0, READ_ROWS) };
    },
  }),
  'data.profileColumn': defineTool<{ column: string }, ToolContext>({
    id: 'data.profileColumn', group: 'data', effect: 'read', model: true,
    keywords: ['column', 'profile', 'nulls', 'missing', 'distinct', 'range', 'min', 'max', 'type'],
    summary: 'See the type, nulls, distinct count and range of one column.',
    args: (c) => s.object({ column: s.oneOf(c.state.profile?.columns.map((x) => x.name) ?? []) }),
    run: ({ column }, c) => c.state.profile!.columns.find((x) => x.name === column),
  }),
  'data.tileFacts': defineTool<{ tile?: string }, ToolContext>({
    id: 'data.tileFacts', group: 'data', effect: 'read', model: true,
    keywords: ['facts', 'categories', 'skewed', 'outliers', 'readable', 'what is wrong', 'crowded', 'distribution'],
    summary: 'See what the data looks like in each tile (categories, skew, multi-value labels) and the fixes suggested.',
    args: () => s.object({ tile: s.oneOf(Object.keys(useApp.getState().tileFacts)) }, ['tile']),
    run: ({ tile }, c) =>
      tiles()
        .filter((t) => (tile ? t.id === tile : c.state.tileFacts[t.id]))
        .map((t) => ({ tile: t.id, facts: c.state.tileFacts[t.id], suggestions: suggestionsFor(t).map(({ id, text, effect }) => ({ id, text, effect })) })),
  }),
  'data.runChecks': defineTool({
    id: 'data.runChecks', group: 'data', effect: 'read', model: true,
    keywords: ['checks', 'check', 'validate', 'passed', 'failed', 'recheck'],
    summary: 'Run the Checks again and list which passed or failed.',
    args: noArgs,
    run: async () => {
      await runChecks();
      return useApp.getState().checks;
    },
  }),
};

// ---------- answer: questions about the data ----------

const answer = {
  'answer.show': defineTool({
    id: 'answer.show', group: 'answer', effect: 'read', model: true,
    keywords: ['question', 'how many', 'which', 'what', 'when', 'most', 'highest', 'lowest', 'trend', 'compare', 'answer', 'average', 'total'],
    summary: 'Answer a question about the data: run one read-only SELECT and show the result as a chart card the person can pin. Changes nothing.',
    args: () => s.object({
      question: s.string({ minLength: 1 }),
      sql: s.string({ minLength: 1, description: 'One DuckDB SELECT over the view' }),
      title: s.string({ maxLength: 80 }),
      chart: s.oneOf(['line', 'bar', 'table', 'number'] as const),
      explanation: s.string({ maxLength: 200, description: 'One plain sentence on how the number is worked out' }),
    }),
    run: async ({ question, sql, title, chart, explanation }) => {
      const r = await showAnswer(question, sql, title, chart, explanation);
      // The rows let the model say the answer in words; the run's privacy filter decides how much it sees.
      return { ...r, rows: useApp.getState().answers[r.answer]?.rows ?? [] };
    },
  }),
};

// ---------- brief: changes meaning ----------

const brief = {
  'brief.set': defineTool<{ field: string; value: string }, ToolContext>({
    id: 'brief.set', group: 'brief', effect: 'meaning', model: true,
    keywords: ['brief', 'definition', 'define', 'means', 'count as', 'column', 'measure', 'category', 'date', 'set', 'group by', 'grouped by', 'instead of', 'use column', 'main category', 'main measure', 'track over time', 'regroup'],
    summary: "Change what a number means: set a Brief field (a definition, or which column plays a role) to one of its options. A person's choice confirms it; the model's stays assumed.",
    args: (c) => s.object({ field: s.oneOf(fieldIds(c)), value: s.string({ minLength: 1 }) }),
    run: async ({ field, value }, c, by) => {
      const f = c.state.history.present.brief.fields[field];
      const allowed = f.kind === 'role' ? c.state.profile?.columns.map((x) => x.name) ?? [] : f.options.map((o) => o.id);
      if (!allowed.includes(value)) throw new Error(`"${value}" is not a choice for ${f.label}. Choose one of: ${allowed.join(', ')}.`);
      await setField(field, value, by);
    },
  }),
  'brief.confirm': defineTool<{ field: string }, ToolContext>({
    id: 'brief.confirm', group: 'brief', effect: 'meaning', model: false,
    keywords: ['confirm', 'accept', 'approve', 'correct'],
    summary: 'Accept the current value of a Brief field.',
    args: (c) => s.object({ field: s.oneOf(fieldIds(c).filter((id) => c.state.history.present.brief.fields[id].value != null)) }),
    run: ({ field }) => confirmField(field),
  }),
  'brief.switchPack': defineTool({
    // Person only: switching packs redrafts the whole Brief and resets the Layout, which no Proposal can hold back.
    id: 'brief.switchPack', group: 'brief', effect: 'meaning', model: false,
    keywords: ['domain pack', 'pack', 'generic', 'switch', 'redraft'],
    summary: 'Draft the Brief again with another Domain pack.',
    args: () => s.object({ pack: s.oneOf(PACKS.map((p) => p.id)) }),
    run: ({ pack }) => switchPack(pack),
  }),
};

// ---------- history ----------

const history = {
  'history.undo': defineTool({
    id: 'history.undo', group: 'history', effect: 'meaning', model: false,
    keywords: ['undo', 'revert', 'go back'],
    summary: 'Undo the last change to the Brief or the Layout.',
    args: noArgs,
    run: () => undo(),
  }),
};

// ---------- questions ----------

const questionTools = {
  'questions.skip': defineTool<{ field: string }, ToolContext>({
    id: 'questions.skip', group: 'questions', effect: 'view', model: true,
    keywords: ['skip', 'question', 'later', 'not now'],
    summary: 'Skip one open question. Its field stays marked assumed.',
    args: () => s.object({ field: s.oneOf(questions().map((q) => q.id)) }),
    run: ({ field }) => skipQuestion(field),
  }),
  'questions.buildWithAssumptions': defineTool({
    id: 'questions.buildWithAssumptions', group: 'questions', effect: 'view', model: true,
    keywords: ['build', 'dashboard', 'skip all', 'use assumptions', 'go ahead'],
    summary: 'Skip the remaining questions and build the dashboard on the current assumptions.',
    args: noArgs,
    run: () => skipAll(),
  }),
  'questions.setMode': defineTool({
    id: 'questions.setMode', group: 'questions', effect: 'view', model: false,
    keywords: ['question mode', 'hybrid', 'auto', 'grill', 'autonomy'],
    summary: 'Choose how much the agent asks and may change on its own.',
    args: () => s.object({ mode: s.oneOf(['hybrid', 'auto', 'grill'] as const) }),
    run: ({ mode }) => setMode(mode),
  }),
};

// ---------- layout: presentation ----------

const layout = {
  'layout.openPanel': defineTool({
    id: 'layout.openPanel', group: 'layout', effect: 'view', model: true,
    keywords: ['open', 'show', 'go to', 'tab', 'panel', 'summary', 'trust', 'profile', 'privacy', 'spec'],
    summary: 'Open a Panel: summary, dashboard, trust, sql, spec, profile or privacy.',
    args: () => s.object({ panel: s.oneOf(PANEL_IDS) }),
    run: ({ panel }) => openPanel(panel),
  }),
  'layout.setPersona': defineTool({
    id: 'layout.setPersona', group: 'layout', effect: 'view', model: true,
    keywords: ['persona', 'view as', 'analyst', 'risk', 'exec', 'executive', 'data'],
    summary: 'Switch which kind of user the app is arranged for (analyst, risk, exec, data): which panels show first. Changes no chart.',
    args: () => s.object({ persona: s.oneOf(PERSONA_IDS) }),
    run: ({ persona }) => setPersona(persona),
  }),
  'layout.pinAnswer': defineTool<{ answer: string }, ToolContext>({
    id: 'layout.pinAnswer', group: 'layout', effect: 'view', model: true,
    keywords: ['pin', 'keep', 'save', 'add to dashboard', 'answer'],
    summary: 'Pin a temporary answer to the dashboard.',
    args: (c) => {
      const shown = new Set(tiles().map((t) => t.id));
      return s.object({ answer: s.oneOf(Object.values(c.state.answers).filter((a) => a.status === 'done' && !shown.has(answerTileId(a.id))).map((a) => a.id)) });
    },
    run: ({ answer }) => pinAnswer(answer),
  }),
  'layout.removeTile': defineTool<{ tile: string }, ToolContext>({
    id: 'layout.removeTile', group: 'layout', effect: 'view', model: true,
    keywords: ['remove', 'delete', 'unpin', 'tile', 'close'],
    summary: 'Remove a pinned SQL or answer tile. Charts built from the Brief can only be hidden.',
    args: () => s.object({ tile: s.oneOf(tiles().filter((t) => t.source.kind !== 'brief').map((t) => t.id)) }),
    run: ({ tile }) => removeTile(tile),
  }),
};

// ---------- tile: how one Tile is drawn ----------

/** The chart type behind a Tile, or null for SQL and answer tiles. */
function catalogType(t: Tile) {
  if (t.source.kind !== 'brief') return null;
  const id = t.source.chartId;
  return pack().charts(currentBrief()).find((c) => c.id === id)?.chart.type ?? null;
}
/** Tiles that can draw this view setting. */
const tilesWith = (option: keyof TileView) => tiles().filter((t) => { const type = catalogType(t); return type != null && TILE_OPTIONS[type].includes(option); }).map((t) => t.id);
const allTiles = () => tiles().map((t) => t.id);

/** Readability fixes for a Tile, from its Tile facts. Fixed rules, no model. */
export function suggestionsFor(t: Tile): Suggestion[] {
  const type = catalogType(t);
  const facts = useApp.getState().tileFacts[t.id];
  return type && facts ? suggest(type, facts, t.view) : [];
}
const withSuggestions = (applicable: boolean) =>
  tiles().filter((t) => !t.view.hidden && suggestionsFor(t).some((x) => !applicable || x.patch)).map((t) => t.id);
const SUGGESTION_IDS = ['logScale', 'splitValues'] as const;

function viewTool<A extends { tile: string }>(o: {
  id: string; summary: string; keywords: string[]; value: (c: ToolContext) => ReturnType<typeof s.object>; patch: (a: A) => TileView;
}) {
  return defineTool<A, ToolContext>({
    id: o.id, group: 'tile', effect: 'view', model: true, keywords: o.keywords, summary: o.summary,
    args: o.value as never,
    run: (a) => setTileView(a.tile, o.patch(a)),
  });
}

const tile = {
  'tile.scale': viewTool<{ tile: string; scale: 'linear' | 'log' }>({
    id: 'tile.scale', keywords: ['log scale', 'linear', 'scale', 'skewed', 'huge values', 'outliers'],
    summary: "Use a log or linear scale for a chart's values.",
    value: () => s.object({ tile: s.oneOf(tilesWith('scale')), scale: s.oneOf(['linear', 'log'] as const) }),
    patch: (a) => ({ scale: a.scale }),
  }),
  'tile.topN': viewTool<{ tile: string; n?: number }>({
    id: 'tile.topN', keywords: ['top', 'top 10', 'only the largest', 'too many categories', 'limit', 'show all'],
    summary: 'Show only the N largest categories in a chart. Leave out n to show every category. Charts with more than 25 categories show the largest 25 by default.',
    value: () => s.object({ tile: s.oneOf(tilesWith('topN')), n: s.int({ min: 1, max: 100 }) }, ['n']),
    // 0 means "every category", chosen on purpose, so the default cap no longer applies.
    patch: (a) => ({ topN: a.n ?? 0 }),
  }),
  'tile.sort': viewTool<{ tile: string; by: 'value' | 'label' }>({
    id: 'tile.sort', keywords: ['sort', 'order by', 'largest first', 'alphabetical'],
    summary: "Sort a chart's categories by value or by label.",
    value: () => s.object({ tile: s.oneOf(tilesWith('sort')), by: s.oneOf(['value', 'label'] as const) }),
    patch: (a) => ({ sort: a.by === 'label' ? undefined : 'value' }),
  }),
  'tile.labels': viewTool<{ tile: string; labels: 'auto' | 'rotate' | 'hide' }>({
    id: 'tile.labels', keywords: ['labels', 'axis labels', 'rotate', 'unreadable', 'overlapping', 'hide labels'],
    summary: "Rotate or hide a chart's axis labels, or put them back.",
    value: () => s.object({ tile: s.oneOf(tilesWith('labels')), labels: s.oneOf(['auto', 'rotate', 'hide'] as const) }),
    patch: (a) => ({ labels: a.labels }),
  }),
  'tile.title': viewTool<{ tile: string; title?: string }>({
    id: 'tile.title', keywords: ['title', 'rename', 'call it', 'heading'],
    summary: "Change a tile's title. Leave out title to use the original.",
    value: () => s.object({ tile: s.oneOf(allTiles()), title: s.string({ maxLength: 80 }) }, ['title']),
    patch: (a) => ({ title: a.title?.trim() || undefined }),
  }),
  'tile.size': viewTool<{ tile: string; size: 'half' | 'full' }>({
    id: 'tile.size', keywords: ['size', 'bigger', 'larger', 'increase size', 'wider', 'full width', 'own row', 'one per row', 'separate rows', 'smaller', 'half', 'side by side'],
    summary: 'Make a tile bigger or smaller. full: the tile gets a whole row to itself and is drawn larger. half: two tiles share a row (the default).',
    value: () => s.object({ tile: s.oneOf(allTiles()), size: s.oneOf(['half', 'full'] as const) }),
    patch: (a) => ({ size: a.size }),
  }),
  'tile.hide': viewTool<{ tile: string; hidden: 'yes' | 'no' }>({
    id: 'tile.hide', keywords: ['hide', 'show', 'remove chart', 'bring back', 'unhide'],
    summary: 'Hide a tile from the dashboard, or show it again.',
    value: () => s.object({ tile: s.oneOf(allTiles()), hidden: s.oneOf(['yes', 'no'] as const) }),
    patch: (a) => ({ hidden: a.hidden === 'yes' }),
  }),
  'tile.chart': viewTool<{ tile: string; chart: 'line' | 'bar' | 'table' | 'number' }>({
    id: 'tile.chart', keywords: ['chart type', 'line chart', 'bar chart', 'table', 'number', 'make this a'],
    summary: 'Draw a SQL or answer tile as a line, bar, table or single number.',
    value: () => s.object({ tile: s.oneOf(tiles().filter((t) => t.source.kind !== 'brief').map((t) => t.id)), chart: s.oneOf(['line', 'bar', 'table', 'number'] as const) }),
    patch: (a) => ({ chart: a.chart }),
  }),
  'tile.applySuggestions': defineTool<{ tile?: string; suggestion?: (typeof SUGGESTION_IDS)[number] }, ToolContext>({
    id: 'tile.applySuggestions', group: 'tile', effect: 'view', model: true,
    keywords: ['fix', 'readable', 'clean up', 'suggestions', 'apply', 'too crowded', 'make it readable'],
    summary: "Apply the readability fixes DataPier suggests, for one tile or all. One undo step.",
    args: () => s.object({ tile: s.oneOf(withSuggestions(true)), suggestion: s.oneOf(SUGGESTION_IDS) }, ['tile', 'suggestion']),
    run: async ({ tile, suggestion }) => {
      const fixes = tiles()
        .filter((t) => (tile ? t.id === tile : !t.view.hidden))
        .flatMap((t) => suggestionsFor(t).filter((x) => x.patch && (!suggestion || x.id === suggestion)).map((x) => ({ tile: t, fix: x })));
      if (!fixes.length) return [];
      await editLayout(...fixes.map(({ tile: t, fix }) => ({ type: 'view' as const, tile: t.id, patch: fix.patch! })));
      return fixes.map(({ tile: t, fix }) => ({ tile: t.id, applied: fix.id }));
    },
  }),
  'tile.dismissSuggestion': defineTool<{ tile: string; suggestion: (typeof SUGGESTION_IDS)[number] }, ToolContext>({
    id: 'tile.dismissSuggestion', group: 'tile', effect: 'view', model: true,
    keywords: ['dismiss', 'ignore', 'no thanks', 'stop suggesting'],
    summary: 'Turn down a suggestion for a tile, so it is not shown again.',
    args: () => s.object({ tile: s.oneOf(withSuggestions(false)), suggestion: s.oneOf(SUGGESTION_IDS) }),
    run: ({ tile, suggestion }) => {
      const t = tiles().find((x) => x.id === tile)!;
      return setTileView(tile, { dismissed: [...new Set([...(t.view.dismissed ?? []), suggestion])] });
    },
  }),
  'tile.move': defineTool<{ tile: string; to: number }, ToolContext>({
    id: 'tile.move', group: 'tile', effect: 'view', model: true,
    keywords: ['move', 'reorder', 'first', 'put at the top', 'swap'],
    summary: 'Move a tile to a position on the dashboard, counting from 0.',
    args: () => s.object({ tile: s.oneOf(allTiles()), to: s.int({ min: 0 }) }),
    run: ({ tile, to }) => moveTile(tile, to),
  }),
};

// ---------- sql explorer ----------

const sql = {
  'sql.setText': defineTool({
    id: 'sql.setText', group: 'sql', effect: 'view', model: true,
    keywords: ['sql', 'editor', 'write', 'draft', 'query text'],
    summary: "Put SQL in the SQL explorer's editor without running it.",
    args: () => s.object({ sql: s.string() }),
    run: ({ sql }) => useApp.setState({ sqlText: sql }),
  }),
  'sql.run': defineTool({
    id: 'sql.run', group: 'sql', effect: 'view', model: true,
    keywords: ['run sql', 'execute', 'query', 'explorer'],
    summary: "Run SQL in the SQL explorer and show the result there. Without sql, runs the editor's text.",
    args: () => s.object({ sql: s.string() }, ['sql']),
    run: async ({ sql }) => {
      if (sql != null) useApp.setState({ sqlText: sql });
      await runSql(sql);
      const r = useApp.getState().sqlRun;
      if (r && !r.ok) throw new Error(r.blocked ? `Blocked: ${r.reason}` : r.reason);
    },
  }),
  'sql.pin': defineTool({
    id: 'sql.pin', group: 'sql', effect: 'view', model: true,
    keywords: ['pin', 'sql tile', 'save query', 'add to dashboard'],
    summary: "Pin the SQL explorer's last result to the dashboard as a SQL tile.",
    args: () => s.object({ title: s.string({ maxLength: 80 }) }, ['title']),
    run: async ({ title }) => {
      if (!useApp.getState().sqlRun?.ok) throw new Error('Run a query that works first.');
      await pinSql(title?.trim() || 'SQL tile');
    },
  }),
};

export const TOOLS = { ...data, ...answer, ...brief, ...history, ...questionTools, ...layout, ...tile, ...sql };

export type ToolId = keyof typeof TOOLS;
type ArgsOf<K extends ToolId> = (typeof TOOLS)[K] extends Tool<infer A, ToolContext> ? A : never;

/** Tools a caller may see, for the model's catalog and the UI. */
export const toolsFor = (by: Caller) => visibleTo(Object.values(TOOLS) as Tool<unknown, ToolContext>[], by);

/**
 * Groups a prompt's run may use. `questions` stays out: the prompt box only appears once the dashboard
 * is built, and skipping or building changes no record a Proposal could hold back.
 */
export const RUN_GROUPS = ['data', 'answer', 'brief', 'tile', 'layout', 'sql'] as const;
export const RUN_TOOLS = () => toolsFor('model').filter((t) => (RUN_GROUPS as readonly string[]).includes(t.group));

/** A Tool as the model sees it now: its argument schema (enums filled from the current state) and a one-line signature. */
export function describeTool(id: string) {
  const tool = (TOOLS as Record<string, Tool<unknown, ToolContext>>)[id];
  if (!tool) return null;
  const json = tool.args(ctx()).json as { properties?: Record<string, { enum?: unknown[]; type?: string }>; required?: string[] };
  const props = Object.entries(json.properties ?? {});
  // An empty choice means the Tool can't be used right now (e.g. no answers to pin).
  const usable = props.every(([, p]) => !Array.isArray(p.enum) || p.enum.length > 0);
  const sig = props.map(([k, p]) => {
    const opt = json.required?.includes(k) ? '' : '?';
    const type = Array.isArray(p.enum) ? (p.enum.length <= 12 ? p.enum.map((v) => JSON.stringify(v)).join('|') : 'one of the listed ids') : p.type ?? 'value';
    return `${k}${opt}: ${type}`;
  });
  return { id, group: tool.group, effect: tool.effect, summary: tool.summary, json, usable, signature: `${id}(${sig.join(', ')})` };
}

let index: ToolIndex | null = null;
/** Built once: Tools don't change while the app runs. */
export const toolIndex = () => (index ??= buildIndex(RUN_TOOLS()));

/**
 * The one way to act. The UI passes `'user'`; the model's run will pass `'model'`.
 * Arguments are checked against the Tool's schema for both, so a button and a prompt can't drift apart.
 */
export const run = <K extends ToolId>(id: K, args: ArgsOf<K>, by: Caller = 'user'): Promise<ToolResult> => runById(id, args, by);

/** For callers that only know the id at runtime, such as the model's run. Unknown ids are refused. */
export async function runById(id: string, args: unknown, by: Caller): Promise<ToolResult> {
  const tool = (TOOLS as Record<string, Tool<unknown, ToolContext>>)[id];
  const result = await invoke(tool, args, by, ctx());
  logEvent({
    kind: 'tool', source: by === 'user' ? 'You' : by === 'model' ? 'Model' : 'Rule', title: id,
    status: result.ok ? 'ok' : result.refused ? 'blocked' : 'error',
    request: args, response: result.ok ? result.result : undefined, error: result.ok ? undefined : result.error,
  });
  return result;
}

// In Auto, DataPier applies its own readability fixes after each build, as one undo step.
onBuilt('auto-readability-fixes', async () => {
  if (useApp.getState().mode !== 'auto') return;
  const r = await runById('tile.applySuggestions', {}, 'rule');
  const applied = r.ok ? (r.result as { applied: string }[]) : [];
  if (!applied.length) return;
  const what = { logScale: 'used a log scale where a few values dwarf the rest' } as Record<string, string>;
  const kinds = [...new Set(applied.map((a) => what[a.applied] ?? a.applied))];
  note(`To keep the dashboard readable, I ${kinds.join(', ')} (${applied.length} change${applied.length === 1 ? '' : 's'}). ${applied.length === 1 ? 'Undo reverts it.' : 'One Undo reverts them all.'}`);
});

// ---------- prompts ----------

/** The Tiles as prompt rules see them: a title to match words against, and what each can draw. */
export function ruleTiles(): RuleTile[] {
  const titles = new Map(pack().charts(currentBrief()).map((c) => [c.id, c.title]));
  return tiles().map((t) => {
    const type = catalogType(t);
    return {
      id: t.id,
      title: t.view.title || titles.get(t.id) || t.id,
      options: type ? TILE_OPTIONS[type] : t.source.kind !== 'brief' ? ['chart'] : [],
      hidden: !!t.view.hidden,
    };
  });
}

export const titleOf = (id: string) => ruleTiles().find((t) => t.id === id)?.title ?? id;

/** Run a prompt rule's calls as one undo step, then say in the chat what changed. */
export async function runRuleCalls(calls: RuleCall[], understood: string[]) {
  const errors: string[] = [];
  await inOneStep(async () => {
    for (const c of calls) {
      const r = await runById(c.tool, c.args, 'rule');
      if (!r.ok) errors.push(r.error);
    }
  });
  const where = [...new Set(calls.map((c) => c.args.tile).filter((t): t is string => typeof t === 'string'))].map((t) => `"${titleOf(t)}"`);
  if (errors.length) note(`I tried to ${understood.join(' and ')}, but: ${errors.join(' ')}`);
  else note(`Done: ${understood.join(' and ')}${where.length ? ` on ${where.join(', ')}` : ''}. Undo reverts it.`);
}

