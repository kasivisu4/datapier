// Every action in the app, as Tools. The UI calls these through `run`, and so will the model.
// Loading a file and model or privacy settings stay plain store functions: they take a
// File or a secret, and only a person can do them, so they are never offered to the model.
import { databaseName, textSql } from '../core/dialect';
import { readable } from '../core/number';
import { s } from '../core/schema';
import { defineTool, invoke, visibleTo, type Caller, type Tool, type ToolResult } from '../core/tool';
import { PANEL_IDS, PERSONA_IDS } from '../core/personas';
import type { DomainPack } from '../core/pack';
import { PACKS } from '../domain';
import { guardedQuery, query } from '../engine/duckdb';
import { logEvent } from '../app/log';
import { forecast } from '../app/forecast';
import { proposeSetup, setupContext, startSetup, trainingStatus, type Proposed } from '../app/setup';
import { goalsOf } from '../core/setup';
import { isChanged, type Tile } from '../core/layout';
import { AGGREGATES, applyPatch, categoryPatch, cleanPatch, MARKS, NOTE_KINDS, refName, relativePatch, settingsOf, TIME_UNITS, type Channel, type ChartPatch, type ChartSpec, type Note, type Scales, HUE_NAMES, GROUP_SCHEMES, LINEAR, RAMP_SCHEMES, SCALE_TYPES, fitScales, fromOldLook } from '../core/chartSpec';
import { columnOf, notesThatFit } from '../core/chartEdit';
import { drillWhere, partName, zoomable, zoomStep } from '../core/drill';
import type { ChartShape } from '../core/chartShape';
import { quoteIdent } from '../core/pack';
import { andWhere, checkFilter, describeFilter, filterColumn, filterKey, setFilter, type Filter } from '../core/filter';
import { autoTitle, channelName, compile, compileQuery, DRAW_OPTIONS } from '../spec/compile';
import { logScales, suggest, type Suggestion } from '../core/tileFacts';
import type { RuleCall, RuleTile } from '../core/promptRules';
import { columnsOf, endOf, fromRows, gridFor, MIN_WIDTH, placesOf, pullBottom, put, remove, rowsFor, sameGrid, setColumns, settle, SIDES, toIndex, type Box, type Grid, type Side } from '../spec/arrange';
import { buildIndex, type ToolIndex } from '../core/toolIndex';
import {
  addChat, answerScope, narrowing, creditChange, newId, answerTileId, showAnswer, brief as currentBrief, inOneStep, confirmField, editLayout, moveTile, note, onBuilt, openPanel, pack, pinAnswer, pinSql, questions, readableTables, removeTile, runChecks, runSql,
  addChart, dismissSuggestion, fieldTypes, rankQuery, resetTile, setField, setMode, setPersona, setTilePatch, skipAll, tileShape, tileSpec, skipQuestion, switchPack, tiles, undo, useApp, viewFor, type State,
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
      const scope = answerScope(sql);
      const r = await guardedQuery(sql, readableTables(), 'Tool: data.query', READ_ROWS, scope.wrap);
      if (!r.ok) throw new Error(r.blocked ? `Blocked: ${r.reason}` : r.reason);
      return { columns: r.columns, rows: r.rows.slice(0, READ_ROWS), ...(scope.filtered ? { filtered: scope.filtered } : {}) };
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
      sql: s.string({ minLength: 1, description: `One ${databaseName()} SELECT over the view` }),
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
  'answer.forecast': defineTool<{ question: string; measure: string; periods: number }, ToolContext>({
    id: 'answer.forecast', group: 'answer', effect: 'read', model: true,
    keywords: ['predict', 'prediction', 'forecast', 'projection', 'expect', 'will', 'could be', 'would be', 'next month', 'next quarter', 'next year', 'future', 'upcoming'],
    summary: 'Predict a measure for a time the data does not cover. The person\'s model runner works out the numbers and the result is shown as a chart card with a range. The only way to answer a question about the future.',
    args: (c) => s.object({
      question: s.string({ minLength: 1 }),
      measure: s.oneOf(c.pack.measures(c.state.history.present.brief).map((m) => m.id)),
      periods: s.int({ min: 1, max: 36, description: 'How many months past the end of the data (quarters or years if it only has those)' }),
    }),
    run: ({ question, measure, periods }) => forecast(question, measure, periods),
  }),
};

// ---------- model: predictions for each row ----------

const ALGORITHMS = ['auto', 'linear'] as const;
const goals = () => (useApp.getState().profile ? goalsOf(setupContext()).map((g) => g.id) : []);
const inputNames = () => {
  const { profile } = useApp.getState();
  return profile ? [...new Set([...profile.columns.map((c) => c.name), ...(pack().targets?.(currentBrief(), profile) ?? []).flatMap((t) => t.extra.map((x) => x.name))])] : [];
};

