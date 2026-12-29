// Every action in the app, as Tools. The UI calls these through `run`, and so will the model.
// Loading a file and model or privacy settings stay plain store functions: they take a
// File or a secret, and only a person can do them, so they are never offered to the model.
import { databaseName, textSql } from '../core/dialect';
import { readable } from '../core/number';
import { s } from '../core/schema';
import { defineTool, invoke, visibleTo, type Caller, type Tool, type ToolResult } from '../core/tool';
import { PANEL_IDS, SETTINGS, SETTINGS_IDS, WORKSPACE_IDS } from '../core/workspaces';
import type { DomainPack } from '../core/pack';
import { PACKS } from '../domain';
import { guardedQuery, query } from '../engine/duckdb';
import { logEvent } from '../app/log';
import { iMay, useWorkspace } from '../app/person';
import { addConnection, askKept, check, purge, setPublic, withdraw, closeProduct, discardChanges, deleteDraft, dropQuestion, keepQuestion, nextVersion, preview, publishDraft, offerNow, openDraft, openPublished, promoteNow, removeConnection, saveDraft, submitDraft, requestChanges, useProducts } from '../app/products';
import { answerQuestion, answersToGive, exportPacket, markSeen, overrideFlag, raiseFlag, resolveFlag, sendQuestion, setFourEyes, showReply, useFlagList } from '../app/governance';
import { MAX_FLAG_DETAIL, MAX_FLAG_TITLE, SEVERITIES, type Severity } from '../core/flags';
import { measureSpec, type MeasureSpec } from '../core/sharedMeasures';
import { contractSchema, type Contract } from '../core/contract';
import { setExpiry } from '../app/expiry';
import { refreshProduct } from '../app/refresh';
import { saveContract, useContract } from '../app/contracts';
import { markRead, openCard, openNotice, postComment, showDiscussion } from '../app/discussion';
import { MAX_COMMENT, MAX_MENTIONS } from '../core/discussion';
import { defineMeasure, deleteMeasure, dropMeasure, takeMeasure, useMeasures } from '../app/measures';
import { MAX_SILVER } from '../core/silver';
import { recipe, type Recipe } from '../core/combine';
import { isPostJoin, newPostJoinStep, newStep, type NewPostJoinStep, type NewStep } from '../core/pipeline';
import { columnsNow, leaveOut, startRepair } from '../app/repair';
import { addLink, addPostStep, addStep, combine, dropPostStep, dropStep, openAlone, openDataset, registerSource, removeSource, separate, sourcesNow, unregister, useSources } from '../app/sources';
import { serverUrl } from '../core/clickhouse';
import { asked, createWorkspace, deleteWorkspace, joinWorkspace, leaveWorkspace, stores } from '../app/workspace';
import { ROLE_INFO, ROLES, type Role } from '../core/roles';
import { REVIEW_KINDS } from '../core/audit';
import { MAX_NOTE } from '../core/reviewArtifact';
import type { ReviewKind } from '../core/stores';
import { PALETTES, setPalette, usePalette, type PaletteId } from '../app/theme';
import { forecast } from '../app/forecast';
import { proposeSetup, setupContext, startSetup, trainingStatus, type Proposed } from '../app/setup';
import { goalsOf } from '../core/setup';
import { exportChartCsv, exportPng, exportRows } from '../app/exporting';
import { blockWords, isBlock, isChanged, MAX_TEXT, TEXT_STYLES, type BlockSource, type Header, type Takeaway, type TextStyle, type Tile } from '../core/layout';
import { plainWords } from '../core/markdown';
import { besideOthers, emptyCorner, needsValues } from '../core/onChart';
import { blockHeight, DEFAULT_TOP, drawFactsOf, runsSideways } from '../spec/buildSpec';
import { AGGREGATES, type Aggregate, applyPatch, categoryPatch, cleanPatch, MARKS, MAX_ON_CHART, NOTE_KINDS, ON_CHART, refName, relativePatch, settingsOf, TIME_UNITS, type Channel, type ChartPatch, type ChartSpec, type Note, type Scales, HUE_CHOICES, GROUP_SCHEMES, LINEAR, RAMP_SCHEMES, SCALE_TYPES, fitScales, fromOldLook } from '../core/chartSpec';
import { columnOf, notesThatFit } from '../core/chartEdit';
import { drillWhere, partName, zoomable, zoomStep } from '../core/drill';
import type { ChartShape } from '../core/chartShape';
import { quoteIdent } from '../core/pack';
import { MAX_KEPT, MAX_NAME, presetCondition, type SavedPreset, type SavedPresets } from '../core/filterPresets';
import { CONTROL_IDS, controlsFor, FILTER_CONTROLS, MAX_CONTROLS, type ControlKind, type FilterControl } from '../core/filterControls';
import type { SavedGrouping } from '../core/types';
import { QUESTION_MARKS, saysShare, type QuestionChart } from '../core/questionSpec';
import { groupingKey, MAX_GROUPINGS, MAX_GROUPS } from '../core/groupings';
import { chooseOne, KPI_DETAIL_IDS, KPI_DETAILS, type KpiDetail } from '../core/kpis';
import { andWhere, checkFilter, describeFilter, filterColumn, filterKey, setFilter, type Filter } from '../core/filter';
import { autoTitle, changesMeasure, isPercent, channelName, compile, compileQuery, DRAW_OPTIONS } from '../spec/compile';
import { logScales, suggest, type Suggestion } from '../core/tileFacts';
import type { RuleCall, RuleTile } from '../core/promptRules';
import { acrossPage, rowsForWords, columnsOf, endOf, fromRows, gridFor, MIN_WIDTH, placesOf, pullBottom, put, remove, rowsFor, sameGrid, setColumns, settle, SIDES, toIndex, type Box, type Grid, type Side } from '../spec/arrange';
import { buildIndex, type ToolIndex } from '../core/toolIndex';
import {
  addBlock,  addChat, answerScope, narrowing, creditChange, newId, answerTileId, dispatch, showAnswer, brief as currentBrief, inOneStep, isGuest, confirmField, editLayout, moveTile, note, onBuilt, openAnswers, openPanel, openSettings, openWorkspace, pack, pinAnswer, pinSql, questions, readableTables, removeTile, runChecks, runSql,
  addChart, dismissSuggestion, fieldTypes, rankQuery, resetTile, setField, setMode, setSilver, setFocus, setTilePatch, skipAll, tileShape, tileSpec, skipQuestion, switchPack, tiles, undo, useApp, viewFor, writtenFor, type State,
  compileContext,
  type Talk,
  addSqlChart,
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
      const scope = answerScope(sql, true);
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
    summary: 'Run the Checks again and list which passed, failed or are worth a look (warning).',
    args: noArgs,
    run: async () => {
      await runChecks();
      return useApp.getState().checks;
    },
  }),
};

// ---------- answer: questions about the data ----------

const answer = {
  'answer.show': defineTool<{ question: string; title: string; explanation: string; spec?: Omit<QuestionChart, 'filter'> & { filter?: FilterArgs[] }; sql?: string; chart?: 'line' | 'bar' | 'table' | 'number' }, ToolContext>({
    id: 'answer.show', group: 'answer', effect: 'read', model: true,
    keywords: ['question', 'how many', 'which', 'what', 'when', 'most', 'highest', 'lowest', 'trend', 'compare', 'answer', 'average', 'total'],
    summary: 'Answer a question about the data and show the result as a chart card the person can pin. Give spec, a Chart spec with the filters the question names, and DataPier writes the SQL. Give sql, one read-only SELECT, only for what a spec can\'t say. Changes nothing.',
    examples: [
      { prompt: 'what share of web orders came from the north', args: { question: 'What share of web orders came from the north?', title: 'Share of web orders by region', spec: { filter: [{ column: 'channel', keep: ['web'] }], mark: 'bar', x: { field: 'region' }, y: { measure: 'rows', share: 'total' } }, explanation: 'Web orders in each region, as a percent of all web orders.' } },
      { prompt: 'how did orders over 100 change by month in the north', args: { question: 'How did orders over 100 change by month in the north?', title: 'Orders over 100 in the north by month', spec: { filter: [{ column: 'price', min: '100.01' }, { column: 'region', keep: ['North'] }], mark: 'line', x: { field: 'order_date', time: 'month' }, y: { measure: 'rows' } }, explanation: 'Orders with a price over 100, counted by month.' } },
    ],
    args: (() => s.object({
      question: s.string({ minLength: 1 }),
      title: s.string({ maxLength: 80 }),
      spec: s.object({
        // First, and never left out: written last, a model forgets the rows its own title names.
        filter: s.array(s.object({ column: s.string({ maxLength: 80, description: 'a column name or a Brief role' }), ...filterArgs() }, FILTER_KEYS), { maxItems: 8, description: 'The rows the question is about, one entry per column: "for web orders" is a filter. [] when it is about every row. Not the filters the dashboard has already' }),
        mark: s.oneOf(QUESTION_MARKS, 'bar compares groups: asked which is highest or lowest, leave out top, so that every group is there to compare. line is over time. number is one total'),
        x: channelSchema(), y: channelSchema(), color: channelSchema(),
      }, ['x', 'y', 'color']),
      sql: s.string({ minLength: 1, description: `Instead of spec: one ${databaseName()} SELECT over the view, for what a spec can't say, such as a running total or a ratio that is no measure` }),
      chart: s.oneOf(['line', 'bar', 'table', 'number'] as const, 'With sql: how to draw it'),
      explanation: s.string({ maxLength: 200, description: 'One plain sentence on how the number is worked out, never what the result is: the query has not run yet' }),
    }, ['spec', 'sql', 'chart'])) as never,
    run: async ({ question, spec, sql, title, chart = 'table', explanation }) => {
      if (!spec === !sql) throw new Error('Give one of spec and sql: spec when a Chart spec can say it, else sql.');
      if (!spec && useApp.getState().product) throw new Error('A Data Product is open: its readers get only what its definitions work out. Give spec, not sql, or say that it can\'t be answered here.');
      if (spec) {
        checkRefs(spec);
        // A count under a title that says share reads as a wrong answer.
        const ctx = compileContext(pack().viewName);
        if (saysShare(title) && ![spec.x, spec.y, spec.color].some((c) => c && isPercent(c, ctx))) throw new Error('The title says it is a share, but the spec shows a plain value. For a percent of the total, add share: "total" to the count or sum. Otherwise change the title.');
      }
      const asks = spec ? { spec: { ...spec, ...(spec.filter?.length ? { filter: await questionFilters(spec.filter) } : { filter: undefined }) } } : { sql: sql!, chart };
      const r = await showAnswer(question, title, explanation, asks);
      // The rows let the model say the answer in words; the run's privacy filter decides how much it sees.
      return { ...r, shown: 'in the conversation, not on the dashboard', rows: useApp.getState().answers[r.answer]?.rows ?? [] };
    },
  }),
  'answer.forecast': defineTool<{ question: string; measure: string; periods: number }, ToolContext>({
    id: 'answer.forecast', group: 'answer', effect: 'read', model: true,
    keywords: ['predict', 'prediction', 'forecast', 'projection', 'expect', 'will', 'could be', 'would be', 'next month', 'next quarter', 'next year', 'future', 'upcoming'],
    summary: 'Predict a measure for a time the data does not cover. The person\'s model runner works out the numbers and the result is shown as a chart card with a range. The only way to answer a question about the future. Not for whether something is rising or falling so far: that is answer.show, by period.',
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
  'brief.clean': defineTool<{ sql?: string }, ToolContext>({
    // Person only: it decides which rows count at all.
    id: 'brief.clean', group: 'brief', effect: 'meaning', model: false,
    keywords: ['cleaning query', 'clean the data', 'silver', 'drop test rows', 'remove duplicates'],
    summary: 'Run one read-only SELECT on the file before the definitions, such as to drop test rows. It gives back the same columns, and every chart then reads what it gives. Without `sql`, take it away.',
    args: () => s.object({ sql: s.string({ minLength: 1, maxLength: MAX_SILVER }) }, ['sql']),
    run: ({ sql }) => setSilver(sql ?? null),
  }),
  'brief.groupings': defineTool<{ groupings: SavedGrouping[] }, ToolContext>({
    // Person only: what belongs together is for someone who knows the data to say.
    id: 'brief.groupings', group: 'brief', effect: 'view', model: false,
    keywords: ['group values', 'regions', 'grouping', 'save the grouping', 'category mapping'],
    summary: "Replace the groupings saved in the Brief: a column's values put in named groups, which suggested filters are made from. The Domain pack's own stay. Changes no number.",
    args: () => s.object({ groupings: s.array(s.object({
      column: s.string({ maxLength: 200 }), name: s.string({ minLength: 1, maxLength: 40 }),
      groups: s.array(s.object({ name: s.string({ minLength: 1, maxLength: 40 }), values: s.array(s.string({ maxLength: 1000 }), { maxItems: 500 }) }), { maxItems: MAX_GROUPS }),
    }), { maxItems: MAX_GROUPINGS }) }) as never,
    run: async ({ groupings }, c) => {
      const was = new Set((c.state.history.present.brief.groupings ?? []).map((g) => JSON.stringify(g))), fields = fieldTypes();
      if (new Set(groupings.map(groupingKey)).size < groupings.length) throw new Error('Two groupings of one column have the same name.');
      for (const g of groupings) {
        // One saved before stays as it is, whatever the data has now.
        if (was.has(JSON.stringify(g))) continue;
        if (fields[g.column]?.type !== 'category') throw new Error(`"${g.column}" isn't a column with values to group.`);
        const all = g.groups.flatMap((x) => x.values);
        if (!g.groups.length || g.groups.some((x) => !x.values.length)) throw new Error('Each group needs at least one value.');
        if (new Set(all).size < all.length) throw new Error('A value can be in one group only.');
        const { missing } = await checkFilterValues(g.column, all);
        if (missing.length) throw new Error(`"${g.column}" has no ${missing.join(', ')}.`);
      }
      dispatch({ type: 'groupings', groupings, by: 'user' });
      return { saved: groupings.length };
    },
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
    keywords: ['open', 'show', 'go to', 'tab', 'panel', 'summary', 'trust', 'review', 'schema', 'profile', 'privacy', 'spec'],
    summary: 'Open a Panel: summary (the review: rows kept, checks, and which definitions are assumed or confirmed, also called trust), dashboard, datasets (the open sources and the workspace\'s datasets), sql, spec, profile (the schema: every column) or privacy.',
    args: () => s.object({ panel: s.oneOf(PANEL_IDS) }),
    run: ({ panel }) => openPanel(panel),
  }),
  'layout.openWorkspace': defineTool({
    id: 'layout.openWorkspace', group: 'layout', effect: 'view', model: true,
    keywords: ['workspace', 'go to', 'switch to', 'brief', 'build', 'explore', 'executive', 'engineer', 'analyst', 'chat'],
    summary: 'Go to a workspace: brief (ask a question and read a short answer, for an executive), build (SQL, columns, specs and checks) or explore (the dashboard, to change it). Changes no chart.',
    args: () => s.object({ workspace: s.oneOf(WORKSPACE_IDS) }),
    run: ({ workspace }) => openWorkspace(workspace),
  }),
  'layout.openAnswers': defineTool({
    id: 'layout.openAnswers', group: 'layout', effect: 'view', model: true,
    keywords: ['answers', 'questions', 'split', 'side by side', 'beside the dashboard', 'full width', 'full dashboard', 'open the dashboard', 'fold the chat', 'back to chat'],
    summary: "In Brief, open the questions and answers beside the dashboard (open: true), or fold them so the dashboard has the full width (open: false). Filters stay.",
    examples: [{ prompt: 'give the dashboard the full width', args: { open: false } }],
    args: () => s.object({ open: s.bool() }),
    run: ({ open }) => openAnswers(open),
  }),
  'layout.openSettings': defineTool({
    id: 'layout.openSettings', group: 'layout', effect: 'view', model: true,
    keywords: ['settings', 'preferences', 'options', 'connect a model', 'theme', 'privacy', 'where is my data', 'logs', 'clickhouse connection'],
    summary: `Open the settings page at one section: ${SETTINGS.map((x) => `${x.id} (${x.about.replace(/^./, (c) => c.toLowerCase())})`).join('; ')}. It changes no setting.`,
    args: () => s.object({ section: s.oneOf(SETTINGS_IDS) }),
    run: ({ section }) => openSettings(section),
  }),
  'layout.focus': defineTool({
    id: 'layout.focus', group: 'layout', effect: 'view', model: true,
    keywords: ['focus', 'focus mode', 'present', 'presentation', 'full screen', 'hide the menus', 'share my screen', 'on a call'],
    summary: 'Turn Focus mode on or off: only the charts, with the menus and bars put away. In Brief this presents the dashboard, in larger type.',
    args: () => s.object({ on: s.bool() }),
    run: ({ on }) => setFocus(on),
  }),
  'layout.header': defineTool<{ title?: string; takeaway?: string }, ToolContext>({
    id: 'layout.header', group: 'layout', effect: 'view', model: true,
    keywords: ['dashboard title', 'name the dashboard', 'call this dashboard', 'headline', 'subtitle', 'takeaway', 'main point', 'summary line'],
    summary: "Set the dashboard's title and the one-line takeaway under it. Leave one out to keep it; an empty text removes it. Only state numbers you were given in a result.",
    examples: [{ prompt: 'call this dashboard Orders in 2025', args: { title: 'Orders in 2025' } }],
    args: () => s.object({ title: s.string({ maxLength: 80 }), takeaway: s.string({ maxLength: 160 }) }, ['title', 'takeaway']),
    run: ({ title, takeaway }, c, by) => {
      const now = c.state.history.present.layout.header ?? {};
      const next: Header = {
        title: title === undefined ? now.title : title.trim() || undefined,
        takeaway: takeaway === undefined ? now.takeaway : written(takeaway, by),
      };
      return editLayout({ type: 'header', header: next });
    },
  }),
  'layout.filterRail': defineTool<{ columns: string[]; controls?: FilterControl[] }, ToolContext>({
    id: 'layout.filterRail', group: 'layout', effect: 'view', model: true,
    keywords: ['filter rail', 'filter list', 'filters on the left', 'offer filters', 'let people filter by', 'choose filters', 'sidebar filters', 'filter control', 'slider', 'date presets', 'pills'],
    summary: `Choose which columns the dashboard offers its reader to filter by, in order: beside the charts in Explore, in one line over them in Brief. This offers filters; it narrows nothing. Replaces the ones there, and an empty list removes them. Each column gets a control that fits its data; use controls for another one: ${FILTER_CONTROLS.map((c) => `${c.id} (${c.about.replace(/^./, (x) => x.toLowerCase())})`).join('; ')}.`,
    examples: [{ prompt: 'let readers filter by region and status', args: { columns: ['region', 'status'] } }],
    args: () => s.object({
      columns: s.array(s.string({ maxLength: 200, description: 'a column name or a Brief role' }), { maxItems: MAX_CONTROLS }),
      controls: s.array(s.object({ column: s.string({ maxLength: 200 }), as: s.oneOf(CONTROL_IDS) }), { maxItems: MAX_CONTROLS }),
    }, ['controls']),
    run: ({ columns, controls }) => {
      const fields = fieldTypes();
      const named = columns.map((c) => filterColumn(filterTarget(c), currentBrief()));
      const wrong = named.filter((c) => !controlsFor(fields[c]).length);
      if (wrong.length) throw new Error(`${wrong.join(', ')} has only one value, so there is nothing to filter by. These can be offered: ${offeredFilters().map((o) => o.column).join(', ')}.`);
      const as = controls?.map((c) => ({ column: filterColumn(filterTarget(c.column), currentBrief()), as: c.as }));
      const bad = as?.find((c) => !controlsFor(fields[c.column]).includes(c.as));
      if (bad) throw new Error(`"${bad.column}" can't be filtered with ${bad.as}. These work on it: ${controlsFor(fields[bad.column]).join(', ')}.`);
      return editLayout({ type: 'rail', columns: named, ...(as ? { controls: as } : {}) });
    },
  }),
  'layout.presets': defineTool<SavedPresets, ToolContext>({
    // Person only: a confirmed preset says that someone who knows the data stands behind it.
    id: 'layout.presets', group: 'layout', effect: 'view', model: false,
    keywords: ['suggested filters', 'confirm the suggestions', 'preset', 'rename a preset', 'review suggestions'],
    summary: 'Settle the suggested filters: the presets to offer readers, each a name and two filters or more, and the suggestions not to show again. Replaces what was settled before; with nothing kept, the generated ones show.',
    args: () => s.object({
      kept: s.array(s.object({
        name: s.string({ maxLength: MAX_NAME }),
        filters: s.array(s.object({ column: s.string({ maxLength: 200 }), keep: s.array(s.string({ maxLength: 1000 }), { maxItems: 60 }), min: s.string({ maxLength: 40 }), max: s.string({ maxLength: 40 }), label: s.string({ maxLength: 40 }) }, ['keep', 'min', 'max', 'label']), { maxItems: 6 }),
      }), { maxItems: MAX_KEPT }),
      removed: s.array(s.object({ id: s.string({ maxLength: 20_000 }), name: s.string({ maxLength: 200 }) }), { maxItems: 200 }),
    }) as never,
    run: async ({ kept, removed }, c) => {
      const was = new Set((c.state.history.present.layout.presets?.kept ?? []).map((p) => JSON.stringify(p)));
      const ctx = { brief: currentBrief(), fields: fieldTypes() };
      const names = kept.map((p) => p.name.trim().toLowerCase());
      if (names.some((n) => !n)) throw new Error('Give it a name.');
      const twice = kept.find((p, i) => names.indexOf(p.name.trim().toLowerCase()) !== i);
      if (twice) throw new Error(`There are two called "${twice.name}". Give one another name.`);
      const next: SavedPreset[] = [];
      for (const p of kept) {
        // One that was settled before is kept as it is, even while the data open now lacks its column.
        if (was.has(JSON.stringify(p))) { next.push(p); continue; }
        if (new Set(p.filters.map((f) => f.column)).size < 2 || new Set(p.filters.map((f) => f.column)).size < p.filters.length) throw new Error('Use two filters or more, each on another column.');
        for (const f of p.filters) {
          if (!ctx.fields[f.column]) throw new Error(`This data has no column "${f.column}".`);
          if (f.keep?.length) {
            const { missing } = await checkFilterValues(f.column, f.keep);
            if (missing.length) throw new Error(`"${f.column}" has no ${missing.join(', ')}.`);
          }
        }
        const rows = await query(`SELECT count(*) AS n FROM ${quoteIdent(pack().viewName)} WHERE ${presetCondition(p, ctx)}`, `Check a preset: ${p.name}`);
        if (!Number(rows[0]?.n)) throw new Error('No rows match all of these filters together.');
        next.push({ ...p, name: p.name.trim() });
      }
      return editLayout({ type: 'presets', presets: { kept: next, removed } });
    },
  }),
  'layout.kpis': defineTool<{ detail: KpiDetail | 'auto'; kpi?: string }, ToolContext>({
    id: 'layout.kpis', group: 'layout', effect: 'view', model: true,
    keywords: ['headline numbers', 'kpi', 'kpis', 'cards on top', 'more detail', 'less detail', 'compact', 'detailed', 'sparkline', 'simpler numbers'],
    summary: `Choose how much the headline numbers on top say: ${KPI_DETAILS.map((d) => `${d.id} (${d.about.replace(/^./, (x) => x.toLowerCase())})`).join(', ')}, or auto, which leaves it to the model. With kpi, only that number. Without it all of them, dropping what was chosen for single ones. Changes no number.`,
    examples: [{ prompt: 'keep the numbers on top simple', args: { detail: 'compact' } }],
    args: () => s.object({ detail: s.oneOf(['auto', ...KPI_DETAIL_IDS] as const), kpi: s.oneOf(pack().kpis(currentBrief()).map((k) => k.id)) }, ['kpi']),
    run: ({ detail, kpi }) => {
      const as = detail === 'auto' ? null : detail;
      return editLayout({ type: 'kpis', kpis: kpi ? chooseOne(useApp.getState().history.present.layout.kpis, kpi, as) : as ? { all: as } : {} });
    },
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
    summary: 'Remove a heading, text, note, added chart, or pinned SQL or answer tile. Charts built from the Brief can only be hidden.',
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
/** Tiles that draw something: every one that isn't words. */
const drawnTiles = () => tiles().filter((t) => !isBlock(t));
/** Whether Tiles have boxes on the grid yet. Until one is moved, they flow two to a row, each with its own share. */
const isPlaced = () => tiles().some((t) => !isHidden(t) && t.patch.look?.at);
/** The dashboard's grid on a wide page. Heights nobody chose stay open: what is drawn decides them. */
const currentGrid = (): Grid => gridFor(tiles().map((t) => { const { at, width, height } = tileSpec(t).look ?? {}; return { id: t.id, at, width, height, gone: isHidden(t), ...(isBlock(t) ? { rows: rowsForWords(blockHeight(t.source, width)) } : {}) }; }), 1200);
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
    value: () => s.object({ tile: s.oneOf(drawnTiles().map((t) => t.id)), title: s.string({ maxLength: 80 }) }, ['title']),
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
    value: () => s.object({ tile: s.oneOf(drawnTiles().filter((t) => t.source.kind !== 'brief').map((t) => t.id)), chart: s.oneOf(['line', 'bar', 'table', 'number'] as const) }),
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

// ---------- block: words between the charts ----------

/** One line of words, or null when it is empty. What a model writes is only suggested until a person accepts it. */
const written = (text: string, by: Caller): Takeaway | undefined => {
  if (!text.trim()) return undefined;
  // What the filters keep now is what the model read: its words hold for those rows.
  const rows = by === 'model' ? writtenFor(useApp.getState().views?.shown) : '';
  return { text: text.trim(), ...(by === 'model' ? { suggested: true as const } : {}), ...(rows ? { rows } : {}) };
};

const blocksOf = (kind: BlockSource['kind']) => tiles().filter((t) => t.source.kind === kind).map((t) => t.id);
/** Tiles something can go above. With none on show, the choice is left out rather than empty, which would switch the Tool off. */
const aboveChoice = () => (shownTiles().length ? s.oneOf(shownTiles(), 'Put it above this tile. Leave out to add it at the end') : s.string());
const blockChoice = (kind: BlockSource['kind']) => (blocksOf(kind).length ? s.oneOf(blocksOf(kind), 'Change this one. Leave out to add a new one') : s.string({ description: 'Leave out: there is none to change yet' }));

/** Change a block, or add one. Above a Tile, a full-width block goes across the page and a narrower one in that column. */
async function writeBlock(source: BlockSource, block: string | undefined, above: string | undefined, width: number) {
  if (block) {
    if (!blocksOf(source.kind).includes(block)) throw new Error(`There is no ${source.kind} "${block}".`);
    await editLayout({ type: 'block', tile: block, source });
    return { block };
  }
  if (above && !shownTiles().includes(above)) throw new Error(`There is no tile "${above}".`);
  const placed = isPlaced();
  return inOneStep(async () => {
    const id = await addBlock(source, width, above);
    if (above && placed) await setGrid(width === 100 ? acrossPage(currentGrid(), id, above) : put(currentGrid(), id, above, 'above'));
    return { block: id };
  });
}

const block = {
  'block.heading': defineTool<{ text: string; block?: string; above?: string }, ToolContext>({
    id: 'block.heading', group: 'block', effect: 'view', model: true,
    keywords: ['heading', 'section', 'section title', 'group the charts', 'divide into sections', 'header above'],
    summary: 'Add a heading across the dashboard to start a section, or change one.',
    examples: [{ prompt: 'put a heading "Where it happens" above the region chart', args: { text: 'Where it happens', above: 'rows_by_region' } }],
    args: () => s.object({ text: s.string({ minLength: 1, maxLength: 80 }), block: blockChoice('heading'), above: aboveChoice() }, ['block', 'above']),
    run: ({ text, block: id, above }) => {
      if (!text.trim()) throw new Error('A heading needs some words.');
      return writeBlock({ kind: 'heading', text: text.trim() }, id, above, 100);
    },
  }),
  'block.text': defineTool<{ text: string; style?: TextStyle; block?: string; above?: string }, ToolContext>({
    id: 'block.text', group: 'block', effect: 'view', model: true,
    keywords: ['text', 'paragraph', 'explain on the dashboard', 'write', 'note', 'notes', 'meeting notes', 'action items', 'to do', 'checklist', 'scratchpad', 'jot down', 'callout box', 'method'],
    summary: 'Add words between the charts, or change them. style: plain (text on the page), callout (text that should stand out) or note (a scratch note for the person working here: never shared or published). Takes simple Markdown: lists, "- [ ]" tick boxes, bold, links. Only state numbers you were given in a result.',
    examples: [{ prompt: 'note down: ask Priya about March, send the file', args: { text: '- [ ] Ask Priya about March\n- [ ] Send the file', style: 'note' } }],
    args: () => s.object({ text: s.string({ minLength: 1, maxLength: MAX_TEXT }), style: s.oneOf(TEXT_STYLES), block: blockChoice('text'), above: aboveChoice() }, ['style', 'block', 'above']),
    run: ({ text, style, block: id, above }, _c, by) => {
      if (!text.trim()) throw new Error('A text needs some words.');
      const was = tiles().find((t) => t.id === id)?.source;
      const look = style ?? (was?.kind === 'text' ? was.style : 'plain');
      // Changing only how it looks doesn't change who wrote it.
      const suggested = by === 'model' || (was?.kind === 'text' && was.suggested && was.text === text.trim());
      return writeBlock({ kind: 'text', text: text.trim(), style: look, ...(suggested ? { suggested: true as const } : {}) }, id, above, look === 'note' ? 33 : 100);
    },
  }),
  'block.controls': defineTool<{ date?: string; segment?: string; block?: string; above?: string }, ToolContext>({
    id: 'block.controls', group: 'block', effect: 'view', model: true,
    keywords: ['control bar', 'filter bar on the dashboard', 'date range buttons', 'segment pills', 'reset button', 'quick filters'],
    summary: 'Add a control bar, or change it: date range buttons, segment pills and Reset in one row on the dashboard. It sets the same filters as the ones beside the charts. Leave out date and segment to use the columns offered there.',
    examples: [{ prompt: 'add a control bar with region buttons', args: { segment: 'region' } }],
    args: () => s.object({ date: s.string({ maxLength: 200, description: 'a date column or a Brief role' }), segment: s.string({ maxLength: 200, description: 'a column with a few values, or a Brief role' }), block: blockChoice('controls'), above: aboveChoice() }, ['date', 'segment', 'block', 'above']),
    run: ({ date, segment, block: id, above }) => {
      const fields = fieldTypes();
      const columnFor = (name: string | undefined, kind: 'dates' | 'chips', what: string) => {
        if (!name) return undefined;
        const column = filterColumn(filterTarget(name), currentBrief());
        if (!controlsFor(fields[column]).includes(kind)) throw new Error(`"${column}" can't be ${what}.`);
        return column;
      };
      const was = tiles().find((t) => t.id === (id ?? blocksOf('controls')[0]))?.source;
      const columns = { date: columnFor(date, 'dates', 'the date range buttons: it has no dates'), segment: columnFor(segment, 'chips', 'segment pills: it has too many values, or only one') };
      // One control bar: asked again, the one there is changed.
      const next: BlockSource = { ...(was?.kind === 'controls' ? was : { kind: 'controls' }), ...JSON.parse(JSON.stringify(columns)) };
      return writeBlock(next, id ?? blocksOf('controls')[0], above, 100);
    },
  }),
  'block.accept': defineTool<{ on: string }, ToolContext>({
    // Person only: "Suggested" says that nobody has read it yet.
    id: 'block.accept', group: 'block', effect: 'view', model: false,
    keywords: ['accept', 'keep the suggestion'],
    summary: 'Accept words an AI wrote: a takeaway or a text block. They no longer say "Suggested".',
    args: () => s.object({ on: s.oneOf(suggestedWords()) }),
    run: ({ on }, c) => {
      if (on === 'dashboard') {
        const h = c.state.history.present.layout.header ?? {};
        return editLayout({ type: 'header', header: { ...h, takeaway: { text: h.takeaway!.text } } });
      }
      const t = tiles().find((x) => x.id === on)!;
      if (t.source.kind === 'text') return editLayout({ type: 'block', tile: on, source: { kind: 'text', text: t.source.text, style: t.source.style } });
      return editLayout({ type: 'takeaway', tile: on, takeaway: { text: t.takeaway!.text } });
    },
  }),
};

/** Where words an AI wrote wait for someone to accept them. */
const suggestedWords = () => [
  ...(useApp.getState().history.present.layout.header?.takeaway?.suggested ? ['dashboard'] : []),
  ...tiles().filter((t) => t.takeaway?.suggested || (t.source.kind === 'text' && t.source.suggested)).map((t) => t.id),
];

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
    share: s.oneOf(['total'] as const, 'For a count or a sum: show it as a percent of the total. "What share of orders came from the north" is every region, with share on the count: a filter for region would make it 100%'),
  }, ['role', 'field', 'measure', 'aggregate', 'time', 'bin', 'sort', 'top', 'label', 'relative', 'share']);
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
    hue: s.oneOf(HUE_CHOICES, 'One color for this chart. palette, the default, follows the palette of the whole dashboard'),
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
function checkRefs(spec: Pick<ChartPatch, 'x' | 'y' | 'color'>) {
  for (const k of ['x', 'y', 'color'] as const) {
    const c = spec[k] as Record<string, unknown> | null | undefined;
    if (!c) continue;
    const named = ['role', 'field', 'measure'].filter((r) => c[r] !== undefined);
    if (named.length !== 1) throw new Error(`${k} must name exactly one of role, field or measure${named.length ? `; it names ${named.join(' and ')}` : ''}.`);
    const m = c.measure !== undefined && c.aggregate !== undefined && pack().measures(currentBrief()).find((x) => x.id === c.measure);
    if (m && changesMeasure(m.sql, c.aggregate as Aggregate)) throw new Error(`${k}: the measure "${m.id}" already says how its rows combine, so it can't be given as a ${c.aggregate}. For that, name the column instead of the measure: ${JSON.stringify({ field: Object.entries(fieldTypes()).find(([n, f]) => f.type === 'number' && m.sql.includes(quoteIdent(n)))?.[0] ?? 'a number column', aggregate: c.aggregate })}.`);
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
      if (hue && hue !== 'palette' && draft.color && hue !== current.look?.hue) throw new Error(`This chart is colored by ${channelName(draft.color, ctx)}, so it can't be all ${hue}. Choose other colors with scales.color.scheme, or set color to null for one color.`);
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
  'chart.takeaway': defineTool<{ tile: string; text?: string }, ToolContext>({
    id: 'chart.takeaway', group: 'chart', effect: 'view', model: true,
    keywords: ['takeaway', 'what does this chart say', 'one line under the title', 'subtitle', 'caption', 'say what it shows', 'so what'],
    summary: "Write one line under a chart's title that says what to take from it. Leave out text to remove it. Only state numbers you were given in a result.",
    examples: [{ prompt: 'add a takeaway to the region chart', args: { tile: 'rows_by_region', text: 'The north sells more than every other region together' } }],
    args: () => s.object({ tile: s.oneOf(drawnTiles().map((t) => t.id)), text: s.string({ maxLength: 160 }) }, ['text']),
    run: ({ tile, text }, _c, by) => editLayout({ type: 'takeaway', tile, takeaway: written(text ?? '', by) ?? null }),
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
  'chart.create': defineTool<{ title: string; spec?: ChartPatch & { mark: ChartSpec['mark'] }; sql?: string; chart?: 'line' | 'bar' | 'table' | 'number' }, ToolContext>({
    id: 'chart.create', group: 'chart', effect: 'view', model: true,
    keywords: ['new chart', 'add a chart', 'another chart', 'create', 'also show', 'plot', 'chart of', 'breakdown', 'comparing', 'rate', 'ratio', 'percentage'],
    summary: 'Add a new chart to the dashboard from a Chart spec, or from sql when the number is a ratio no column or measure holds. Checked before it is added.',
    examples: [
      { prompt: 'add a chart of average price by category', args: { title: 'Average price by category', spec: { mark: 'bar', y: { role: 'category', top: 15 }, x: { field: 'price', aggregate: 'mean' } } } },
      { prompt: 'chart the return rate by region', args: { title: 'Return rate by region', spec: { mark: 'bar', x: { field: 'region' }, y: { field: 'returned', aggregate: 'mean' } } } },
    ],
    args: (() => s.object({
      title: s.string({ minLength: 1, maxLength: 80 }),
      spec: s.object({
        mark: s.oneOf(MARKS),
        x: channelSchema(), y: channelSchema(), color: channelSchema(),
        scales: scalesSchema(), look: lookSchema(),
      }, ['x', 'y', 'color', 'scales', 'look']),
      sql: s.string({ minLength: 1, description: `Instead of spec: one ${databaseName()} SELECT over the view. The first column is the group, the last the number. Write a rate as 100.0 * the ratio, so that it reads as a percent` }),
      chart: s.oneOf(['line', 'bar', 'table', 'number'] as const, 'With sql: how to draw it'),
    }, ['spec', 'sql', 'chart'])) as never,
    run: async ({ title, spec: given, sql, chart: kind = 'bar' }) => {
      // Looked at before it is added: afterwards the new chart would be found itself.
      const same = tiles().filter((t) => !isBlock(t) && titleOf(t.id) === title).map((t) => t.id);
      const made = { title, added: same.length ? `One new chart. ${same.join(', ')} already had this title.` : 'One new chart. No other chart has this title.' };
      if (!given === !sql) throw new Error('Give one of spec and sql: spec when a Chart spec can say it, else sql.');
      if (sql) {
        if (useApp.getState().product) throw new Error('A Data Product is open, and it can\'t hold a chart written as SQL. Give spec, not sql, or say that it can\'t be charted here.');
        const { id, rows } = await addSqlChart(title, sql, kind);
        return { tile: id, ...made, shows: `${kind} drawn from the SQL`, rowCount: rows };
      }
      if (!given) return;
      checkRefs(given);
      const spec = { ...fromOldLook(given, () => logScales()), mark: given.mark };
      const full = applyPatch({ mark: spec.mark }, { ...spec, title });
      checkDrawable(full);
      const id = await addChart(cleanPatch({ ...spec, title }));
      return { tile: id, ...made, shows: shows(full) };
    },
  }),
};

// ---------- chart.annotate: notes on a chart ----------

/** One note as the model writes it: a flat object (easier for small models than a union), made a Note on run. */
interface NoteArgs { x?: number; y?: number; kind: Note['kind']; top?: number; bottom?: number; categories?: string[]; category?: string; text?: string; value?: number; overall?: boolean; label?: string }

function toNote(a: NoteArgs): Note {
  if (a.kind === 'text') {
    if (!a.text?.trim()) throw new Error('Text on a chart needs text.');
    return { kind: 'text', text: a.text.trim(), x: a.x ?? ON_CHART.x, y: a.y ?? ON_CHART.y };
  }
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

/** The corner of a chart with the least drawn in it, for words no one placed. */
async function cornerOf(t: Tile): Promise<{ x: number; y: number }> {
  const shape = tileShape(t), facts = useApp.getState().tileFacts[t.id];
  if (!shape) return { ...ON_CHART };
  const { labels, top: topN, sort } = settingsOf(tileSpec(t)), drawn = facts ? drawFactsOf(facts) : {};
  if (runsSideways(shape, { labels, topN }, drawn)) return emptyCorner(true);
  if (!needsValues(shape.type, sort === 'value' || (drawn.categories ?? 0) > DEFAULT_TOP ? 'value' : 'label') || (shape.type !== 'line-over-time' && shape.type !== 'bar-by-category')) return emptyCorner(false);
  const dim = typeof shape.x === 'string' ? quoteIdent(shape.x) : shape.x.sql;
  // Only a default: a chart whose values can't be read gets its words at the top right.
  const rows = await query(`SELECT ${dim} AS c, ${shape.y} AS v FROM ${quoteIdent(viewFor(t.id))} WHERE ${dim} IS NOT NULL GROUP BY 1 ORDER BY 1`, `Room for text: ${t.id}`).catch(() => []);
  return emptyCorner(false, rows.map((r) => (r.v == null ? null : Number(r.v))));
}

const annotate = {
  'chart.annotate': defineTool<{ tile: string; notes?: NoteArgs[]; clear?: boolean }, ToolContext>({
    id: 'chart.annotate', group: 'chart', effect: 'view', model: true,
    keywords: ['annotate', 'annotation', 'highlight', 'point out', 'mark', 'call out', 'callout', 'label', 'note', 'emphasize', 'target line', 'threshold', 'goal', 'benchmark', 'highest', 'lowest', 'best', 'worst', 'outlier'],
    summary: 'Add notes to a chart: highlight categories (top/bottom N or by name, values printed from the data), a short callout beside one category, a labelled line at a value, or a few words anywhere on the plot (text). Note text may not contain numbers: numbers come from the data.',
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
        text: s.string({ maxLength: MAX_ON_CHART, description: 'callout: a few words, at most 40 characters. text: a short sentence about the whole chart. No numbers in either' }),
        x: s.int({ min: 0, max: 100, description: 'text: how far across the plot, in percent. Left out with y, where the least is drawn' }),
        y: s.int({ min: 0, max: 100, description: 'text: how far down the plot, in percent. Left out with x, where the least is drawn' }),
        value: s.number({ description: "line: a number the person gave (a target or threshold), in the measure's own units, even on a chart of differences" }),
        overall: s.bool('line: at the overall (average) value, worked out from the data. Use this for "the average", never a number you worked out'),
        label: s.string({ maxLength: 40, description: 'line: a few words, no numbers' }),
      }, ['top', 'bottom', 'categories', 'category', 'text', 'x', 'y', 'value', 'overall', 'label']), { maxItems: 12 }),
      clear: s.bool('Remove the notes already on the chart first'),
    }, ['notes', 'clear']),
    run: async ({ tile, notes = [], clear }, _c, by) => {
      const t = tiles().find((x) => x.id === tile)!;
      const current = tileSpec(t);
      const added = notes.map(toNote);
      const kept = clear ? [] : current.notes ?? [];
      for (const [i, n] of notes.entries()) {
        const words = added[i];
        if (words.kind !== 'text' || n.x !== undefined || n.y !== undefined) continue;
        const others = [...kept, ...added.slice(0, i)].filter((o) => o.kind === 'text');
        Object.assign(words, besideOthers(await cornerOf(t), others));
      }
      // Words lie over a plot. A list, a table and a single number have none.
      if (added.some((n) => n.kind === 'text') && (!tileShape(t) || current.look?.as === 'list')) throw new Error('Text goes on a chart with a plot, and this one is a list, a table or a number. Give it a takeaway, or put a text block beside it.');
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

/** Every column a person can filter by, in the file's order, with the controls that work on it. */
export const offeredFilters = (): { column: string; controls: ControlKind[] }[] => {
  const types = fieldTypes();
  return (useApp.getState().profile?.columns ?? []).map((c) => ({ column: c.name, controls: controlsFor(types[c.name]) })).filter((o) => o.controls.length);
};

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

/** One filter as a model or the page writes it: the column by any of its names, and every value as text. */
export interface FilterArgs { column: string; keep?: string[]; drop?: string[]; min?: string; max?: string; contains?: string; missing?: 'drop' | 'only'; label?: string }

const FILTER_KEYS = ['keep', 'drop', 'min', 'max', 'contains', 'missing', 'label'] as const;
const filterArgs = () => ({
  keep: s.array(s.string({ maxLength: 80 }), { maxItems: 60, description: 'only these values, written exactly as in the data' }),
  drop: s.array(s.string({ maxLength: 80 }), { maxItems: 60, description: 'every value except these, written exactly as in the data' }),
  min: s.amount({ maxLength: 40, description: 'range start, included: a number or an ISO date. "Over 100" leaves 100 out, so write 100.01' }),
  max: s.amount({ maxLength: 40, description: 'range end, included: a number or an ISO date. "Under 100" leaves 100 out, so write 99.99' }),
  contains: s.string({ maxLength: 80, description: 'for a text column: rows whose text holds this, whatever its capitals' }),
  missing: s.oneOf(['drop', 'only'] as const),
  label: s.string({ maxLength: 40, description: 'what the person called it, e.g. "Main sites"; no numbers' }),
});

/** The Filter those arguments mean, checked against the data. `missing`: the values it named that the data doesn't have. */
export async function readFilter({ column, keep, drop, min, max, contains, missing, label }: FilterArgs): Promise<{ filter: Filter; col: string; missing: string[] }> {
  const target = filterTarget(column);
  const col = filterColumn(target, currentBrief());
  const type = fieldTypes()[col]?.type;
  const asValue = (v?: string) => (v === undefined || v === '' ? undefined : type === 'number' && Number.isFinite(Number(v)) ? Number(v) : v);
  const named = keep?.length ? keep : drop?.length ? drop : null;
  const check = named ? await checkFilterValues(col, named.map(String)) : null;
  const filter: Filter = {
    ...target,
    ...(keep?.length ? { keep: check!.found } : {}),
    ...(drop?.length ? { drop: check!.found } : {}),
    ...(asValue(min) !== undefined ? { min: asValue(min) } : {}),
    ...(asValue(max) !== undefined ? { max: asValue(max) } : {}),
    ...(contains?.trim() ? { contains: contains.trim() } : {}),
    ...(missing ? { missing } : {}),
    ...(label?.trim() ? { label: label.trim() } : {}),
  };
  checkFilter(filter, { brief: currentBrief(), fields: fieldTypes() });
  return { filter, col, missing: check?.missing ?? [] };
}

/** The rows a question names. A value the data doesn't have would answer another question, so it is refused, not left out. */
async function questionFilters(list: FilterArgs[]): Promise<Filter[]> {
  const out: Filter[] = [];
  for (const args of list) {
    const { filter, col, missing } = await readFilter(args);
    if (missing.length) throw new Error(`"${col}" has no ${missing.map((v) => `"${v}"`).join(', ')}. Write values exactly as they are in the data.`);
    if (out.some((f) => filterKey(f) === filterKey(filter))) throw new Error(`Give one filter for "${col}", not two.`);
    out.push(filter);
  }
  return out;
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
  'filter.set': defineTool<{ on: string } & FilterArgs, ToolContext>({
    id: 'filter.set', group: 'filter', effect: 'view', model: true,
    keywords: ['filter', 'exclude', 'remove', 'without', 'only', 'just', 'keep', 'drop', 'leave out', 'filter out', 'narrow', 'between', 'after', 'before', 'since', 'from', 'range', 'subset', 'slice'],
    summary: 'Filter which rows the whole dashboard (on: "dashboard") or one chart shows: keep only some values of a column, drop some, a min/max range, or text that contains some words. One filter per column: setting a column again replaces its filter, so include values already there to add more.',
    examples: [
      { prompt: 'filter out the north and south regions', args: { on: 'dashboard', column: 'region', drop: ['North', 'South'], label: 'North and south' } },
      { prompt: 'only 2024 on this chart', args: { on: 'avg_by_region', column: 'order_date', min: '2024-01-01', max: '2024-12-31' } },
    ],
    args: () => s.object({
      on: s.oneOf(filterScopes()),
      column: s.string({ maxLength: 80, description: 'a column name or a Brief role' }),
      ...filterArgs(),
    }, FILTER_KEYS) as never,
    run: async ({ on, ...args }) => {
      const { filter: f, col, missing } = await readFilter(args);
      await writeFilters(on, setFilter(filtersOn(on), f));
      return {
        on, filter: describeFilter(f, col, 'exact'),
        ...(missing.length ? { leftOut: `Not in the data, so left out: ${missing.join(', ')}` } : {}),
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

// ---------- export ----------

/** A file saved on the person's computer, so only a person asks for it. */
const saved = { group: 'export', effect: 'read', model: false } as const;
const exports = {
  'export.png': defineTool<{ tile: string }, ToolContext>({
    ...saved, id: 'export.png',
    keywords: ['png', 'picture', 'image', 'download chart', 'save chart', 'screenshot'],
    summary: 'Save one chart as a PNG picture, as it is drawn now. Not for a chart that reads a column that may say who someone is.',
    args: () => s.object({ tile: s.oneOf(drawnTiles().map((t) => t.id)) }),
    run: ({ tile }) => exportPng(tile, titleOf(tile)),
  }),
  'export.csv': defineTool<{ tile?: string }, ToolContext>({
    ...saved, id: 'export.csv',
    keywords: ['csv', 'download', 'export', 'spreadsheet', 'excel', 'save rows', 'take the data'],
    summary: "Save a CSV file. With tile: that chart's table. Without: the rows the dashboard shows under its filters. Columns that may say who someone is are left out; a Viewer can't take a Data Product's rows.",
    args: () => s.object({ tile: s.oneOf(drawnTiles().map((t) => t.id)) }, ['tile']),
    run: ({ tile }) => (tile ? exportChartCsv(tile, titleOf(tile)) : exportRows(pack())),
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

// ---------- theme: how the app looks to this person ----------

const theme = {
  'theme.palette': defineTool<{ palette: PaletteId }, ToolContext>({
    id: 'theme.palette', group: 'theme', effect: 'view', model: true,
    keywords: ['palette', 'color palette', 'chart colors', 'color theme', 'recolor', 'minimal', 'vibrant', 'distinct', 'editorial', 'colorful', 'calmer colors', 'warmer', 'brand colors'],
    summary: `Choose the colors of every chart at once: ${PALETTES.map((p) => `${p.id} (${p.about.replace(/^./, (x) => x.toLowerCase())})`).join(', ')}. For the color of one chart, use chart.update.`,
    examples: [{ prompt: 'use the Editorial palette', args: { palette: 'editorial' } }],
    args: () => s.object({ palette: s.oneOf(PALETTES.map((p) => p.id)) }),
    run: ({ palette }) => {
      if (usePalette.getState().palette === palette) return 'No change: these are already the colors.';
      setPalette(palette);
    },
  }),
};

// ---------- people: who is in the Workspace. Only a person does these ----------

const roleArg = () => s.oneOf(ROLES, ROLES.map((r) => `${r}: ${ROLE_INFO[r].about}`).join('. '));
/** Runs an action on the Workspace that is open. */
const here = () => { const { current } = useWorkspace.getState(); if (!current) throw new Error('Open a workspace first.'); return { id: current.id, metadata: stores().metadata }; };

const people = {
  'people.invite': defineTool<{ email: string; role: Role }, ToolContext>({
    id: 'people.invite', group: 'people', effect: 'meaning', model: false, needs: 'member.manage',
    keywords: ['invite', 'add someone', 'member'],
    summary: 'Let someone join the workspace by signing in with this email address. Nothing is sent to them.',
    args: () => s.object({ email: s.string({ minLength: 3, maxLength: 254 }), role: roleArg() }),
    run: ({ email, role }) => { const { id, metadata } = here(); return metadata.invite(asked(), id, { email, role }); },
  }),
  'people.cancelInvite': defineTool<{ invite: string }, ToolContext>({
    id: 'people.cancelInvite', group: 'people', effect: 'meaning', model: false, needs: 'member.manage',
    keywords: ['cancel invitation'],
    summary: 'Take back an invitation nobody used yet.',
    args: () => s.object({ invite: s.string() }),
    run: ({ invite }) => { const { id, metadata } = here(); return metadata.cancelInvite(asked(), id, invite); },
  }),
  'people.setRole': defineTool<{ person: string; role: Role }, ToolContext>({
    id: 'people.setRole', group: 'people', effect: 'meaning', model: false, needs: 'member.manage',
    keywords: ['role', 'make owner'],
    summary: "Change someone's role. There is always an Owner.",
    args: () => s.object({ person: s.string(), role: roleArg() }),
    run: ({ person, role }) => { const { id, metadata } = here(); return metadata.setRole(asked(), id, person, role); },
  }),
  'people.remove': defineTool<{ person: string }, ToolContext>({
    id: 'people.remove', group: 'people', effect: 'meaning', model: false, needs: 'member.manage',
    keywords: ['remove someone', 'take away access'],
    summary: 'Remove someone from the workspace. They can open nothing in it from their next request on.',
    args: () => s.object({ person: s.string() }),
    run: ({ person }) => { const { id, metadata } = here(); return metadata.removeMember(asked(), id, person); },
  }),
  'people.join': defineTool<{ invite: string }, ToolContext>({
    id: 'people.join', group: 'people', effect: 'meaning', model: false,
    keywords: ['join', 'accept invitation'],
    summary: 'Join the workspace of an invitation to you, and open it.',
    args: () => s.object({ invite: s.string() }),
    run: ({ invite }) => joinWorkspace(invite),
  }),
  'people.leave': defineTool<Record<string, never>, ToolContext>({
    id: 'people.leave', group: 'people', effect: 'meaning', model: false,
    keywords: ['leave the workspace'],
    summary: 'Leave the workspace. The last Owner can\'t.',
    args: () => s.object({}) as never,
    run: () => leaveWorkspace(),
  }),
  'people.createWorkspace': defineTool<{ name: string }, ToolContext>({
    id: 'people.createWorkspace', group: 'people', effect: 'meaning', model: false,
    keywords: ['new workspace', 'new team'],
    summary: 'Make a workspace, with you as its Owner, and open it.',
    args: () => s.object({ name: s.string({ minLength: 1, maxLength: 100 }) }),
    run: ({ name }) => createWorkspace(name),
  }),
  'people.requireOtherReviewer': defineTool<{ on: boolean }, ToolContext>({
    id: 'people.requireOtherReviewer', group: 'people', effect: 'meaning', model: false, needs: 'workspace.settings',
    keywords: ['four eyes', 'require a different reviewer', 'approve their own'],
    summary: 'Require that whoever approves a draft neither submitted it nor changed it, Owners too, or let people approve their own.',
    args: () => s.object({ on: s.bool() }),
    run: ({ on }) => setFourEyes(on),
  }),
  'people.deleteWorkspace': defineTool<{ name: string }, ToolContext>({
    id: 'people.deleteWorkspace', group: 'people', effect: 'meaning', model: false, needs: 'workspace.delete',
    keywords: ['delete the workspace'],
    summary: 'Delete the workspace that is open for everyone, with its Data Products and their data. Its name confirms it.',
    args: () => s.object({ name: s.string({ minLength: 1, maxLength: 100 }) }),
    run: ({ name }) => deleteWorkspace(name),
  }),
};

// ---------- product: Data Products, their drafts and versions. Only a person does these ----------

const lines = () => useProducts.getState().lines;
const draftIds = () => lines().filter((l) => l.draft).map((l) => l.id), publishedIds = () => lines().filter((l) => l.versions.some((v) => v.state === 'published')).map((l) => l.id);
/** What can be promoted to: what is published and has no draft, and your own drafts that were sent back. */
const promotable = () => [...publishedIds(), ...useProducts.getState().sentBack.map((d) => d.productId).filter((id) => !publishedIds().includes(id))];
const person = { group: 'product', model: false } as const;

const product = {
  'product.promote': defineTool<{ title: string; columns: string[]; parts: string[]; product?: string }, ToolContext>({
    id: 'product.promote', ...person, effect: 'meaning', needs: 'draft.create',
    keywords: ['promote', 'promote again', 'data product', 'publish', 'make a draft'],
    summary: 'Upload the chosen columns, charts, words and questions as a draft of a Data Product. Nothing else leaves the browser. With `product`, it is the next version of that one, or takes the place of its draft when that was sent back to you.',
    args: (c) => { const offer = c.state.built ? offerNow() : { columns: [], parts: [] }; return s.object({ title: s.string({ minLength: 1, maxLength: 200 }), columns: s.array(s.oneOf(offer.columns.map((x) => x.name))), parts: s.array(s.oneOf(offer.parts.filter((p) => !p.stays).map((p) => p.id))), product: s.oneOf(promotable()) }, ['product']); },
    run: ({ product: next, ...chosen }) => promoteNow(chosen, next),
  }),
  'product.openDraft': defineTool<{ product: string }, ToolContext>({
    id: 'product.openDraft', ...person, effect: 'data', needs: 'draft.create',
    keywords: ['open draft'],
    summary: 'Open a draft in Build, on the data it was made with, or in Explore when it was sent back to you. Your own work comes back when you close it.',
    args: () => s.object({ product: s.oneOf(draftIds()) }),
    run: ({ product: id }) => openDraft(id),
  }),
  'product.open': defineTool<{ product: string; version?: number }, ToolContext>({
    id: 'product.open', ...person, effect: 'data', needs: 'version.read',
    keywords: ['open data product', 'read'],
    summary: 'Open what is published. Your own work comes back when you close it.',
    args: () => s.object({ product: s.oneOf(publishedIds()), version: s.int({ min: 1 }) }, ['version']),
    run: ({ product: id, version }) => openPublished(id, version),
  }),
  'product.ask': defineTool<{ question: string }, ToolContext>({
    id: 'product.ask', ...person, effect: 'read',
    keywords: ['reviewed question'],
    summary: 'Answer a question kept with the open Data Product. It needs no model.',
    args: (c) => s.object({ question: s.oneOf(c.state.reviewed.map((q) => q.id)) }),
    run: ({ question }) => askKept(question),
  }),
  'product.close': defineTool<{ discard?: boolean }, ToolContext>({
    id: 'product.close', ...person, effect: 'data',
    keywords: ['close', 'back to my work'],
    summary: 'Close the Data Product that is open, and go back to your own work. What you changed in a draft waits in this browser, unless `discard` is true.',
    args: () => s.object({ discard: s.bool() }, ['discard']),
    run: ({ discard }) => closeProduct(discard),
  }),
  'product.discard': defineTool<Record<string, never>, ToolContext>({
    id: 'product.discard', ...person, effect: 'data',
    keywords: ['discard changes'],
    summary: 'Let go of what you changed in the open draft, and show it as it was saved.',
    args: () => s.object({}) as never,
    run: () => discardChanges(),
  }),
  'product.repair': defineTool<Record<string, never>, ToolContext>({
    id: 'product.repair', ...person, effect: 'data', needs: 'draft.create',
    keywords: ['fix the data', 'repair draft', 'change columns of a draft'],
    summary: 'Open the sources of your own draft that was sent back, to put its data right in place: its files, their cleaning, and which columns are in it. Nothing changes for others until you save it.',
    args: () => s.object({}) as never,
    run: () => startRepair(),
  }),
  'product.leaveOut': defineTool<{ columns: string[] }, ToolContext>({
    id: 'product.leaveOut', ...person, effect: 'data', needs: 'draft.create',
    keywords: ['exclude columns', 'include a column'],
    summary: 'Say which columns stay out of the draft whose data you are putting right. Refused when a chart, question or definition reads one.',
    args: () => s.object({ columns: s.array(s.oneOf(columnsNow().map((c) => c.name))) }),
    run: ({ columns }) => leaveOut(columns),
  }),
  'product.saveDraft': defineTool<Record<string, never>, ToolContext>({
    id: 'product.saveDraft', ...person, effect: 'meaning',
    keywords: ['save draft'],
    summary: 'Save what you changed in the open draft. A check of something you changed has to be made again.',
    args: () => s.object({}) as never,
    run: () => saveDraft(),
  }),
  'product.submit': defineTool<{ releaseNote?: string }, ToolContext>({
    id: 'product.submit', ...person, effect: 'meaning',
    keywords: ['submit for review', 'ask for review'],
    summary: 'Submit the open draft for review, with a review DataPier makes of it: its columns, what changed, its SQL and what may be wrong. It has to be submitted before it can be published.',
    args: () => s.object({ releaseNote: s.string({ maxLength: MAX_NOTE }) }, ['releaseNote']),
    run: ({ releaseNote }) => submitDraft(releaseNote),
  }),
  'product.requestChanges': defineTool<{ note: string }, ToolContext>({
    id: 'product.requestChanges', ...person, effect: 'meaning', needs: 'review.record',
    keywords: ['request changes', 'send back'],
    summary: 'Send the open draft back to who made it, with a note on what to change. They see it in Explore, and can change the draft or promote it again.',
    args: () => s.object({ note: s.string({ minLength: 1, maxLength: MAX_NOTE }) }),
    run: ({ note }) => requestChanges(note),
  }),
  'product.deleteDraft': defineTool<{ product: string }, ToolContext>({
    id: 'product.deleteDraft', ...person, effect: 'meaning',
    keywords: ['delete draft'],
    summary: 'Delete a draft and its uploaded data for good.',
    args: () => s.object({ product: s.oneOf(draftIds()) }),
    run: ({ product: id }) => deleteDraft(id),
  }),
  'product.newData': defineTool<{ product: string }, ToolContext>({
    id: 'product.newData', ...person, effect: 'meaning', needs: 'draft.create',
    keywords: ['new data', 'next month'],
    summary: 'Upload the data that is open as the next version of a Data Product, with the same charts, questions and definitions, or in place of the data of a draft that was sent back to you. Questions and words have to be checked again, and so do definitions nobody confirmed.',
    args: () => s.object({ product: s.oneOf(promotable()) }),
    run: ({ product: sameAs }) => promoteNow({ sameAs }),
  }),
  'product.refresh': defineTool<{ product: string; from: 'source' | 'file' }, ToolContext>({
    id: 'product.refresh', ...person, effect: 'meaning', needs: 'review.record',
    keywords: ['refresh', 'one click refresh', 'pull the data again', 'drop a new file'],
    summary: 'Read the data of a published Data Product again, from where it came or from the file you chose, as a draft of the next version. It runs the checks, the data contract and the reviewed questions, and shows what differs. A person still publishes it.',
    args: () => s.object({ product: s.oneOf(publishedIds()), from: s.oneOf(['source', 'file'] as const) }),
    run: ({ product: id, from }) => refreshProduct(id, from),
  }),
  'product.nextVersion': defineTool<Record<string, never>, ToolContext>({
    id: 'product.nextVersion', ...person, effect: 'meaning', needs: 'draft.create',
    keywords: ['edit published', 'new version'],
    summary: 'Start a draft of the next version from the published one that is open. Readers see no change until it is published.',
    args: () => s.object({}) as never,
    run: () => nextVersion(),
  }),
  'product.keepQuestion': defineTool<{ answer: string }, ToolContext>({
    id: 'product.keepQuestion', ...person, effect: 'meaning', needs: 'draft.create',
    keywords: ['keep question', 'reviewed question'],
    summary: 'Keep an answer in the open draft, as a question readers can ask without a model.',
    args: (c) => s.object({ answer: s.oneOf(Object.keys(c.state.answers)) }),
    run: ({ answer: id }) => keepQuestion(id),
  }),
  'product.dropQuestion': defineTool<{ question: string }, ToolContext>({
    id: 'product.dropQuestion', ...person, effect: 'meaning', needs: 'draft.create',
    keywords: ['remove question'],
    summary: 'Take a question out of the open draft.',
    args: (c) => s.object({ question: s.oneOf(c.state.reviewed.map((q) => q.id)) }),
    run: ({ question }) => dropQuestion(question),
  }),
  'product.check': defineTool<{ kind: ReviewKind; item: string; ok: boolean }, ToolContext>({
    id: 'product.check', ...person, effect: 'meaning', needs: 'review.record',
    keywords: ['check', 'review', 'confirm'],
    summary: 'Record that you checked a definition, a question or some words of the open draft, or take that back. The check goes when what it was of changes.',
    args: () => s.object({ kind: s.oneOf(REVIEW_KINDS), item: s.string({ maxLength: 200 }), ok: s.bool() }),
    run: ({ ok, ...item }) => check(item, ok),
  }),
  'product.preview': defineTool<{ on: boolean }, ToolContext>({
    id: 'product.preview', ...person, effect: 'view',
    keywords: ['preview as executive', 'see as a viewer'],
    summary: 'See the open draft as a Viewer will once it is published, on the same data, or stop.',
    args: () => s.object({ on: s.bool() }),
    run: ({ on }) => preview(on),
  }),
  'product.publish': defineTool<{ expiresOn?: string }, ToolContext>({
    id: 'product.publish', ...person, effect: 'meaning', needs: 'version.publish',
    keywords: ['approve and publish', 'verify and publish'],
    summary: 'Approve the submitted draft that is open, under your name, and make it what readers see. A published version never changes. `expiresOn` is the last day it is current, such as 2027-01-31.',
    args: () => s.object({ expiresOn: s.string({ maxLength: 10 }) }, ['expiresOn']),
    run: ({ expiresOn }) => publishDraft(expiresOn),
  }),
  'product.expiry': defineTool<{ product: string; on?: string }, ToolContext>({
    id: 'product.expiry', ...person, effect: 'meaning', needs: 'product.expiry',
    keywords: ['expiry date', 'out of date', 'stale'],
    summary: 'Say the last day a published Data Product is current, such as 2027-01-31. From the next day on, readers see that it is out of date. Without `on`, it no longer expires.',
    args: () => s.object({ product: s.oneOf(publishedIds()), on: s.string({ maxLength: 10 }) }, ['on']),
    run: ({ product: id, on }) => setExpiry(id, on ?? null),
  }),
  'product.seen': defineTool<Record<string, never>, ToolContext>({
    id: 'product.seen', ...person, effect: 'view', needs: 'version.read',
    keywords: ['since your last visit', 'dismiss'],
    summary: 'Say that you have read what is new in the published version that is open.',
    args: () => s.object({}) as never,
    run: () => markSeen(),
  }),
  'product.packet': defineTool<{ as: 'json' | 'pdf' }, ToolContext>({
    id: 'product.packet', ...person, effect: 'read', needs: 'draft.create',
    keywords: ['compliance packet', 'export the review', 'audit'],
    summary: 'Save the review, flags, overrides and sign-off of the open version as one file: JSON, or a page to print as a PDF. It has no rows of the data.',
    args: () => s.object({ as: s.oneOf(['json', 'pdf'] as const) }),
    run: ({ as }) => exportPacket(as),
  }),
  'product.withdraw': defineTool<{ product: string; version: number }, ToolContext>({
    id: 'product.withdraw', ...person, effect: 'meaning', needs: 'version.withdraw',
    keywords: ['withdraw a version', 'unpublish'],
    summary: 'Take a published version away from readers. They get the one before, if there is one.',
    args: () => s.object({ product: s.string(), version: s.int({ min: 1 }) }),
    run: ({ product, version }) => withdraw(product, version),
  }),
  'product.purge': defineTool<{ product: string; version: number }, ToolContext>({
    id: 'product.purge', ...person, effect: 'meaning', needs: 'version.purge',
    keywords: ['delete the data of a version'],
    summary: "Delete a version's uploaded data for good. The record that it was published stays.",
    args: () => s.object({ product: s.string(), version: s.int({ min: 1 }) }),
    run: ({ product, version }) => purge(product, version),
  }),
  'product.setPublic': defineTool<{ product: string; public: boolean; name?: string }, ToolContext>({
    id: 'product.setPublic', ...person, effect: 'meaning', needs: 'product.public',
    keywords: ['publish to public', 'make private'],
    summary: 'Let anyone who signs in read the newest version of a Data Product, or only the workspace. Its name confirms that it becomes public.',
    args: () => s.object({ product: s.string(), public: s.bool(), name: s.string({ maxLength: 200 }) }, ['name']),
    run: ({ product, public: open, name }) => setPublic(product, open, name),
  }),
  'product.addConnection': defineTool<{ name: string; url: string }, ToolContext>({
    id: 'product.addConnection', ...person, effect: 'meaning', needs: 'connection.list',
    keywords: ['list a server', 'connection'],
    summary: 'List a ClickHouse server for everyone in the workspace: its name and address, never how to sign in.',
    args: () => s.object({ name: s.string({ minLength: 1, maxLength: 100 }), url: s.string({ minLength: 1, maxLength: 300 }) }),
    run: ({ name, url }) => addConnection(name, serverUrl(url, location.protocol)),
  }),
  'product.removeConnection': defineTool<{ connection: string }, ToolContext>({
    id: 'product.removeConnection', ...person, effect: 'meaning', needs: 'connection.list',
    keywords: ['remove a server'],
    summary: 'Take a server off the list. People who saved how to sign in to it keep that.',
    args: () => s.object({ connection: s.oneOf(useProducts.getState().connections.map((c) => c.id)) }),
    run: ({ connection }) => removeConnection(connection),
  }),
};

// ---------- measure: the workspace's shared measures. Only a person defines or takes one ----------

const listed = () => useMeasures.getState().list.map((m) => m.id);
const usedMeasure = (c: ToolContext) => (c.state.history.present.brief.measures ?? []).map((m) => m.id);
const warned = s.array(s.string({ maxLength: 100 }), { maxItems: 5000 });
const measure = {
  'measure.define': defineTool<{ measure: MeasureSpec; id?: string; warned?: string[] }, ToolContext>({
    id: 'measure.define', ...person, effect: 'meaning', needs: 'measure.manage',
    keywords: ['define a measure', 'shared measure', 'change a measure'],
    summary: 'Define a measure for every Data Product of the workspace, or with `id` change one. Refused, naming them, while a Data Product that uses it is not in `warned`. Each keeps the measure it has.',
    args: () => s.object({ measure: measureSpec, id: s.string({ maxLength: 100 }), warned }, ['id', 'warned']),
    run: ({ measure: spec, id, warned: told }) => defineMeasure(spec, id, told),
  }),
  'measure.delete': defineTool<{ measure: string; warned?: string[] }, ToolContext>({
    id: 'measure.delete', ...person, effect: 'meaning', needs: 'measure.manage',
    keywords: ['delete a shared measure'],
    summary: 'Take a measure off the workspace\'s list. Refused, naming them, while a Data Product that uses it is not in `warned`. Each keeps the measure it has.',
    args: () => s.object({ measure: s.oneOf(listed()), warned }, ['warned']),
    run: ({ measure: id, warned: told }) => deleteMeasure(id, told),
  }),
  'measure.use': defineTool<{ measure: string }, ToolContext>({
    id: 'measure.use', ...person, effect: 'meaning',
    keywords: ['use a shared measure', 'take the newer measure'],
    summary: 'Use a shared measure on the dashboard that is open: among its headline numbers, and in charts and questions. When it has an older one, take the newer.',
    args: () => s.object({ measure: s.oneOf(listed()) }),
    run: ({ measure: id }) => takeMeasure(id),
  }),
  'measure.drop': defineTool<{ measure: string }, ToolContext>({
    id: 'measure.drop', ...person, effect: 'meaning',
    keywords: ['stop using a shared measure'],
    summary: 'Stop using a shared measure on the dashboard that is open. Refused while a chart or question needs it.',
    args: (c) => s.object({ measure: s.oneOf(usedMeasure(c)) }),
    run: ({ measure: id }) => dropMeasure(id),
  }),
};

// ---------- contract: what a Data Product's data has to be like. Only a person sets it ----------

const contract = {
  'contract.set': defineTool<{ contract: Contract }, ToolContext>({
    id: 'contract.set', ...person, effect: 'meaning', needs: 'contract.set',
    keywords: ['data contract', 'expectations', 'freshness', 'unique key'],
    summary: 'Say what the data of the open Data Product has to be like, now and in every next version: its columns, key, missing values, rows and how new it is. Each break is an error that stops publishing.',
    args: () => s.object({ contract: contractSchema }),
    run: ({ contract: c }) => saveContract(c),
  }),
  'contract.remove': defineTool<Record<string, never>, ToolContext>({
    id: 'contract.remove', ...person, effect: 'meaning', needs: 'contract.set',
    keywords: ['remove the data contract'],
    summary: 'Take the data contract of the open Data Product away. Its next versions are no longer checked against it.',
    args: noArgs as never,
    run: () => { if (!useContract.getState().held) throw new Error('This Data Product has no contract.'); return saveContract(null); },
  }),
};

// ---------- flag: what is worth a look before a version is published, and what readers ask ----------

const openFlags = () => useFlagList.getState().flags.filter((f) => f.status === 'open');
/** What of a draft a flag can be about. Empty without one, so the Tool can't be used then. */
const flaggable = (c: ToolContext) => (c.state.product?.kind === 'draft' ? ['draft', ...fieldIds(c)] : []);
const about = (item: string) => (item === 'draft' ? { kind: 'suggestion' as const } : { kind: 'definition' as const, item });
const flagWords = { title: s.string({ minLength: 1, maxLength: MAX_FLAG_TITLE }), detail: s.string({ maxLength: MAX_FLAG_DETAIL }) };
type FlagArgs = { about: string; severity: Severity; title: string; detail?: string };
const flagged = ({ about: item, severity, title, detail }: FlagArgs) => ({ ...about(item), severity, title: title.trim(), ...(detail?.trim() ? { detail: detail.trim() } : {}) });

const flag = {
  'flag.suggest': defineTool<FlagArgs, ToolContext>({
    id: 'flag.suggest', group: 'flag', effect: 'read', model: true,
    keywords: ['flag', 'review the draft', 'look for problems', 'anything wrong with this draft', 'suspicious', 'worth a look'],
    summary: 'Flag something in the open draft for the person who checks it: a definition by its ID, or "draft" for anything else. It is only a suggestion and never stops a version. Say what to look at in words and counts. Never put a row or a value of the data in it.',
    examples: [{ prompt: 'look for problems in this draft', args: { about: 'draft', severity: 'warning', title: 'Two charts count the same rows twice', detail: 'Compare their filters.' } }],
    args: (c) => s.object({ about: s.oneOf(flaggable(c)), severity: s.oneOf(['warning', 'info'] as const), ...flagWords }, ['detail']) as never,
    run: (args) => raiseFlag(flagged(args), true),
  }),
  'flag.raise': defineTool<FlagArgs, ToolContext>({
    id: 'flag.raise', group: 'flag', effect: 'meaning', model: false, needs: 'flag.resolve',
    keywords: ['flag a definition', 'raise a flag'],
    summary: 'Flag a definition of the open draft, or the draft. An error keeps it from being published until it is resolved or an Owner overrides it.',
    args: (c) => s.object({ about: s.oneOf(flaggable(c)), severity: s.oneOf(SEVERITIES), ...flagWords }, ['detail']) as never,
    run: (args) => raiseFlag(flagged(args)),
  }),
  'flag.resolve': defineTool<{ flag: string; note?: string }, ToolContext>({
    id: 'flag.resolve', group: 'flag', effect: 'meaning', model: false, needs: 'flag.resolve',
    keywords: ['resolve a flag', 'dismiss'],
    summary: 'Settle an open flag of the draft, with a note if you like. An error a check found is settled by fixing it, not here.',
    args: () => s.object({ flag: s.oneOf(openFlags().filter((f) => f.source !== 'reader_question').map((f) => f.id)), note: s.string({ maxLength: MAX_NOTE }) }, ['note']),
    run: ({ flag: id, note: said }) => resolveFlag(id, said),
  }),
  'flag.override': defineTool<{ flag: string; note: string }, ToolContext>({
    id: 'flag.override', group: 'flag', effect: 'meaning', model: false, needs: 'error.override',
    keywords: ['override an error', 'publish anyway'],
    summary: 'As an Owner, let the draft be published with an error, and say why. Readers see your note and your name.',
    args: () => s.object({ flag: s.oneOf(openFlags().filter((f) => f.severity === 'error').map((f) => f.id)), note: s.string({ minLength: 1, maxLength: MAX_NOTE }) }),
    run: ({ flag: id, note: said }) => overrideFlag(id, said),
  }),
  'flag.ask': defineTool<{ question: string }, ToolContext>({
    id: 'flag.ask', group: 'flag', effect: 'meaning', model: false, needs: 'question.send',
    keywords: ['send to build', 'ask an engineer'],
    summary: 'Send a question about the published version that is open to its Engineers. Their answer shows here, in Brief.',
    args: () => s.object({ question: s.string({ minLength: 1, maxLength: MAX_FLAG_TITLE }) }),
    run: ({ question }) => sendQuestion(question),
  }),
  'flag.answer': defineTool<{ flag: string; text: string; answer?: string }, ToolContext>({
    id: 'flag.answer', group: 'flag', effect: 'meaning', model: false, needs: 'question.answer',
    keywords: ['answer a reader'],
    summary: "Answer a reader's question, for the reader who asked. `answer` adds a chart: a question kept here or one just answered. How it is worked out is kept, never its result, and it runs again on every version.",
    args: () => s.object({ flag: s.oneOf(openFlags().filter((f) => f.source === 'reader_question').map((f) => f.id)), text: s.string({ minLength: 1, maxLength: MAX_NOTE }), answer: s.oneOf(answersToGive().map((a) => a.id)) }, ['answer']),
    run: ({ flag: id, text, answer: with_ }) => answerQuestion(id, text, with_),
  }),
  'flag.showAnswer': defineTool<{ flag: string }, ToolContext>({
    id: 'flag.showAnswer', group: 'flag', effect: 'read', model: false,
    keywords: ['show the answer'],
    summary: "Work an Engineer's answer to your question out on the version that is open.",
    args: () => s.object({ flag: s.oneOf(useFlagList.getState().flags.filter((f) => f.reply?.question).map((f) => f.id)) }),
    run: ({ flag: id }) => showReply(id),
  }),
};

// ---------- discussion: threads and notifications. Only a person does these ----------

const said = { group: 'discussion', model: false } as const;
const discussion = {
  'discussion.open': defineTool<{ chart?: string; thread?: string }, ToolContext>({
    id: 'discussion.open', ...said, effect: 'view',
    keywords: ['discussion', 'threads', 'comments'],
    summary: 'Show the threads of the open Data Product, beside it. With `chart`, a new thread is about that chart.',
    args: () => s.object({ chart: s.string(), thread: s.string() }, ['chart', 'thread']),
    run: (at) => showDiscussion(at),
  }),
  'discussion.comment': defineTool<{ text: string; thread?: string; chart?: string; attach?: string; mentions?: string[] }, ToolContext>({
    id: 'discussion.comment', ...said, effect: 'meaning', needs: 'comment.add',
    keywords: ['comment', 'reply', 'mention', 'start a thread'],
    summary: 'Start a thread on the open Data Product or one of its charts, or reply in one. `attach` adds a chart as a card: its settings and filters, never its rows. It verifies nothing.',
    args: () => s.object({ text: s.string({ minLength: 1, maxLength: MAX_COMMENT }), thread: s.string(), chart: s.string(), attach: s.string(), mentions: s.array(s.string(), { maxItems: MAX_MENTIONS }) }, ['thread', 'chart', 'attach', 'mentions']),
    run: ({ mentions = [], ...given }) => postComment({ ...given, mentions }),
  }),
  'discussion.openCard': defineTool<{ thread: string; comment: string }, ToolContext>({
    id: 'discussion.openCard', ...said, effect: 'data',
    keywords: ['open chart card'],
    summary: "Open a chart card's version, with its filters and its chart.",
    args: () => s.object({ thread: s.string(), comment: s.string() }),
    run: ({ thread, comment }) => openCard(thread, comment),
  }),
  'notification.open': defineTool<{ notification: string }, ToolContext>({
    id: 'notification.open', ...said, effect: 'data',
    keywords: ['open notification'],
    summary: 'Go to what a notification is about, and mark it read.',
    args: () => s.object({ notification: s.string() }),
    run: ({ notification }) => openNotice(notification),
  }),
  'notification.markRead': defineTool<{ notification?: string }, ToolContext>({
    id: 'notification.markRead', ...said, effect: 'view',
    keywords: ['mark as read', 'clear notifications'],
    summary: 'Mark one of your notifications as read, or all of them.',
    args: () => s.object({ notification: s.string() }, ['notification']),
    run: ({ notification }) => markRead(notification ? [notification] : undefined),
  }),
};

// ---------- source, dataset: several sources, and the workspace's registry ----------

const sourceIds = (c: ToolContext) => sourcesNow(c.state).map((x) => x.id);
const datasetIds = () => useSources.getState().list.map((d) => d.id);
const source = {
  'source.open': defineTool<{ dataset: string }, ToolContext>({
    id: 'source.open', group: 'source', effect: 'data', model: false,
    keywords: ['open dataset', 'add source'],
    summary: 'Open a dataset of the workspace beside what is open, or on its own when nothing is. The dashboard stays as it is until sources are combined.',
    args: () => s.object({ dataset: s.oneOf(datasetIds()) }),
    run: ({ dataset }) => openDataset(dataset),
  }),
  'source.addLink': defineTool<{ link: string; part?: string; rows?: number }, ToolContext>({
    id: 'source.addLink', group: 'source', effect: 'data', model: false,
    keywords: ['add a link', 'add hugging face dataset'],
    summary: 'Add the data behind a link beside what is open: a CSV, Parquet or JSON file on the web, or a Hugging Face dataset, with `part` and the most `rows` to load. The dashboard stays as it is until sources are combined.',
    args: () => s.object({ link: s.string({ minLength: 1, maxLength: 4000 }), part: s.string(), rows: s.int({ min: 1 }) }, ['part', 'rows']),
    run: ({ link, part, rows }) => addLink(link, part, rows),
  }),
  'source.openAlone': defineTool<{ source: string }, ToolContext>({
    id: 'source.openAlone', group: 'source', effect: 'data', model: false,
    keywords: ['open one file', 'switch source', 'preview source'],
    summary: 'Show one of the open sources on the dashboard, on its own. The others stay beside it, to be combined or switched to.',
    args: (c) => s.object({ source: s.oneOf(sourceIds(c)) }),
    run: ({ source: id }) => openAlone(id),
  }),
  'source.remove': defineTool<{ source: string }, ToolContext>({
    id: 'source.remove', group: 'source', effect: 'data', model: false,
    keywords: ['close source'],
    summary: 'Close a source the dashboard is not made of.',
    args: (c) => s.object({ source: s.oneOf(sourceIds(c)) }),
    run: ({ source: id }) => removeSource(id),
  }),
  'source.addStep': defineTool<{ source: string; step: NewStep; reason?: string }, ToolContext>({
    id: 'source.addStep', group: 'source', effect: 'data', model: false,
    keywords: ['clean', 'cast', 'rename', 'deduplicate', 'drop column', 'map values'],
    summary: 'Add a cleaning step to one source. It is tried on the rows first, and refused when it cannot run. The dashboard has it once the sources are combined.',
    args: (c) => s.object({ source: s.oneOf(sourceIds(c)), step: newStep, reason: s.string({ maxLength: 200 }) }, ['reason']),
    run: ({ source: id, step, reason }) => addStep(id, step, reason),
  }),
  'source.dropStep': defineTool<{ source: string; step: string }, ToolContext>({
    id: 'source.dropStep', group: 'source', effect: 'data', model: false,
    keywords: ['remove step'],
    summary: 'Take a cleaning step of a source back.',
    args: (c) => s.object({ source: s.oneOf(sourceIds(c)), step: s.oneOf(c.state.sources.flatMap((x) => x.steps.map((y) => y.id))) }),
    run: ({ source: id, step }) => dropStep(id, step),
  }),
  'source.combine': defineTool<{ recipe: Recipe }, ToolContext>({
    id: 'source.combine', group: 'source', effect: 'data', model: false,
    keywords: ['combine', 'union', 'append', 'join', 'lookup'],
    summary: 'Make one table of the open sources, by adding rows or looking up columns, and show the dashboard over it. Refused, with nothing changed, when a lookup would repeat rows or a source is not all here.',
    args: () => s.object({ recipe }),
    run: ({ recipe: how }) => combine(how),
  }),
  'source.addPostStep': defineTool<{ step: NewPostJoinStep }, ToolContext>({
    id: 'source.addPostStep', group: 'source', effect: 'data', model: false,
    keywords: ['filter joined rows', 'trim spaces', 'choose columns'],
    summary: 'Add a step to the combined table: keep some rows by a column of any source, or choose its columns and trim spaces. Refused, with nothing changed, when it cannot run.',
    args: () => s.object({ step: newPostJoinStep }),
    run: ({ step }) => addPostStep(step),
  }),
  'source.dropPostStep': defineTool<{ step: string }, ToolContext>({
    id: 'source.dropPostStep', group: 'source', effect: 'data', model: false,
    keywords: ['remove filter', 'remove trim'],
    summary: 'Take back a step of the combined table.',
    args: (c) => s.object({ step: s.oneOf(c.state.combined?.pipeline.gold.steps.filter(isPostJoin).map((x) => x.id) ?? []) }),
    run: ({ step }) => dropPostStep(step),
  }),
  'source.separate': defineTool({
    id: 'source.separate', group: 'source', effect: 'data', model: false,
    keywords: ['take apart', 'uncombine'],
    summary: 'Show the dashboard over the first source alone again. The other sources stay open.',
    args: noArgs,
    run: () => separate(),
  }),
};
const dataset = {
  'dataset.register': defineTool<{ source: string; name: string; grain: string[] }, ToolContext>({
    id: 'dataset.register', group: 'dataset', effect: 'meaning', model: false, needs: 'dataset.register',
    keywords: ['save to workspace', 'register dataset'],
    summary: 'Upload an open source to the workspace: raw, or Silver when it has cleaning steps. You and the Engineers can open it, and Viewers never can.',
    args: (c) => s.object({ source: s.oneOf(sourceIds(c)), name: s.string({ minLength: 1, maxLength: 200 }), grain: s.array(s.string({ minLength: 1, maxLength: 1000 }), { maxItems: 20 }) }),
    run: ({ source: id, name, grain }) => registerSource(id, name, grain),
  }),
  'dataset.remove': defineTool<{ dataset: string }, ToolContext>({
    id: 'dataset.remove', group: 'dataset', effect: 'meaning', model: false,
    keywords: ['delete dataset'],
    summary: 'Delete a raw or Silver dataset of the workspace, with its file. Your own, or any of them as an Engineer.',
    args: () => s.object({ dataset: s.oneOf(datasetIds()) }),
    run: ({ dataset: id }) => unregister(id),
  }),
};

export const TOOLS = { ...source, ...dataset, ...data, ...answer, ...model, ...brief, ...history, ...questionTools, ...layout, ...chart, ...annotate, ...block, ...filters, ...exports, ...tile, ...sql, ...theme, ...people, ...product, ...measure, ...contract, ...flag, ...discussion };

export type ToolId = keyof typeof TOOLS;
type ArgsOf<K extends ToolId> = (typeof TOOLS)[K] extends Tool<infer A, ToolContext> ? A : never;

/** Tools a caller may see, for the model's catalog and the UI. */
export const toolsFor = (by: Caller) => visibleTo(Object.values(TOOLS) as Tool<unknown, ToolContext>[], by);

/**
 * Groups a prompt's run may use. `questions` stays out: the prompt box only appears once the dashboard
 * is built, and skipping or building changes no record a Proposal could hold back.
 */
export const RUN_GROUPS = ['data', 'answer', 'model', 'brief', 'chart', 'block', 'filter', 'tile', 'layout', 'sql', 'theme', 'flag'] as const;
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
/** Tools that take SQL as written. On what others published, a model says what to look up, and DataPier writes the SQL (ADR 0004). */
const FREE_SQL = new Set(['data.query', 'sql.setText', 'sql.run', 'sql.pin']);
const readsPublished = () => useApp.getState().product?.kind === 'published' || useWorkspace.getState().asViewer;

export async function runById(id: string, args: unknown, by: Caller): Promise<ToolResult> {
  const tool = (TOOLS as Record<string, Tool<unknown, ToolContext>>)[id];
  const allowed = !tool?.needs || iMay(tool.needs, { by: by === 'user' ? 'person' : 'agent' });
  const result: ToolResult = by !== 'user' && FREE_SQL.has(id) && readsPublished() ? { ok: false, refused: true, error: 'A published Data Product is open, so no SQL is taken here. Use answer.show with spec.' } : allowed ? await invoke(tool, args, by, ctx()) : { ok: false, refused: true, error: "Your role in this workspace doesn't allow that. Ask an Owner." };
  logEvent({
    kind: 'tool', source: by === 'user' ? 'You' : by === 'model' ? 'Model' : 'Rule', title: id,
    status: result.ok ? 'ok' : result.refused ? 'blocked' : 'error',
    request: args, response: result.ok ? result.result : undefined, error: result.ok ? undefined : result.error,
  });
  return result;
}

// In Auto, DataPier applies its own readability fixes after each build, as one undo step.
onBuilt('auto-readability-fixes', async () => {
  // Not to what others will read, or have published.
  if (useApp.getState().mode !== 'auto' || isGuest(useApp.getState())) return;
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
  return drawnTiles().map((t) => {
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

export const titleOf = (id: string) => {
  const words = tiles().find((t) => t.id === id);
  if (words && isBlock(words)) return shortWords(blockWords(words.source));
  return ruleTiles().find((t) => t.id === id)?.title ?? id;
};
/** The first words of a block, to name it by. */
export const shortWords = (text: string) => { const w = plainWords(text); return w.length > 40 ? `${w.slice(0, 39).trimEnd()}…` : w; };

/** Run a prompt rule's calls as one undo step, then say in the chat what changed. */
export async function runRuleCalls(calls: RuleCall[], understood: string[], talk?: Talk) {
  const errors: string[] = [];
  const fix = calls.length === 1 && calls[0].tool === 'tile.applySuggestions' ? calls[0].args.tile : undefined;
  if (typeof fix === 'string' && !withSuggestions(true).includes(fix)) return note(`"${titleOf(fix)}" needs no fixes: DataPier found nothing that makes it hard to read.`, talk);
  const start = useApp.getState().history.present;
  await inOneStep(async () => {
    for (const c of calls) {
      const r = await runById(c.tool, c.args, 'rule');
      if (!r.ok) errors.push(r.error);
    }
  });
  const where = [...new Set(calls.map((c) => c.args.tile).filter((t): t is string => typeof t === 'string'))].map((t) => `"${titleOf(t)}"`);
  if (errors.length) return note(`I tried to ${understood.join(' and ')}, but: ${errors.join(' ')}`, talk);
  const id = newId();
  addChat({ kind: 'note', id, text: `Done: ${understood.join(' and ')}${where.length ? ` on ${where.join(', ')}` : ''}. Undo reverts it.` }, talk);
  creditChange(id, start);
}