const model = {
  'model.propose': defineTool<Proposed, ToolContext>({
    id: 'model.propose', group: 'model', effect: 'read', model: true,
    keywords: ['predict which', 'predict', 'which will', 'likely', 'risk', 'chance', 'probability', 'train', 'model', 'machine learning', 'score each row', 'classify', 'what drives'],
    summary: 'Open a setup for a model that predicts something for each row (which rows end up as a yes, or a number). The person checks it and starts the training. Not for a total or rate in a future month: that is answer.forecast.',
    args: () => s.object({
      target: s.oneOf(goals()),
      yes: s.string({ description: 'Only for a target with categories: the category to predict' }),
      inputs: s.array(s.oneOf(inputNames())),
      algorithm: s.oneOf(ALGORITHMS, 'auto (the default) trains several kinds of model and mixes them; linear is one simple model that is easier to explain'),
      months: s.int({ min: 1, max: 60, description: 'For an outcome that builds up over time: predict it at this many months, e.g. 12 or 24. The nearest age the data covers is used' }),
    }, ['yes', 'inputs', 'algorithm', 'months']),
    run: (args, _c, by) => proposeSetup(args, by === 'user' ? 'user' : 'model'),
  }),
  'model.start': defineTool({
    // Person only: it saves a copy of the chosen columns on their computer.
    id: 'model.start', group: 'model', effect: 'read', model: false,
    keywords: ['start training', 'train'],
    summary: 'Start training the model whose setup is on the dashboard.',
    args: noArgs,
    run: () => startSetup(),
  }),
  'model.status': defineTool({
    id: 'model.status', group: 'model', effect: 'read', model: true,
    keywords: ['training', 'trained', 'how good is the model', 'accuracy', 'is it done', 'result of the model'],
    summary: 'See whether a model is set up, training or done, and how well it did on rows it never saw.',
    args: noArgs,
    run: () => trainingStatus(),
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
  'questions.skipAll': defineTool({
    id: 'questions.skipAll', group: 'questions', effect: 'view', model: true,
    keywords: ['skip all', 'use assumptions', 'stop asking', 'keep assumptions'],
    summary: 'Skip every open question. The dashboard stays on the current assumptions.',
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

/** A row as `layout.arrange` takes it: its columns, each named by its top Tile. */
export interface ArrangedRow { tiles: { tile: string; width?: number; under?: { tile: string }[] }[]; height?: number }

const layout = {
  'layout.openPanel': defineTool({
    id: 'layout.openPanel', group: 'layout', effect: 'view', model: true,
    keywords: ['open', 'show', 'go to', 'tab', 'panel', 'summary', 'trust', 'profile', 'privacy', 'spec'],
    summary: 'Open a Panel: summary (findings, checks, and which definitions are assumed or confirmed, also called trust), dashboard, sql, spec, profile or privacy.',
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
  'layout.arrange': defineTool<{ rows: ArrangedRow[] }, ToolContext>({
    id: 'layout.arrange', group: 'layout', effect: 'view', model: true,
    keywords: ['arrange', 'rearrange', 'layout', 'rows', 'grid', 'two on top', 'one below', 'organize the dashboard', 'tidy', 'stack', 'two columns', 'one chart on the left and two on the right', 'split the screen'],
    summary: 'Arrange the whole dashboard at once: rows from top to bottom, each with its tiles from left to right and their share of the width in percent. A tile can have others under it in the same column, so one tall chart can stand beside two stacked ones. Tiles left out keep their order, below.',
    examples: [
      { prompt: 'one chart on the left and two on the right', args: { rows: [{ tiles: [{ tile: 'rows_by_month' }, { tile: 'rows_by_region', under: [{ tile: 'price_hist' }] }] }] } },
    ],
    args: () => s.object({
      rows: s.array(s.object({
        tiles: s.array(s.object({ tile: s.oneOf(shownTiles()), width: s.int({ min: 1, max: 100, description: 'Percent of the row. Leave out to share equally' }),
          under: s.array(s.object({ tile: s.oneOf(shownTiles()) }), { maxItems: 4, description: 'Tiles below this one in the same column, from top to bottom' }),
        }, ['width', 'under']), { maxItems: 4 }),
        height: s.int({ min: 0, max: 900, description: 'Plot height in pixels. Leave out for automatic' }),
      }, ['height']), { maxItems: 40 }),
    }),
    run: ({ rows }) => {
      const named = rows.flatMap((r) => r.tiles.flatMap((t) => [t, ...(t.under ?? [])].map((x) => x.tile)));
      const twice = named.find((id, i) => named.indexOf(id) !== i);
      if (twice) throw new Error(`"${twice}" is listed twice: a tile can only be in one place.`);
      const top = fromRows(rows.map((r) => ({ height: r.height, columns: r.tiles.map((t) => ({ width: t.width, tiles: [t.tile, ...(t.under ?? []).map((x) => x.tile)] })) })));
      const end = endOf(top);
      return setGrid(settle([...top, ...named.reduce(remove, currentGrid()).map((t) => ({ ...t, y: t.y + end }))]));
    },
  }),
  'layout.grid': defineTool<{ tiles: ({ tile: string } & Box)[] }, ToolContext>({
    id: 'layout.grid', group: 'layout', effect: 'view', model: false,
    keywords: [],
    summary: 'Put every tile in a box on the 12-column grid: what dragging a chart or one of its edges does.',
    args: () => s.object({
      tiles: s.array(s.object({ tile: s.oneOf(shownTiles()), x: s.int({ min: 0, max: 11 }), y: s.int({ min: 0, max: 5000 }), w: s.int({ min: 1, max: 12 }), h: s.int({ min: 0, max: 60 }) }), { maxItems: 200 }),
    }),
    run: ({ tiles: list }) => setGrid(settle(list.map(({ tile, ...box }) => ({ id: tile, ...box, ...(box.h ? {} : { auto: true }) })))),
  }),
  'layout.removeTile': defineTool<{ tile: string }, ToolContext>({
    id: 'layout.removeTile', group: 'layout', effect: 'view', model: true,
    keywords: ['remove', 'delete', 'unpin', 'tile', 'close'],
    summary: 'Remove a pinned SQL or answer tile. Charts built from the Brief can only be hidden.',
    args: () => s.object({ tile: s.oneOf(tiles().filter((t) => t.source.kind !== 'brief').map((t) => t.id)) }),
    // Its neighbours take its room, if they can, before it goes.
    run: ({ tile }) => inOneStep(async () => { if (isPlaced()) await setGrid(remove(currentGrid(), tile)); await removeTile(tile); }),
  }),
};

// ---------- tile: how one Tile is drawn ----------

/** The drawn shape behind a Tile, or null for SQL and answer tiles and charts that can't be drawn. */
const shapeType = (t: Tile) => tileShape(t)?.type ?? null;
const isHidden = (t: Tile) => settingsOf(tileSpec(t)).hidden;
/** Tiles that can draw this view setting. */
const tilesWith = (option: (typeof DRAW_OPTIONS)[keyof typeof DRAW_OPTIONS][number]) => tiles().filter((t) => { const type = shapeType(t); return type != null && DRAW_OPTIONS[type].includes(option); }).map((t) => t.id);
const allTiles = () => tiles().map((t) => t.id);
/** Whether Tiles have boxes on the grid yet. Until one is moved, they flow two to a row, each with its own share. */
const isPlaced = () => tiles().some((t) => !isHidden(t) && t.patch.look?.at);
/** The dashboard's grid on a wide page. Heights nobody chose stay open: what is drawn decides them. */
const currentGrid = (): Grid => gridFor(tiles().map((t) => { const { at, width, height } = tileSpec(t).look ?? {}; return { id: t.id, at, width, height, gone: isHidden(t) }; }), 1200);
const setGrid = async (grid: Grid) => { if (!sameGrid(grid, currentGrid()) || !isPlaced()) await editLayout({ type: 'arrange', tiles: placesOf(grid) }); };

/** Give a Tile a width (percent), a plot height (pixels, 0 for automatic), or both. */
async function sizeTile(id: string, width?: number, height?: number) {
  const t = tiles().find((x) => x.id === id)!;
  // Hidden, its size waits for it. With nothing placed yet, half and full widths still flow with the rest.
  if (isHidden(t) || (!isPlaced() && (!width || width === 50 || width === 100))) {
    return setTilePatch(id, { look: { ...(width ? { width } : {}), ...(height !== undefined ? { height } : {}) } });
  }
  let grid = currentGrid();
  if (width) grid = setColumns(grid, id, columnsOf(width));
  if (height) grid = pullBottom(grid, id, rowsFor(height));
  else if (height === 0) grid = grid.map((x) => (x.id === id ? { ...x, auto: true } : x));
  // `auto` isn't part of where a Tile is, so it is stored even when nothing moved.
  return height === 0 ? editLayout({ type: 'arrange', tiles: placesOf(grid) }) : setGrid(grid);
}
const shownTiles = () => tiles().filter((t) => !isHidden(t)).map((t) => t.id);

/** Readability fixes for a Tile, from its Tile facts. Fixed rules, no model. */
export function suggestionsFor(t: Tile): Suggestion[] {
  const type = shapeType(t);
  const facts = useApp.getState().tileFacts[t.id];
  return type && facts ? suggest(type, facts, { scale: settingsOf(tileSpec(t)).scale, dismissed: t.dismissed }) : [];
}
const withSuggestions = (applicable: boolean) =>
  tiles().filter((t) => !isHidden(t) && suggestionsFor(t).some((x) => !applicable || x.patch)).map((t) => t.id);
const SUGGESTION_IDS = ['logScale', 'splitValues'] as const;

/** What "log scale" means for a Tile: a histogram can spread out its numbers or its rows. */
function logOf(t: Tile): Scales {
  const facts = useApp.getState().tileFacts[t.id];
  return logScales(facts?.kind === 'distribution' ? facts : undefined);
}

/** Change the category channel's order or limit; only bar charts have one. */
function onCategory(spec: ChartSpec, change: { top?: number; sort?: 'value' | 'label' }): ChartPatch {
  const p = categoryPatch(spec, change);
  if (!p) throw new Error('This chart has no categories to limit or sort.');
  return p;
}

function viewTool<A extends { tile: string }>(o: {
  id: string; summary: string; keywords: string[]; value: (c: ToolContext) => ReturnType<typeof s.object>;
  /** The change, as a Chart spec patch, given the Tile's current spec. */
  patch: (a: A, spec: ChartSpec, tile: Tile) => ChartPatch;
}) {
  return defineTool<A, ToolContext>({
    id: o.id, group: 'tile', effect: 'view', model: true, keywords: o.keywords, summary: o.summary,
    args: o.value as never,
    run: (a) => {
      const t = tiles().find((x) => x.id === a.tile);
      if (!t) throw new Error(`There is no tile "${a.tile}".`);
      return setTilePatch(a.tile, o.patch(a, tileSpec(t), t));
    },
  });
}

const tile = {
  'tile.scale': viewTool<{ tile: string; scale: (typeof SCALE_TYPES)[number] }>({
    id: 'tile.scale', keywords: ['log scale', 'linear', 'square root', 'scale', 'skewed', 'huge values', 'outliers'],
    summary: "Use a linear, square root or log scale for a chart's values.",
    value: () => s.object({ tile: s.oneOf(tilesWith('scale')), scale: s.oneOf(SCALE_TYPES) }),
    patch: (a, _spec, t) => ({ scales: a.scale === 'log' ? { ...LINEAR, ...logOf(t) } : { ...LINEAR, value: { type: a.scale } } }),
  }),
  'tile.topN': viewTool<{ tile: string; n?: number }>({
    id: 'tile.topN', keywords: ['top', 'top 10', 'only the largest', 'too many categories', 'limit', 'show all'],
    summary: 'Show only the N largest categories in a chart. Leave out n to show every category. Charts with more than 25 categories show the largest 25 by default.',
    value: () => s.object({ tile: s.oneOf(tilesWith('topN')), n: s.int({ min: 1, max: 100 }) }, ['n']),
    // 0 means "every category", chosen on purpose, so the default cap no longer applies.
    patch: (a, spec) => onCategory(spec, { top: a.n ?? 0 }),
  }),
  'tile.sort': viewTool<{ tile: string; by: 'value' | 'label' }>({
    id: 'tile.sort', keywords: ['sort', 'order by', 'largest first', 'alphabetical'],
    summary: "Sort a chart's categories by value or by label.",
    value: () => s.object({ tile: s.oneOf(tilesWith('sort')), by: s.oneOf(['value', 'label'] as const) }),
    patch: (a, spec) => onCategory(spec, { sort: a.by }),
  }),
  'tile.labels': viewTool<{ tile: string; labels: 'auto' | 'rotate' | 'hide' }>({
    id: 'tile.labels', keywords: ['labels', 'axis labels', 'rotate', 'unreadable', 'overlapping', 'hide labels'],
    summary: "Rotate or hide a chart's axis labels, or put them back.",
    value: () => s.object({ tile: s.oneOf(tilesWith('labels')), labels: s.oneOf(['auto', 'rotate', 'hide'] as const) }),
    patch: (a) => ({ look: { labels: a.labels } }),
  }),
  'tile.title': viewTool<{ tile: string; title?: string }>({
    id: 'tile.title', keywords: ['title', 'rename', 'call it', 'heading'],
    summary: "Change a tile's title. Leave out title to use the original.",
    value: () => s.object({ tile: s.oneOf(allTiles()), title: s.string({ maxLength: 80 }) }, ['title']),
    patch: (a) => ({ title: a.title?.trim() || null }),
  }),
  'tile.size': defineTool<{ tile: string; width?: number; height?: number }, ToolContext>({
    id: 'tile.size', group: 'tile', effect: 'view', model: true, keywords: ['size', 'bigger', 'larger', 'increase size', 'wider', 'full width', 'own row', 'one per row', 'separate rows', 'smaller', 'half', 'side by side', 'taller', 'shorter', 'height', 'width', 'percent', 'third'],
    summary: 'Change how wide or tall a tile is. width: its share of the dashboard in percent. 100 is the whole width (bigger), 50 is half (the default, two side by side), 33 a third. height: the plot height in pixels, 0 for automatic. Only this tile gets taller; the ones under it move down.',
    args: () => s.object({ tile: s.oneOf(allTiles()), width: s.int({ min: MIN_WIDTH, max: 100 }), height: s.int({ min: 0, max: 900 }) }, ['width', 'height']),
    run: ({ tile, width, height }) => sizeTile(tile, width, height),
  }),
  'tile.hide': viewTool<{ tile: string; hidden: 'yes' | 'no' }>({
    id: 'tile.hide', keywords: ['hide', 'show', 'remove chart', 'bring back', 'unhide'],
    summary: 'Hide a tile from the dashboard, or show it again.',
    value: () => s.object({ tile: s.oneOf(allTiles()), hidden: s.oneOf(['yes', 'no'] as const) }),
    patch: (a) => ({ look: { hidden: a.hidden === 'yes' } }),
  }),
  'tile.chart': viewTool<{ tile: string; chart: 'line' | 'bar' | 'table' | 'number' }>({
    id: 'tile.chart', keywords: ['chart type', 'line chart', 'bar chart', 'table', 'number', 'make this a'],
    summary: 'Draw a SQL or answer tile as a line, bar, table or single number.',
    value: () => s.object({ tile: s.oneOf(tiles().filter((t) => t.source.kind !== 'brief').map((t) => t.id)), chart: s.oneOf(['line', 'bar', 'table', 'number'] as const) }),
    patch: (a) => ({ mark: a.chart }),
  }),
  'tile.dots': viewTool<{ tile: string; dots: 'yes' | 'no' }>({
    id: 'tile.dots', keywords: ['dot plot', 'dots', 'points', 'bars'],
    summary: 'Draw a category chart as dots (axis zoomed to the data, overall value marked) or back as bars.',
    value: () => s.object({ tile: s.oneOf(tilesWith('dots')), dots: s.oneOf(['yes', 'no'] as const) }),
    patch: (a) => ({ mark: a.dots === 'yes' ? 'point' : 'bar' }),
  }),
  'tile.relative': viewTool<{ tile: string; relative: 'average' | 'none' }>({
    id: 'tile.relative', keywords: ['vs average', 'differences', 'above average', 'below average', 'relative'],
    summary: "Show a category chart's values as differences from the average (for sums and counts, the average per category), or as they are.",
    value: () => s.object({ tile: s.oneOf(tilesWith('relative')), relative: s.oneOf(['average', 'none'] as const) }),
    patch: (a, spec) => {
      const p = relativePatch(spec, a.relative === 'average');
      if (!p) throw new Error('This chart has no value to compare with the average.');
      return p;
    },
  }),
  'tile.applySuggestions': defineTool<{ tile?: string; suggestion?: (typeof SUGGESTION_IDS)[number] }, ToolContext>({
    id: 'tile.applySuggestions', group: 'tile', effect: 'view', model: true,
    keywords: ['fix', 'readable', 'clean up', 'suggestions', 'apply', 'too crowded', 'make it readable'],
    summary: "Apply the readability fixes DataPier suggests, for one tile or all. One undo step.",
    args: () => s.object({ tile: s.oneOf(withSuggestions(true)), suggestion: s.oneOf(SUGGESTION_IDS) }, ['tile', 'suggestion']),
    run: async ({ tile, suggestion }) => {
      const fixes = tiles()
        .filter((t) => (tile ? t.id === tile : !isHidden(t)))
        .flatMap((t) => suggestionsFor(t).filter((x) => x.patch && (!suggestion || x.id === suggestion)).map((x) => ({ tile: t, fix: x })));
      if (!fixes.length) return [];
      await editLayout(...fixes.map(({ tile: t, fix }) => ({ type: 'spec' as const, tile: t.id, patch: fix.patch! })));
      return fixes.map(({ tile: t, fix }) => ({ tile: t.id, applied: fix.id }));
    },
  }),
  'tile.dismissSuggestion': defineTool<{ tile: string; suggestion: (typeof SUGGESTION_IDS)[number] }, ToolContext>({
    id: 'tile.dismissSuggestion', group: 'tile', effect: 'view', model: true,
    keywords: ['dismiss', 'ignore', 'no thanks', 'stop suggesting'],
    summary: 'Turn down a suggestion for a tile, so it is not shown again.',
    args: () => s.object({ tile: s.oneOf(withSuggestions(false)), suggestion: s.oneOf(SUGGESTION_IDS) }),
    run: ({ tile, suggestion }) => dismissSuggestion(tile, suggestion),
  }),
  'tile.reset': defineTool<{ tile: string }, ToolContext>({
    id: 'tile.reset', group: 'tile', effect: 'view', model: true,
    keywords: ['reset', 'back to default', 'original', 'undo my changes to this chart', 'start over'],
    summary: 'Put a chart back the way its Domain pack draws it, dropping every change to it.',
    // A chart someone added is nothing but its changes: there is no original to go back to.
    args: () => s.object({ tile: s.oneOf(tiles().filter((t) => t.source.kind === 'brief' && isChanged(t)).map((t) => t.id)) }),
    run: ({ tile }) => resetTile(tile),
  }),
  'tile.move': defineTool<{ tile: string; to: number }, ToolContext>({
    id: 'tile.move', group: 'tile', effect: 'view', model: true,
    keywords: ['move', 'reorder', 'first', 'put at the top', 'swap'],
    summary: 'Move a tile to a position on the dashboard, counting from 0.',
    args: () => s.object({ tile: s.oneOf(allTiles()), to: s.int({ min: 0 }) }),
    run: ({ tile, to }) => {
      const all = tiles();
      if (!isPlaced() || isHidden(all.find((t) => t.id === tile)!)) return moveTile(tile, to);
      return setGrid(toIndex(currentGrid(), tile, all.filter((t) => t.id !== tile).slice(0, to).filter((t) => !isHidden(t)).length));
    },
  }),
  'tile.place': defineTool<{ tile: string; on: string; side: Side }, ToolContext>({
    id: 'tile.place', group: 'tile', effect: 'view', model: true,
    keywords: ['next to', 'beside', 'side by side with', 'swap with', 'above', 'below', 'under', 'on top of', 'stack', 'same column', 'drag', 'place', 'arrange'],
    summary: 'Put a tile next to another one. above or below: in the same column, as wide as it. left or right: beside it, sharing its width. swap: the two trade places. To give a tile the whole width, use tile.size.',
    args: () => s.object({ tile: s.oneOf(shownTiles()), on: s.oneOf(shownTiles(), 'The tile to put it next to'), side: s.oneOf(SIDES) }),
    run: ({ tile, on, side }) => setGrid(put(currentGrid(), tile, on, side)),
  }),
};

// ---------- chart: what a chart shows, as a Chart spec ----------

/** One of the listed values, or free text when there are none (an empty enum would be an invalid schema). */
const choice = (values: readonly string[], description?: string) => (values.length ? s.oneOf(values, description) : s.string({ description }));

/** A channel: exactly one of role, field or measure, plus how to show it. */
function channelSchema() {
  const b = currentBrief();
  const roles = b.order.filter((id) => b.fields[id].kind === 'role' && b.fields[id].value);
  return s.object({
    role: choice(roles, 'A Brief role: follows the Brief'),
    field: choice(Object.keys(fieldTypes()), 'A column of the view, pinned'),
    measure: choice(pack().measures(b).map((m) => m.id), 'A governed number the pack publishes'),
    aggregate: s.oneOf(AGGREGATES, 'For a field shown as a value: how values combine'),
    time: s.oneOf(TIME_UNITS, 'For a date: group by this unit'),
    bin: s.int({ min: 2, max: 200, description: 'For a number on a histogram: how many bins' }),
    sort: s.oneOf(['value', 'label'] as const, 'For a category: largest first, or by name'),
    top: s.int({ min: 0, max: 500, description: 'For a category: the largest N; 0 means all' }),
    label: s.string({ maxLength: 80 }),
    relative: s.oneOf(['average'] as const, 'For a value: show the difference from the average (for sums and counts, the average per category)'),
  }, ['role', 'field', 'measure', 'aggregate', 'time', 'bin', 'sort', 'top', 'label', 'relative']);
}

const end = (which: string) => s.nullable(s.number({ description: `${which}, in the measure's own units; null for automatic` }));

function scalesSchema() {
  return s.object({
    value: s.object({
      type: s.oneOf(SCALE_TYPES, 'log for values that differ by tens or thousands of times'),
      min: end('Where the axis starts'), max: end('Where the axis ends'),
      zero: s.nullable(s.bool('For a line or dots: reach down to zero (true) or fit the data (false)')),
    }, ['type', 'min', 'max', 'zero']),
    rows: s.object({ type: s.oneOf(SCALE_TYPES), max: end('Where the axis ends') }, ['type', 'max']),
    color: s.object({ scheme: s.nullable(s.oneOf([...GROUP_SCHEMES, ...RAMP_SCHEMES], `For groups: ${GROUP_SCHEMES.join(', ')}. For a number: ${RAMP_SCHEMES.join(', ')}`)) }, ['scheme']),
  }, ['value', 'rows', 'color']);
}

function lookSchema() {
  return s.object({
    scale: s.oneOf(['linear', 'log'] as const, 'Older way to write scales.value.type'),
    labels: s.oneOf(['auto', 'rotate', 'hide'] as const),
    hue: s.oneOf(HUE_NAMES),
    area: s.bool(),
    curve: s.oneOf(['straight', 'smooth'] as const),
    grid: s.bool(),
    as: s.nullable(s.oneOf(['list'] as const, 'On a bar chart without color: draw it as a list, a row per category with its value, its share of rows and a tick box that selects it on the other charts. Good for picking a few of many categories. null draws bars again')),
    width: s.int({ min: MIN_WIDTH, max: 100, description: 'Share of its row in percent: 100 a whole row, 50 half' }),
    height: s.int({ min: 0, max: 900, description: 'Plot height in pixels, 0 for automatic' }),
    hidden: s.bool(),
  }, ['scale', 'labels', 'hue', 'area', 'curve', 'grid', 'as', 'width', 'height', 'hidden']);
}

/** Check a channel names exactly one thing to draw. */
function checkRefs(spec: ChartPatch) {
  for (const k of ['x', 'y', 'color'] as const) {
    const c = spec[k] as Record<string, unknown> | null | undefined;
    if (!c) continue;
    const named = ['role', 'field', 'measure'].filter((r) => c[r] !== undefined);
    if (named.length !== 1) throw new Error(`${k} must name exactly one of role, field or measure${named.length ? `; it names ${named.join(' and ')}` : ''}.`);
  }
}

/** Compile a spec as it would be drawn; throw the compiler's message (which says how to fix it) if it can't be. */
function checkDrawable(spec: ChartSpec) {
  const ctx = { brief: currentBrief(), measures: pack().measures(currentBrief()), fields: fieldTypes(), view: pack().viewName };
  const out = spec.mark === 'number' || spec.mark === 'table' ? compileQuery(spec, ctx, pack().viewName) : compile(spec, ctx);
  if (!out.ok) throw new Error(out.error);
}

/** Describe what a chart now shows, in the result the model reads. */
const shows = (spec: ChartSpec) => [spec.mark, ...(['x', 'y', 'color'] as const).flatMap((k) => (spec[k] ? [`${k}=${refName(spec[k]!)}${spec[k]!.aggregate ? ` (${spec[k]!.aggregate})` : ''}${spec[k]!.time ? ` by ${spec[k]!.time}` : ''}`] : []))].join(' ');

const chartTiles = () => tiles().filter((t) => t.source.kind === 'brief' || t.source.kind === 'chart').map((t) => t.id);

const chart = {
  'chart.update': defineTool<{ tile: string; spec: ChartPatch }, ToolContext>({
    id: 'chart.update', group: 'chart', effect: 'view', model: true,
    // Everything the one-setting Tools answered to, since this one replaces them for the model.
    keywords: ['change chart', 'instead of', 'by', 'w.r.t', 'per', 'group by', 'average', 'total', 'count', 'plot', 'show', 'switch to', 'line chart', 'bar chart', 'color by', 'split by',
      'top', 'only the largest', 'too many categories', 'limit', 'show all', 'log scale', 'linear', 'square root', 'axis range', 'start at zero', 'color scheme', 'palette', 'heat', 'skewed', 'huge values', 'outliers',
      'sort', 'order by', 'largest first', 'alphabetical', 'labels', 'axis labels', 'rotate', 'unreadable', 'overlapping',
      'title', 'rename', 'call it', 'size', 'bigger', 'larger', 'increase size', 'wider', 'full width', 'own row', 'separate rows', 'smaller', 'side by side',
      'orange', 'green', 'red', 'area chart', 'shade', 'smooth', 'curved', 'grid lines', 'all similar', 'all the same', 'close together', 'hard to see', 'difficult to understand', 'differences', 'above average', 'below average', 'compare to average', 'dot plot', 'list', 'as a list', 'checkboxes', 'tick boxes', 'pick', 'choose', 'picker', 'facet', 'interactive', 'select some'],
    summary: 'Change what a chart shows or how it looks: a patch to its Chart spec. A channel given replaces that whole channel; null removes it; scales and look merge. scales.value is the axis of the value, whichever way the chart lies; scales.rows the row count of a histogram. color takes a category, or on bars and dots a number. look.as "list" draws a bar chart as a list of its categories with tick boxes: the person ticks some and every other chart follows, without saving a Filter. Checked before it applies. For narrowing rows to values already named ("only A and B", "without X"), use filter.set.',
    examples: [
      // Examples stay domain-neutral: they teach the shape of a change, not a field.
      { prompt: 'change orders by price to average price by region', args: { tile: 'price_hist', spec: { mark: 'bar', y: { field: 'region', sort: 'value' }, x: { field: 'price', aggregate: 'mean' }, title: 'Average price by region' } } },
      { prompt: 'show only the top 10 and use a log scale', args: { tile: 'by_category', spec: { y: { role: 'category', top: 10 }, scales: { value: { type: 'log' } } } } },
      { prompt: 'start the axis at 20 and color the dots by average price', args: { tile: 'score_by_category', spec: { scales: { value: { min: 20 } }, color: { field: 'price', aggregate: 'mean' } } } },
      { prompt: 'the values are all about the same, make the differences visible', args: { tile: 'avg_by_category', spec: { mark: 'point' } } },
      { prompt: 'which are above or below average? show differences', args: { tile: 'avg_by_category', spec: { y: { field: 'price', aggregate: 'mean', relative: 'average' } } } },
      { prompt: 'by year instead of month, colored by channel', args: { tile: 'rows_by_month', spec: { x: { field: 'order_date', time: 'year' }, color: { field: 'channel' } } } },
      { prompt: 'let me pick a few regions and see how everything changes', args: { tile: 'total_by_region', spec: { look: { as: 'list' } } } },
    ],
    // The schema allows any of role/field/measure; checkRefs requires exactly one.
    args: (() => s.object({
      tile: s.oneOf(chartTiles()),
      spec: s.object({
        mark: s.oneOf(MARKS),
        x: s.nullable(channelSchema()), y: s.nullable(channelSchema()), color: s.nullable(channelSchema()),
        title: s.nullable(s.string({ maxLength: 80 })),
        scales: scalesSchema(), look: lookSchema(),
      }, ['mark', 'x', 'y', 'color', 'title', 'scales', 'look']),
    })) as never,
    run: async ({ tile, spec: given }) => {
      checkRefs(given);
      const t = tiles().find((x) => x.id === tile)!;
      const spec = fitScales(tileSpec(t), fromOldLook(given, () => logOf(t)));
      // Changing what a chart shows makes its old title wrong: unless a title is given, write one from the spec.
      const ctx = { brief: currentBrief(), measures: pack().measures(currentBrief()), fields: fieldTypes(), view: pack().viewName };
      const current = tileSpec(t);
      // A re-plot is a change to what is drawn, not a channel resent as it was (models often resend x).
      const what = (c?: Channel | null) => (c ? JSON.stringify([refName(c), c.aggregate, c.time, c.bin]) : '');
      // Bars, dots and lines show the same thing; only a mark that changes what is shown counts.
      const sameKind = (m?: string) => (m === 'point' || m === 'line' ? 'bar' : m);
      const replots = (spec.mark !== undefined && sameKind(spec.mark) !== sameKind(current.mark)) || (['x', 'y'] as const).some((k) => k in spec && what(spec[k]) !== what(current[k]));
      const draft = applyPatch(current, spec);
      const hue = spec.look?.hue;
      if (hue && draft.color && hue !== current.look?.hue) throw new Error(`This chart is colored by ${channelName(draft.color, ctx)}, so it can't be all ${hue}. Choose other colors with scales.color.scheme, or set color to null for one color.`);
      // Only adding color keeps the title and says so; any other re-plot gets a title from the spec.
      const plain = current.title?.replace(/, colored by .*$/, '');
      const colorOnly = !replots && 'color' in spec && plain ? `${plain}${spec.color ? `, colored by ${channelName(spec.color, ctx)}` : ''}` : undefined;
      const titled: ChartPatch = 'title' in spec ? spec : replots ? { ...spec, title: autoTitle(draft, ctx) ?? null } : colorOnly ? { ...spec, title: colorOnly } : spec;
      // Notes the new kind of chart can't draw go with the old one.
      const notes = notesThatFit(draft);
      const whole: ChartPatch = notes.length < (draft.notes?.length ?? 0) ? { ...titled, notes: notes.length ? notes : null } : titled;
      // A size is a place on the dashboard, which other tiles have a say in.
      const { width, height, ...look } = whole.look ?? {};
      const patch: ChartPatch = whole.look ? { ...whole, look } : whole;
      const next = applyPatch(tileSpec(t), patch);
      try {
        checkDrawable(next);
      } catch (e) {
        // A patch replaces only the channels it names. Changing one of x/y leaves the other as it was,
        // which is often what made the chart impossible (two categories, or two values).
        const only = (['x', 'y'] as const).filter((k) => k in spec);
        if (only.length === 1) {
          const other = only[0] === 'x' ? 'y' : 'x';
          const kept = current[other];
          const was = current[only[0]];
          throw new Error(`${(e as Error).message} This change sets only ${only[0]}; ${other} is still ${kept ? JSON.stringify(kept) : 'empty'}${was ? `, and ${only[0]} was ${JSON.stringify(was)}` : ''}. To change how a value is shown (such as relative), keep its field and aggregate and add the option. To swap what the chart shows, send x and y together.`);
        }
        throw e;
      }
      await inOneStep(async () => {
        await setTilePatch(tile, patch);
        if (width || height !== undefined) await sizeTile(tile, width, height);
      });
      return { tile, shows: shows(next), title: next.title };
    },
  }),
  'chart.zoom': defineTool<{ tile: string; min?: string; max?: string; keep?: number }, ToolContext>({
    id: 'chart.zoom', group: 'chart', effect: 'view', model: true,
    keywords: ['zoom', 'zoom in', 'zoom out', 'drill', 'drill down', 'drilldown', 'look inside', 'days of', 'closer look'],
    summary: 'Zoom a chart of dates or a histogram in on a part of it (a month into its days, a range of numbers into narrower bars), or back out. The rest of the dashboard shows the same part. From min up to but not including max; dates as YYYY-MM-DD. Without min and max it goes back out; keep is how many zoom steps stay (0 = the whole chart).',
    examples: [
      { prompt: 'zoom in on June 2014', args: { tile: 'rows_by_month', min: '2014-06-01', max: '2014-07-01' } },
      { prompt: 'zoom back out', args: { tile: 'rows_by_month', keep: 0 } },
    ],
    args: (() => s.object({ tile: s.oneOf(chartTiles()), min: s.string({ maxLength: 40, description: 'where it starts, included: a number or an ISO date' }), max: s.string({ maxLength: 40, description: 'where it ends, not included' }), keep: s.int({ min: 0, max: 20 }) }, ['min', 'max', 'keep'])) as never,
    run: async ({ tile, min, max, keep }) => {
      const t = tiles().find((x) => x.id === tile)!;
      const spec = tileSpec(t);
      const steps = spec.drill ?? [];
      const inwards = min !== undefined || max !== undefined;
      const stay = steps.slice(0, keep ?? (inwards ? steps.length : 0));
      if (!inwards) {
        await setTilePatch(tile, { drill: stay.length ? stay : null });
        return { tile, zoomed: stay.length ? partName(stay.at(-1)!) : 'all the way out' };
      }
      if (min === undefined || max === undefined) throw new Error('Zooming in needs both min and max.');
      const c = { brief: currentBrief(), measures: pack().measures(currentBrief()), fields: fieldTypes(), derived: pack().derivedColumns };
      const from: ChartSpec = { ...spec, drill: stay };
      const where = zoomable(from, c);
      if (!where) throw new Error('Only a histogram, or bars and lines over dates, can be zoomed in on.');
      const numbers = where.unit === null;
      if ([min, max].some((v) => (numbers ? v.trim() === '' || !Number.isFinite(Number(v)) : !/^\d{4}-\d{2}-\d{2}/.test(v) || Number.isNaN(Date.parse(v.slice(0, 10)))))) {
        throw new Error(numbers ? 'This chart is over numbers: min and max must be numbers.' : 'This chart is over dates: min and max must be dates, as YYYY-MM-DD.');
      }
      const step = zoomStep(from, numbers ? { min: Number(min), max: Number(max) } : { min, max }, c);
      if (!step) throw new Error('There is nothing finer to see there.');
      const next: ChartSpec = { ...spec, drill: [...stay, step] };
      const column = columnOf(step.channel, c.brief)!;
      const [row] = await query(`SELECT count(DISTINCT ${quoteIdent(column)}) AS n FROM ${quoteIdent(pack().viewName)} ${andWhere(narrowing(tile).where, drillWhere(next, c))}`, `Zoom: ${tile}`);
      const n = Number(row?.n ?? 0);
      if (n === 0) throw new Error(`There are no rows in ${partName(step)}.`);
      if (n === 1 && numbers) throw new Error(`Every row in ${partName(step)} has the same value, so there is nothing more to see.`);
      await setTilePatch(tile, { drill: next.drill });
      return { tile, zoomed: partName(step), ...(step.channel.time ? { by: step.channel.time } : {}) };
    },
  }),
  'chart.create': defineTool<{ title: string; spec: ChartPatch & { mark: ChartSpec['mark'] } }, ToolContext>({
    id: 'chart.create', group: 'chart', effect: 'view', model: true,
    keywords: ['new chart', 'add a chart', 'another chart', 'create', 'also show', 'plot', 'chart of', 'breakdown'],
    summary: 'Add a new chart to the dashboard from a Chart spec. Checked before it is added.',
    examples: [
      { prompt: 'add a chart of average price by category', args: { title: 'Average price by category', spec: { mark: 'bar', y: { role: 'category', top: 15 }, x: { field: 'price', aggregate: 'mean' } } } },
      { prompt: 'add the total as a single number', args: { title: 'Total', spec: { mark: 'number', y: { measure: 'total' } } } },
    ],
    args: (() => s.object({
      title: s.string({ minLength: 1, maxLength: 80 }),
      spec: s.object({
        mark: s.oneOf(MARKS),
        x: channelSchema(), y: channelSchema(), color: channelSchema(),
        scales: scalesSchema(), look: lookSchema(),
      }, ['x', 'y', 'color', 'scales', 'look']),
    })) as never,
    run: async ({ title, spec: given }) => {
      checkRefs(given);
      const spec = { ...fromOldLook(given, () => logScales()), mark: given.mark };
      const full = applyPatch({ mark: spec.mark }, { ...spec, title });
      checkDrawable(full);
      const id = await addChart(cleanPatch({ ...spec, title }));
      return { tile: id, shows: shows(full) };
    },
  }),
};

// ---------- chart.annotate: notes on a chart ----------

/** One note as the model writes it: a flat object (easier for small models than a union), made a Note on run. */
interface NoteArgs { kind: 'highlight' | 'callout' | 'line'; top?: number; bottom?: number; categories?: string[]; category?: string; text?: string; value?: number; overall?: boolean; label?: string }

function toNote(a: NoteArgs): Note {
  if (a.kind === 'highlight') return { kind: 'highlight', ...(a.top ? { top: a.top } : {}), ...(a.bottom ? { bottom: a.bottom } : {}), ...(a.categories?.length ? { categories: a.categories } : {}) };
  if (a.kind === 'callout') {
    if (!a.category || !a.text) throw new Error('A callout needs a category and a short text.');
    return { kind: 'callout', category: a.category, text: a.text };
  }
  if (!a.label || (a.value === undefined && !a.overall)) throw new Error('A line needs a label, and a value or overall: true.');
  return { kind: 'line', value: a.overall ? 'overall' : a.value!, label: a.label };
}

/**
 * A line far outside a chart's values squashes them into a sliver: refuse it and say where the values are.
 * Values are in the measure's own units; on a chart of differences they are compared after taking the overall away.
 */
async function checkLinesFit(shape: ChartShape, notes: Note[], tile: string, by: Caller) {
  const at = notes.flatMap((n) => (n.kind === 'line' && typeof n.value === 'number' ? [n.value] : []));
  const rq = at.length ? rankQuery(shape, viewFor(tile)) : null;
  if (!rq) return;
  const o = shape.overall;
  const [r] = await query(`SELECT min(v) AS lo, max(v) AS hi${o ? `, (SELECT ${o.sql} FROM ${o.view}) AS o` : ''} FROM (${rq})`, `Check note lines: ${tile}`);
  const base = o?.relative ? Number(r.o) : 0;
  // Bars and differences start from zero; a dot plot's axis is zoomed to its dots.
  const fromZero = shape.type !== 'dot-plot' || !!o?.relative;
  const lo = Math.min(Number(r.lo), fromZero ? 0 : Infinity);
  const hi = Math.max(Number(r.hi), fromZero ? 0 : -Infinity);
  const span = hi - lo || Math.abs(hi) || 1;
  const fmt = (x: number) => readable(x);
  for (const v of at) {
    const pos = v - base;
    if (pos >= lo - 2 * span && pos <= hi + 2 * span) continue;
    throw new Error(`A line at ${fmt(v)} would sit far outside this chart's values (${fmt(Number(r.lo) + base)} to ${fmt(Number(r.hi) + base)}, in the measure's own units) and squash them.`
      + (o?.relative ? ` The chart shows differences from the ${o.per ? `average per ${o.per}` : 'overall value'}, ${fmt(base)}.` : '')
      + (by === 'user' ? ' Choose a value nearer to them.' : ' For the average, use overall: true instead of a number. Otherwise ask the person for a value in that range.'));
  }
}

const annotate = {
  'chart.annotate': defineTool<{ tile: string; notes?: NoteArgs[]; clear?: boolean }, ToolContext>({
    id: 'chart.annotate', group: 'chart', effect: 'view', model: true,
    keywords: ['annotate', 'annotation', 'highlight', 'point out', 'mark', 'call out', 'callout', 'label', 'note', 'emphasize', 'target line', 'threshold', 'goal', 'benchmark', 'highest', 'lowest', 'best', 'worst', 'outlier'],
    summary: 'Add notes to a chart: highlight categories (top/bottom N or by name, values printed from the data), a short callout beside one category, or a labelled line at a value. Note text may not contain numbers: numbers come from the data.',
    examples: [
      { prompt: 'point out the highest and the lowest', args: { tile: 'avg_by_region', notes: [{ kind: 'highlight', top: 1, bottom: 1 }] } },
      { prompt: 'mark the north region as our focus and add a target line at 50', args: { tile: 'avg_by_region', notes: [{ kind: 'callout', category: 'North', text: 'Our focus' }, { kind: 'line', value: 50, label: 'Target' }] } },
    ],
    args: () => s.object({
      tile: s.oneOf(chartTiles()),
      notes: s.array(s.object({
        kind: s.oneOf(NOTE_KINDS),
        top: s.int({ min: 1, max: 20, description: 'highlight: the N largest' }),
        bottom: s.int({ min: 1, max: 20, description: 'highlight: the N smallest' }),
        categories: s.array(s.string({ maxLength: 80 }), { maxItems: 10, description: 'highlight: categories by name' }),
        category: s.string({ maxLength: 80, description: 'callout: the category it sits beside' }),
        text: s.string({ maxLength: 40, description: 'callout: a few words, no numbers' }),
        value: s.number({ description: "line: a number the person gave (a target or threshold), in the measure's own units, even on a chart of differences" }),
        overall: s.bool('line: at the overall (average) value, worked out from the data. Use this for "the average", never a number you worked out'),
        label: s.string({ maxLength: 40, description: 'line: a few words, no numbers' }),
      }, ['top', 'bottom', 'categories', 'category', 'text', 'value', 'overall', 'label']), { maxItems: 6 }),
      clear: s.bool('Remove the notes already on the chart first'),
    }, ['notes', 'clear']),
    run: async ({ tile, notes = [], clear }, _c, by) => {
      const t = tiles().find((x) => x.id === tile)!;
      const current = tileSpec(t);
      const added = notes.map(toNote);
      // Named categories must exist: a note beside nothing would be silently lost.
      const named = added.flatMap((n) => (n.kind === 'callout' ? [n.category] : n.kind === 'highlight' ? n.categories ?? [] : []));
      const shape = tileShape(t);
      const rq = shape && named.length ? rankQuery(shape, viewFor(tile)) : null;
      if (rq) {
        const have = (await query(rq, `Check note categories: ${tile}`)).map((r) => String(r.c));
        const missing = named.filter((c) => !have.includes(c));
        if (missing.length) throw new Error(`This chart has no ${missing.map((m) => `"${m}"`).join(', ')}. Its categories include: ${have.slice(0, 12).join(', ')}.`);
      }
      const all = clear ? added : [...(current.notes ?? []), ...added];
      const next = applyPatch(current, { notes: all });
      checkDrawable(next);
      if (shape) await checkLinesFit(shape, added, tile, by);
      await setTilePatch(tile, { notes: all.length ? all : null });
      return { tile, notes: all.length };
    },
  }),
};

// ---------- filters: which rows the dashboard, or one chart, shows ----------

/** The Filter's column: a Brief role when one names it (so it follows the Brief), else the field itself. */
function filterTarget(column: string): { role: string } | { field: string } {
  const b = currentBrief();
  const roles = b.order.filter((id) => b.fields[id].kind === 'role');
  const c = column.trim().toLowerCase();
  const role = roles.find((id) => id.toLowerCase() === c || b.fields[id].label.toLowerCase() === c || String(b.fields[id].value ?? '').toLowerCase() === c);
  if (role) return { role };
  const field = Object.keys(fieldTypes()).find((f) => f.toLowerCase() === c);
  if (field) return { field };
  throw new Error(`There is no column "${column}". Columns: ${Object.keys(fieldTypes()).slice(0, 30).join(', ')}.`);
}

/** Values the data really has: the rest are left out, and the result says which. None at all is an error. */
async function checkFilterValues(col: string, values: string[]): Promise<{ found: string[]; missing: string[] }> {
  const rows = await query(`SELECT DISTINCT CAST(${quoteIdent(col)} AS VARCHAR) AS v FROM ${quoteIdent(pack().viewName)} WHERE CAST(${quoteIdent(col)} AS VARCHAR) IN (${values.map(textSql).join(', ')})`, `Check filter values: ${col}`);
  const have = new Set(rows.map((r) => String(r.v)));
  const found = values.filter((v) => have.has(v));
  if (!found.length) {
    const some = await query(`SELECT CAST(${quoteIdent(col)} AS VARCHAR) AS v, count(*) AS n FROM ${quoteIdent(pack().viewName)} GROUP BY 1 ORDER BY 2 DESC LIMIT 15`, `Filter values: ${col}`);
    throw new Error(`"${col}" has none of ${values.slice(0, 6).join(', ')}. Its values include: ${some.map((r) => r.v).join(', ')}.`);
  }
  return { found, missing: values.filter((v) => !have.has(v)) };
}

const filterScopes = () => ['dashboard', ...chartTiles()];

/** The Filters on a scope now. */
export const filtersOn = (on: string): Filter[] =>
  on === 'dashboard' ? useApp.getState().history.present.layout.filters ?? [] : tileSpec(tiles().find((t) => t.id === on)!).filter ?? [];

/** Replace the Filters on a scope: the dashboard's go in the Layout, a chart's in its Chart spec. */
async function writeFilters(on: string, list: Filter[]) {
  if (on === 'dashboard') await editLayout({ type: 'filters', filters: list });
  else await setTilePatch(on, { filter: list.length ? list : null });
}

const filters = {
  'filter.set': defineTool<{ on: string; column: string; keep?: string[]; drop?: string[]; min?: string; max?: string; missing?: 'drop' | 'only'; label?: string }, ToolContext>({
    id: 'filter.set', group: 'filter', effect: 'view', model: true,
    keywords: ['filter', 'exclude', 'remove', 'without', 'only', 'just', 'keep', 'drop', 'leave out', 'filter out', 'narrow', 'between', 'after', 'before', 'since', 'from', 'range', 'subset', 'slice'],
    summary: 'Filter which rows the whole dashboard (on: "dashboard") or one chart shows: keep only some values of a column, drop some, or a min/max range. One filter per column: setting a column again replaces its filter, so include values already there to add more.',
    examples: [
      { prompt: 'filter out the north and south regions', args: { on: 'dashboard', column: 'region', drop: ['North', 'South'], label: 'North and south' } },
      { prompt: 'only 2024 on this chart', args: { on: 'avg_by_region', column: 'order_date', min: '2024-01-01', max: '2024-12-31' } },
    ],
    args: () => s.object({
      on: s.oneOf(filterScopes()),
      column: s.string({ maxLength: 80, description: 'a column name or a Brief role' }),
      keep: s.array(s.string({ maxLength: 80 }), { maxItems: 60, description: 'only these values, written exactly as in the data' }),
      drop: s.array(s.string({ maxLength: 80 }), { maxItems: 60, description: 'every value except these, written exactly as in the data' }),
      min: s.string({ maxLength: 40, description: 'range start, included: a number or an ISO date' }),
      max: s.string({ maxLength: 40, description: 'range end, included: a number or an ISO date' }),
      missing: s.oneOf(['drop', 'only'] as const),
      label: s.string({ maxLength: 40, description: 'what the person called it, e.g. "West coast"; no numbers' }),
    }, ['keep', 'drop', 'min', 'max', 'missing', 'label']) as never,
    run: async ({ on, column, keep, drop, min, max, missing, label }) => {
      const target = filterTarget(column);
      const col = filterColumn(target, currentBrief());
      const type = fieldTypes()[col]?.type;
      const asValue = (v?: string) => (v === undefined || v === '' ? undefined : type === 'number' && Number.isFinite(Number(v)) ? Number(v) : v);
      const named = keep?.length ? keep : drop?.length ? drop : null;
      const check = named ? await checkFilterValues(col, named.map(String)) : null;
      const f: Filter = {
        ...target,
        ...(keep?.length ? { keep: check!.found } : {}),
        ...(drop?.length ? { drop: check!.found } : {}),
        ...(asValue(min) !== undefined ? { min: asValue(min) } : {}),
        ...(asValue(max) !== undefined ? { max: asValue(max) } : {}),
        ...(missing ? { missing } : {}),
        ...(label?.trim() ? { label: label.trim() } : {}),
      };
      checkFilter(f, { brief: currentBrief(), fields: fieldTypes() });
      await writeFilters(on, setFilter(filtersOn(on), f));
      return {
        on, filter: describeFilter(f, col),
        ...(check?.missing.length ? { leftOut: `Not in the data, so left out: ${check.missing.join(', ')}` } : {}),
      };
    },
  }),
  'filter.clear': defineTool<{ on: string; column?: string }, ToolContext>({
    id: 'filter.clear', group: 'filter', effect: 'view', model: true,
    keywords: ['clear filter', 'remove filter', 'reset filter', 'unfilter', 'show everything', 'all data', 'no filter'],
    summary: 'Remove filters: on "dashboard", one chart, or "all" (every filter everywhere, and every zoom). With column, only that column\'s filter.',
    examples: [{ prompt: 'remove the filters', args: { on: 'all' } }],
    args: () => s.object({ on: s.oneOf(['all', ...filterScopes()]), column: s.string({ maxLength: 80 }) }, ['column']),
    run: async ({ on, column }) => {
      const scopes = on === 'all' ? filterScopes().filter((x) => filtersOn(x).length) : [on];
      const key = column ? filterKey(filterTarget(column)) : null;
      await inOneStep(async () => {
        for (const x of scopes) await writeFilters(x, key ? filtersOn(x).filter((f) => filterKey(f) !== key) : []);
        if (on === 'all' && !key) for (const t of tiles()) if (tileSpec(t).drill?.length) await setTilePatch(t.id, { drill: null });
      });
      return { cleared: scopes };
    },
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

export const TOOLS = { ...data, ...answer, ...model, ...brief, ...history, ...questionTools, ...layout, ...chart, ...annotate, ...filters, ...tile, ...sql };

export type ToolId = keyof typeof TOOLS;
type ArgsOf<K extends ToolId> = (typeof TOOLS)[K] extends Tool<infer A, ToolContext> ? A : never;

/** Tools a caller may see, for the model's catalog and the UI. */
export const toolsFor = (by: Caller) => visibleTo(Object.values(TOOLS) as Tool<unknown, ToolContext>[], by);

/**
 * Groups a prompt's run may use. `questions` stays out: the prompt box only appears once the dashboard
 * is built, and skipping or building changes no record a Proposal could hold back.
 */
export const RUN_GROUPS = ['data', 'answer', 'model', 'brief', 'chart', 'filter', 'tile', 'layout', 'sql'] as const;
/**
 * One-setting Tools that chart.update covers. They stay for the tile menu and the prompt rules (both
 * write spec patches through them), but the model gets one way to change a chart: chart.update.
 */
const FOLDED_INTO_CHART_UPDATE = new Set(['tile.scale', 'tile.topN', 'tile.sort', 'tile.labels', 'tile.title', 'tile.size', 'tile.chart', 'tile.dots', 'tile.relative']);
export const RUN_TOOLS = () => toolsFor('model').filter((t) => (RUN_GROUPS as readonly string[]).includes(t.group) && !FOLDED_INTO_CHART_UPDATE.has(t.id));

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
    const type = shapeType(t);
    const set = settingsOf(tileSpec(t));
    return {
      id: t.id,
      title: set.title || titles.get(t.id) || t.id,
      options: type ? [...DRAW_OPTIONS[type], ...(type === 'line-over-time' || type === 'histogram' ? [] : ['highlight' as const])] : t.source.kind !== 'brief' ? ['chart'] : [],
      hidden: set.hidden,
    };
  });
}

export const titleOf = (id: string) => ruleTiles().find((t) => t.id === id)?.title ?? id;

/** Run a prompt rule's calls as one undo step, then say in the chat what changed. */
export async function runRuleCalls(calls: RuleCall[], understood: string[]) {
  const errors: string[] = [];
  const fix = calls.length === 1 && calls[0].tool === 'tile.applySuggestions' ? calls[0].args.tile : undefined;
  if (typeof fix === 'string' && !withSuggestions(true).includes(fix)) return note(`"${titleOf(fix)}" needs no fixes: DataPier found nothing that makes it hard to read.`);
  const start = useApp.getState().history.present;
  await inOneStep(async () => {
    for (const c of calls) {
      const r = await runById(c.tool, c.args, 'rule');
      if (!r.ok) errors.push(r.error);
    }
  });
  const where = [...new Set(calls.map((c) => c.args.tile).filter((t): t is string => typeof t === 'string'))].map((t) => `"${titleOf(t)}"`);
  if (errors.length) return note(`I tried to ${understood.join(' and ')}, but: ${errors.join(' ')}`);
  const id = newId();
  addChat({ kind: 'note', id, text: `Done: ${understood.join(' and ')}${where.length ? ` on ${where.join(', ')}` : ''}. Undo reverts it.` });
  creditChange(id, start);
}

