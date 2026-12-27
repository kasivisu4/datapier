// A prompt's run: a short loop in which the model calls Tools until it is done.
// Only the Tools a prompt probably needs are loaded (found in the browser with BM25), every step has a
// measured token budget, and what the model sees of results follows the privacy rule.
import { databaseName } from '../core/dialect';
import { partName } from '../core/drill';
import { FORECAST_RULES, MODEL_RULES, PAST_OR_FUTURE, asksOnly, earlierText, madeUpLine, measureHint, messageSoFar, nextQuestions, sameCall, unreadValues } from './turns';
import { isBlock, type Takeaway } from '../core/layout';
import { columnsInPrompt, profileText } from './profileText';
import { describeFilter, filterColumn, filterValues, type Filter } from '../core/filter';
import { searchTools } from '../core/toolIndex';
import { fieldTypes, pack, selectedRows, useApp, brief as currentBrief, tiles as currentTiles, tileSpec } from '../app/store';
import { refKind, refName, settingsOf } from '../core/chartSpec';
import { logEvent } from '../app/log';
import { RUN_TOOLS, TOOLS, describeTool, runById, toolIndex } from '../tools';
import { chatJson, trustOf, type ChatMessage, type LlmSettings } from './client';
import type { ToolResult } from '../core/tool';
import { optionLabel } from '../core/brief';
import { withoutValues } from '../core/privacy';

/** Token budget per part of a step, for an 8k-context model. Measured as characters / 4. */
export const BUDGET = { fixed: 450, tools: 1500, names: 400, state: 1300, results: 1200 } as const;

/** @guide prompts 20 Ask for anything else
 * With a [model](models) connected, ask in your own words: "which state is highest?", "add a target line at 5". An answer comes with a chart you can [[Pin to dashboard]] and the query behind it.
 *
 * The model works with the same [tools](tools) as you and as Claude. It can't reach anything else.
 */

/** @guide agents 30 3. Ask
 * - "What's on my DataPier dashboard?"
 * - "Show only the top 5, and highlight the highest"
 * - "Put these two charts side by side"
 */

export const LIMITS = { steps: 6, loaded: 8, firstRetrieval: 6, searchRetrieval: 4, callsPerStep: 4, rows: 20, resultChars: 600 } as const;

const approxTokens = (s: string) => Math.ceil(s.length / 4);

export interface RunCall {
  tool: string;
  args: Record<string, unknown>;
  ok: boolean;
  /** What the model is told happened. */
  result: string;
}

export interface RunOutcome {
  calls: RunCall[];
  message: string;
  /** What stopped it, in the words the model was told. For the person to open, never the message itself. */
  why?: string;
  steps: number;
  /** Questions to ask next, from the model. */
  next?: string[];
}

interface StepReply {
  calls: { tool: string; args: Record<string, unknown> }[];
  done: boolean;
  message: string;
  next?: string[];
}

const SEARCH = 'tools.search';
/** Asks for the answer itself, once a run has it and can call nothing more. */
const SAY_IT = 'You can call nothing more. Set calls to [] and done to true, and answer the prompt in "message" from the results above. Name no tools.';

/** Tools whose result holds the numbers an answer is written from. */
const READS = /^(answer\.|data\.query$)/;

/** Both ends of a long result: the last periods of a trend matter as much as the first, and so does the bottom of a ranking. */
function endsOf(rows: unknown[]) {
  if (rows.length <= LIMITS.rows) return { rows };
  const half = LIMITS.rows / 2;
  return { ofAllRows: extremes(rows as Record<string, unknown>[]), firstRows: rows.slice(0, half), notShown: `${rows.length - LIMITS.rows} rows between these. The highest and lowest of all rows are in ofAllRows`, lastRows: rows.slice(-half) };
}

/** The rows with the lowest and highest value of each number column: read from the ends alone, a model would name the wrong ones. */
function extremes(rows: Record<string, unknown>[]) {
  const numbers = Object.keys(rows[0] ?? {}).filter((c) => rows.some((r) => typeof r[c] === 'number') && rows.every((r) => r[c] == null || typeof r[c] === 'number'));
  return Object.fromEntries(numbers.slice(0, 3).map((c) => {
    const known = rows.filter((r) => r[c] != null);
    const pick = (better: (a: number, b: number) => boolean) => known.reduce((best, r) => (better(r[c] as number, best[c] as number) ? r : best));
    return [c, { lowest: pick((a, b) => a < b), highest: pick((a, b) => a > b) }];
  }));
}

/** What the model may see of a Tool's result. Cloud models get only the shape unless values may be shared. */
export function forModel(tool: string, result: unknown, share: boolean, most: number = LIMITS.resultChars): string {
  let r = result;
  if (r && typeof r === 'object' && 'rows' in r && Array.isArray((r as { rows: unknown[] }).rows)) {
    const { rows, ...rest } = r as { rows: unknown[] };
    r = share ? { ...rest, ...endsOf(rows), rowCount: rows.length } : { ...rest, rowCount: rows.length };
  }
  // What an answer was filtered by names values too: the person's filters, or the part they zoomed in on.
  const by = r && typeof r === 'object' ? (r as { filtered?: { applied: boolean; filters: string[] } }).filtered : undefined;
  if (!share && by) r = { ...(r as object), filtered: { applied: by.applied, filters: `${by.filters.length} (you may not see the values)` } };
  // A PIVOT names columns after values, so only names that are the file's own get through.
  if (!share && r && typeof r === 'object' && Array.isArray((r as { columns?: unknown }).columns)) {
    const own = fieldTypes();
    r = { ...r, columns: (r as { columns: string[] }).columns.map((c) => (c in own ? c : '(named in the query)')) };
  }
  if (!share && tool === 'data.profileColumn' && r && typeof r === 'object') {
    const { name, type, nullPct, distinct } = r as Record<string, unknown>;
    r = { name, type, nullPct, distinct };
  }
  if (!share && tool === 'data.runChecks' && Array.isArray(r)) r = r.map(({ examples: _, ...c }) => c);
  if (!share && tool === 'data.tileFacts' && Array.isArray(r)) {
    // What kind of data it is, without the values it holds: no example, range or dates.
    r = r.map(({ facts: f, ...t }) => ({
      ...t,
      facts: f && { kind: f.kind, categories: f.categories, longestLabel: f.longestLabel, multiValueShare: f.multiValueShare, skew: f.skew, firstBinShare: f.firstBinShare },
      suggestions: t.suggestions?.map((x: { text: string }) => ({ ...x, text: x.text.replace(/, like "[^"]*"/, '') })),
    }));
  }
  const text = r === undefined ? 'ok' : JSON.stringify(r);
  // A setup names columns and why they are left out before its counts. Cut short, a model makes the counts up.
  // Rows cut short hide the end of a ranking, so "which is lowest" would be a guess.
  if (tool.startsWith('model.') || READS.test(tool)) most = Math.max(most, 1600);
  return text.length > most ? `${text.slice(0, most)}… (cut)` : text;
}

/** A filter in words. A model that may not see values is told only which column is filtered. */
const filterText = (f: Filter, share: boolean) => (share ? describeFilter(f, filterColumnLabel(f), 'exact') : `${'role' in f ? f.role : f.field}: filtered (you may not see the values)`);

/** A filter's column for the model, with every value it names, so it can add to the list. */
function filterColumnLabel(f: Filter): string {
  let col: string;
  try { col = filterColumn(f, currentBrief()); } catch { col = 'role' in f ? f.role : f.field; }
  const vals = filterValues(f);
  return vals.length > 3 || f.label ? `${col} [${vals.join(', ')}]` : col;
}

/** `before`: the Tiles there were when the run began. The others are its own work, or a model takes them for something it found. */
function stateText(target: string | undefined, loaded: string[], share: boolean, mentions: string[] = [], prompt = '', before?: ReadonlySet<string>): string {
  const said = (x?: Takeaway) => (x ? ` | takeaway: "${x.text}"` : '');
  const tileLines = currentTiles().map((t) => {
    const mine = before && !before.has(t.id) ? ' | NEW: you just added this one, it was not there before' : '';
    // Words on the page. A person's own notes can hold anything, so a model that may not see values is told only that they are there.
    if (t.source.kind === 'controls') return `- ${t.id} | control bar${t.patch.look?.hidden ? ' | hidden' : ''}${mine}`;
    if (isBlock(t)) return `- ${t.id} | ${t.source.kind === 'heading' ? 'heading' : t.source.style === 'note' ? 'scratch note' : 'text'} | ${share || t.source.kind === 'heading' ? `"${t.source.text.replace(/\s+/g, ' ').slice(0, 200)}"` : '(you may not see it)'}${t.patch.look?.hidden ? ' | hidden' : ''}${mine}`;
    const spec = tileSpec(t);
    const set = settingsOf(spec);
    const title = set.title || (t.source.kind === 'sql' ? 'SQL tile' : 'Answer');
    // What it shows, as its Chart spec reads: "bar x=role:category y=measure:average".
    const channels = (['x', 'y', 'color'] as const).flatMap((k) => (spec[k] ? [`${k}=${refKind(spec[k]!)}:${refName(spec[k]!)}${spec[k]!.aggregate ? `(${spec[k]!.aggregate})` : ''}`] : []));
    const shows = t.source.kind === 'brief' ? [spec.mark, ...channels].join(' ') : `${t.source.kind} tile, drawn as ${spec.mark}`;
    // Width is always shown: "make it bigger" needs to know it is half a row now.
    const view = [`width=${set.width}%`, set.height && `height=${set.height}px`, set.scale !== 'linear' && `scale=${set.scale}`, spec.scales?.value?.min != null && `min=${spec.scales.value.min}`, spec.scales?.value?.max != null && `max=${spec.scales.value.max}`, spec.scales?.color?.scheme && `scheme=${spec.scales.color.scheme}`, set.labels !== 'auto' && `labels=${set.labels}`,
      set.top !== undefined && `top=${set.top === 0 ? 'all' : set.top}`, set.sort && `sort=${set.sort}`, set.hidden && 'hidden'].filter(Boolean).join(' ');
    const own = (spec.filter ?? []).map((f) => filterText(f, share)).join('; ');
    const zoom = spec.drill?.length ? (share ? ` | zoomed in: ${partName(spec.drill.at(-1)!)}` : ' | zoomed in') + (set.hidden ? '' : ' (so is the whole dashboard)') : '';
    return `- ${t.id} | ${title} | ${shows} | ${view}${own ? ` | filtered: ${own}` : ''}${zoom}${share ? said(t.takeaway) : ''}${mine}`;
  });
  const b = currentBrief();
  // With brief.set loaded, the model needs each field's choices; otherwise one short line is enough.
  const withOptions = loaded.includes('brief.set');
  const brief = b.order.map((id) => {
    const f = b.fields[id];
    const choices = !withOptions ? '' : f.kind === 'role' ? ' (any column)' : ` (options: ${f.options.map((o) => `${o.id}="${o.label}"`).join(', ')})`;
    return `${id}=${f.kind === 'role' ? f.value ?? 'not set' : optionLabel(f)} [${f.status}]${choices}`;
  }).join('; ');
  const charts = loaded.some((id) => id.startsWith('chart.'));
  const needsColumns = charts || loaded.some((id) => ['answer.show', 'data.query', 'data.profileColumn', 'brief.set', 'sql.run'].includes(id));
  const profile = useApp.getState().profile;
  // Columns with what kind of thing each is, so fields are chosen by meaning ("category · 51 values").
  const types = fieldTypes();
  const derived = new Map(pack().derivedColumns.map((c) => [c.name, c.meaning]));
  // Columns with what kind of thing each is and, when values may be shared, what is in them, so fields
  // are chosen by meaning and SQL uses the values the data really has.
  const focus = profile ? columnsInPrompt(prompt, profile) : new Set<string>();
  for (const id of [target, ...mentions].filter(Boolean) as string[]) {
    const t = currentTiles().find((x) => x.id === id);
    if (!t) continue;
    const spec = tileSpec(t);
    for (const ch of [spec.x, spec.y, spec.color]) {
      if (!ch) continue;
      const name = refKind(ch) === 'role' ? b.fields[refName(ch)]?.value : refKind(ch) === 'field' ? refName(ch) : null;
      if (typeof name === 'string') focus.add(name);
    }
  }
  const cols = needsColumns && profile ? `\n${profileText(pack().viewName, profile, types, { share, focus, derived })}` : '';
  // SQL needs each measure's formula: a model that only sees the name selects it as a column.
  const writesSql = loaded.includes('answer.show') || loaded.includes('data.query') || loaded.includes('sql.run');
  const measures = charts || writesSql
    ? `\nMeasures${writesSql ? ' (not columns: in SQL write the formula)' : ''}: ${pack().measures(b).map((m) => (writesSql ? `${m.id} "${m.label}" = ${m.sql}` : `${m.id} = ${m.label}`)).join('; ')}${writesSql && pack().promptNotes ? `\n${pack().promptNotes}` : ''}`
    : '';
  const values = share ? '' : '\n(You see the shape of query results, not their values.)';
  const header = useApp.getState().history.present.layout.header;
  const selected = selectedRows()?.words;
  return [
    header?.title ? `Dashboard title: "${header.title}"${share ? said(header.takeaway) : ''}` : '',
    `Dashboard tiles (id | title | what it shows | how it is drawn):`,
    ...tileLines,
    selected ? `The person selected part of the data on the dashboard: ${share ? selected : '(you may not see which)'}. Answers read only those rows: say so.` : '',
    `Dashboard filters: ${(useApp.getState().history.present.layout.filters ?? []).map((f) => filterText(f, share)).join('; ') || 'none'}`,
    `Brief: ${brief}`,
    target ? `The person means tile ${target}.` : '',
    mentions.length ? `The person refers to these tiles: ${mentions.join(', ')}.` : '',
  ].filter(Boolean).join('\n') + cols + measures + values;
}

/** The whole dashboard in words, for an agent that can't see it: what a run's prompt says, with every part in it. */
export const describeDashboard = (share: boolean) => [`File: ${useApp.getState().fileName}`, stateText(undefined, RUN_TOOLS().map((t) => t.id), share), CHART_SHEET].join('\n');

/** Someone reading in Brief gets an answer. What the whole dashboard shows is theirs to change, never a side effect of it. */
const IN_BRIEF = '- The person is reading this dashboard in Brief. Rows a prompt names ("for web orders only", "in the north") go in the filter of answer.show\'s spec, so that only the answer is narrowed. Never narrow the dashboard for a question. If the prompt asks to filter the dashboard itself, call filter.set once: DataPier then asks the person.';

function fixedText(reading: boolean): string {
  return [
    'You change and explain a data dashboard by calling tools.',
    'Reply only with JSON: {"calls": [{"tool": id, "args": {...}}], "done": true|false, "message": text, "next": [text]}.',
    '- Call only tools listed under "Loaded tools". To use another, call tools.search with a few words describing it, then call it next step.',
    '- Use tile ids exactly as listed. Make every change the prompt asks for, and nothing else.',
    '- Only call a tool that does what the prompt asks. If no loaded tool does, call tools.search once. If still none does, make no calls, set done to true, and say plainly that you cannot do that yet.',
    '- Never repeat a call that already succeeded.',
    '- A result "No change" means it was already that way: choose a different value if that fits the prompt, otherwise say nothing changed.',
    '- brief.set changes what numbers mean. Use it only when the prompt asks to change a definition or which column to use; depending on the person\'s settings it may wait for their approval.',
    '- To change what a chart shows (its fields, aggregate, time grain, chart type, colors) or how it looks, use chart.update; for a new chart, chart.create. A title change alone never answers a request about what a chart shows.',
    '- If chart.update says a spec does not fit the data, it says how to fix it: fix the spec and try again.',
    '- When values are close together and hard to tell apart, change the mark to "point" (a dot plot), or set relative: "average" on the value. A log scale only helps when a few values are far larger than the rest; it never helps close values.',
    '- Not built yet, so say so if asked: changing an axis range, splitting values like "a,b" into separate categories.',
    reading ? IN_BRIEF : '- To narrow the rows shown ("filter out", "only", "without", "since 2024"), use filter.set: on "dashboard" for every chart, or on one chart. Write values exactly as the column\'s values are listed. To undo filters, filter.clear. Never use top, color or a new chart to narrow rows: that is what a filter is for.',
    `- To answer a question about the data, call answer.show with spec, a Chart spec with the filters the question names: it shows the person the result. Give it sql instead, one ${databaseName()} SELECT over the view "${pack().viewName}", only when a spec can't say it. data.query is only for checking something yourself; its result is never shown.`,
    '- Answers and queries read only the rows the dashboard filters keep: don\'t repeat those filters. When a result says filtered, say so in your message.',
    '- After answering, state the answer itself in your message (the top names or numbers), copied from the result you were given, not just what you queried. Never state a number you have not seen in a result. Start with the finding, not with "I answered", and don\'t describe the chart: the person sees it.',
    '- Asked which is highest, lowest, best or worst, query every one of them in order, not only the winner, so the person can compare. Then name the winner in your message.',
    '- answer.show puts a temporary card in the conversation, not on the dashboard: never say you added or put it on the dashboard.',
    FORECAST_RULES,
    MODEL_RULES,
    '- When finished, set done to true and say in one or two plain sentences what you did, to the person ("you", never "the person"): chart titles, not tool names or ids. Never claim a change you did not make.',
    '- next: after answering a question, two or three short questions the person may want to ask next, about columns this data has. Otherwise [].',
    '- If no tool can do what is asked, set done to true and say so plainly.',
  ].join('\n');
}

/** Loaded Tools' signatures, and the names of the rest, grouped. Both shrink to fit the budget. */
/** The Chart spec in a few lines: the full schema is in the reply format, so the prompt only needs the idea. */
const SPEC_SHEET = [
  'Chart spec: {mark: bar|line|histogram|number|table, x, y, color, title, look: {scale, labels, size, hidden}}.',
  'A channel names exactly one of role (follows the Brief), field (a column) or measure (a governed number),',
  '  plus optional aggregate (count|sum|mean|median|min|max|distinct), time (year|quarter|month|week|day), sort (value|label), top (N; 0 = all), label.',
  'bar: one category (no aggregate) and one value (a measure, or a field with an aggregate); category on y gives sideways bars.',
  'A rate ("return rate") is the mean of its true/false column: {field: "returned", aggregate: "mean"}, shown as a percent. A ratio no column or measure holds, such as one total over another, needs sql instead of spec.',
  'point: a dot plot of the same: an axis zoomed to the data and a line at the overall value. Best when values sit close together.',
  'relative: "average" on a value shows each category\'s difference from the overall value, or from the average per category for sums and counts (bars around zero).',
  'share: "total" on a count or sum shows each category as a percent of the total: use it for "what share" or "what percent of", over every category, never a plain count.',
  'line: a date on x and a value on y. histogram: a number field on x. number: one value. table: categories and values.',
  'color: a category with at most 8 values. Prefer measures and roles over raw fields when they fit.',
].join('\n');
const CHART_SHEET = [
  SPEC_SHEET,
  'To point something out on a chart, use chart.annotate: highlight (top/bottom N, or categories by name), callout (a few words beside one category), line (a labelled value) or text (a short sentence on the plot, about the whole chart).',
  'Note text never contains numbers: the chart prints the numbers from the data.',
  'A line sits at overall: true (the average, worked out from the data) or at a number the person gave. Never type a number you worked out.',
].join('\n');


function toolsText(loaded: string[]): { tools: string; names: string } {
  const lines = loaded.map((id) => describeTool(id)).filter((d) => d != null).map((d) => {
    const ex = (TOOLS as Record<string, { examples?: { prompt: string; args: unknown }[] }>)[d.id]?.examples ?? [];
    return [`- ${d.signature}: ${d.summary}`, ...ex.slice(0, 2).map((e) => `    e.g. "${e.prompt}" → ${JSON.stringify(e.args)}`)].join('\n');
  });
  if (loaded.some((id) => id.startsWith('chart.'))) lines.unshift(CHART_SHEET);
  else if (loaded.includes('answer.show')) lines.unshift(SPEC_SHEET);

  const groups = new Map<string, string[]>();
  for (const t of RUN_TOOLS()) if (!loaded.includes(t.id)) groups.set(t.group, [...(groups.get(t.group) ?? []), t.id]);
  let names = [...groups].map(([g, ids]) => `${g}: ${ids.join(', ')}`).join('\n');
  if (approxTokens(names) > BUDGET.names) names = [...groups.keys()].map((g) => `${g} (${groups.get(g)!.length} tools)`).join(', ');
  return {
    tools: `Loaded tools:\n- ${SEARCH}(query: text): find and load more tools for the next step\n${lines.join('\n')}`,
    names: names ? `Other tools (load with ${SEARCH}):\n${names}` : '',
  };
}

/**
 * Older results shrink to one line each; the latest step stays whole, and so does every answer or query. Without
 * its rows, a model that took one more step after a query would make the numbers up.
 */
export function resultsText(history: { step: number; calls: RunCall[] }[]): string {
  const lines = history.flatMap((h, i) =>
    h.calls.map((c) => {
      const brief = `${c.tool} ${JSON.stringify(c.args)} → ${c.ok ? 'ok' : 'error'}`;
      const latest = i === history.length - 1;
      return { brief, latest, text: latest || (c.ok && READS.test(c.tool)) ? `${brief}: ${c.result}` : brief };
    }),
  );
  let left = '';
  const write = () => (lines.length ? `Results so far${left}:\n${lines.map((l) => l.text).join('\n')}` : '');
  while (approxTokens(write()) > BUDGET.results && lines.length > 1) {
    // Rows from earlier steps go first, oldest first, then whole lines.
    const long = lines.find((l) => !l.latest && l.text !== l.brief);
    if (long) long.text = long.brief;
    else { lines.shift(); left = ' (oldest left out)'; }
  }
  return write();
}

/** The reply schema: each call is one of the loaded Tools with its own argument schema. With `wordsOnly` it can call nothing. */
function stepSchema(loaded: string[], wordsOnly: boolean) {
  const options = [
    { type: 'object', additionalProperties: false, required: ['tool', 'args'], properties: { tool: { const: SEARCH }, args: { type: 'object', additionalProperties: false, required: ['query'], properties: { query: { type: 'string' } } } } },
    ...loaded.map((id) => describeTool(id)).filter((d) => d?.usable).map((d) => ({
      type: 'object', additionalProperties: false, required: ['tool', 'args'], properties: { tool: { const: d!.id }, args: d!.json },
    })),
  ];
  return {
    name: 'run_step',
    schema: {
      type: 'object', additionalProperties: false, required: ['calls', 'done', 'message', 'next'],
      properties: { calls: { type: 'array', maxItems: wordsOnly ? 0 : LIMITS.callsPerStep, items: { anyOf: options } }, done: { type: 'boolean' }, message: { type: 'string' }, next: { type: 'array', maxItems: 3, items: { type: 'string' } } },
    },
  };
}

/** What a run did, when all it did was add charts: said without the model. Null when it did anything else. */
function onlyAdded(calls: RunCall[]): string | null {
  const done = calls.filter((c) => c.ok && c.tool !== SEARCH);
  if (!done.length || done.some((c) => c.tool !== 'chart.create')) return null;
  return `I added ${done.map((c) => `"${String(c.args.title)}"`).join(' and ')} to the dashboard.`;
}

/** Pin the newest use to the end; drop the least recently used past the limit, never ones used this step. */
function load(loaded: string[], ids: string[], keep: ReadonlySet<string> = new Set()): string[] {
  let next = [...loaded.filter((id) => !ids.includes(id)), ...ids.filter((id, i) => ids.lastIndexOf(id) === i)];
  while (next.length > LIMITS.loaded) {
    const drop = next.findIndex((id) => !keep.has(id));
    if (drop < 0) break;
    next = next.filter((_, i) => i !== drop);
  }
  return next.filter((id) => describeTool(id)?.usable);
}

/**
 * Run a prompt. `onStep` reports progress for the chat. Tool calls act on the live dashboard; the caller
 * wraps this in one undo step and decides from Question mode whether the result stays or becomes a Proposal.
 */
export async function runModel(
  s: LlmSettings, text: string, target: string | undefined,
  onStep: (step: number, calls: RunCall[]) => void,
  /** How a Tool call runs; the caller wraps it to record each call's Edits. */
  exec: (tool: string, args: Record<string, unknown>) => Promise<ToolResult> = (tool, args) => runById(tool, args, 'model'),
  /** Tiles the person named with @, when there are several. */
  mentions: string[] = [],
  /** Earlier prompts in this conversation and what came of them, oldest first. */
  turns: { prompt: string; reply: string }[] = [],
  /** The run's chat id, so its reply can show the prompts sent for it. */
  runId?: string,
  /** Hears the final message while it is being written. */
  onMessage?: (soFar: string) => void,
  /** The person pressed Stop: throws before anything else is asked or changed. */
  signal?: AbortSignal,
  /** Asked in Brief. */
  reading = false,
): Promise<RunOutcome> {
  const share = trustOf(s) === 'local' || s.shareValues;
  const index = toolIndex();
  const scoped = target || mentions.length ? RUN_TOOLS().filter((t) => t.group === 'tile').map((t) => t.id).concat('chart.update', 'chart.annotate', 'filter.set', 'filter.clear', 'data.tileFacts') : [];
  const found = searchTools(index, text, LIMITS.firstRetrieval).reverse();
  // A question about the future often doesn't sound like one ("what could it be in 2026?"), and without this Tool in
  // sight a model answers it with a query.
  if (found.includes('answer.show') && !found.includes('answer.forecast')) found.push('answer.forecast');
  // Nor does every question sound like one the data can answer ("is it rising?" finds only the forecast), so a question
  // always has the Tool that answers from the data. Last, so it is the last to be unloaded.
  let loaded = load([], [...found, ...scoped, ...(reading || asksOnly(text) ? ['answer.show'] : [])]);
  const before = new Set(currentTiles().map((t) => t.id));
  const history: { step: number; calls: RunCall[] }[] = [];
  const all: RunCall[] = [];
  /** Whether the model already had a step to read query results; once is enough. */
  let readBack = false;
  /** Whether the model was already shown a result it asked for twice; once is enough. */
  let shownAgain = false;
  /** Whether the model was already told it named values without a query; once is enough. */
  let toldToQuery = false;
  /** Whether the model was already told to stop repeating a call that fails; once is enough. */
  let toldToStop = false;
  /** The answer is in: the next reply is words and nothing else, so a question always gets some. */
  let wordsOnly = false;
  const answered = () => all.some((c) => c.ok && READS.test(c.tool));

  for (let step = 1; step <= LIMITS.steps; step++) {
    signal?.throwIfAborted();
    const fixed = fixedText(reading);
    let { tools, names } = toolsText(loaded);
    // Over budget: unload the least recently used schemas first.
    while (approxTokens(tools) > BUDGET.tools && loaded.length > 2) {
      loaded = loaded.slice(1);
      ({ tools, names } = toolsText(loaded));
    }
    let state = stateText(target, loaded, share, mentions, text, before);
    if (approxTokens(state) > BUDGET.state) state = `${state.slice(0, BUDGET.state * 4)}\n… (state cut to fit)`;
    const results = resultsText(history);
    const earlier = earlierText(turns);
    // The last step of a question that has its answer is for saying it.
    if (step === LIMITS.steps && asksOnly(text) && answered()) wordsOnly = true;
    const messages: ChatMessage[] = [
      { role: 'system', content: `${fixed}\n\n${tools}${names ? `\n\n${names}` : ''}` },
      { role: 'user', content: [earlier, state, `Prompt: ${text}`, results, wordsOnly && SAY_IT].filter(Boolean).join('\n\n') },
    ];
    logEvent({
      kind: 'tool', source: 'Model', title: `run step ${step}: ~${approxTokens(messages.map((m) => m.content).join(''))} tokens`, status: 'ok',
      request: { tokens: { fixed: approxTokens(fixed), tools: approxTokens(tools), names: approxTokens(names), earlier: approxTokens(earlier), state: approxTokens(state), results: approxTokens(results), prompt: approxTokens(text) }, loaded },
    });

    const reply = await chatJson<StepReply>(s, messages, stepSchema(loaded, wordsOnly), { purpose: `Run step ${step}: ${text}`, run: runId, signal, onText: onMessage && ((soFar) => { const m = messageSoFar(soFar); if (m) onMessage(m); }) });
    const calls: RunCall[] = [];
    const searched: string[] = [];
    let repeats = 0;
    let failedAgain: RunCall | undefined;
    const again: RunCall[] = [];
    for (const c of (wordsOnly ? [] : reply.calls ?? []).slice(0, LIMITS.callsPerStep)) {
      const args = c.args ?? {};
      // A small model can loop on one call. A repeat of a call that already ran is skipped: it would
      // succeed with no effect, or fail again with the same error.
      const before = all.find((p) => sameCall(p, { tool: c.tool, args }));
      if (before) {
        repeats++;
        if (!before.ok) failedAgain = before;
        else again.push(before);
        continue;
      }
      if (c.tool === SEARCH) {
        const found = searchTools(index, String(args.query ?? ''), LIMITS.searchRetrieval, new Set(loaded));
        searched.push(...found);
        calls.push({ tool: SEARCH, args, ok: true, result: found.length ? `Loaded for the next step: ${found.join(', ')}` : 'Nothing matched. Try other words.' });
        continue;
      }
      if (!loaded.includes(c.tool)) {
        calls.push({ tool: c.tool, args, ok: false, result: `"${c.tool}" is not loaded. Call ${SEARCH} first.` });
        continue;
      }
      // Answers change nothing: a question can't restyle, annotate or filter the dashboard on the side.
      const effect = (TOOLS as Record<string, { effect: string }>)[c.tool]?.effect;
      if ((effect === 'view' || effect === 'meaning') && asksOnly(text)) {
        calls.push({ tool: c.tool, args, ok: false, result: `The person asked a question, so nothing on the dashboard may change. ${answered() || calls.some((x) => x.ok && READS.test(x.tool)) ? 'You already have the answer: say it in your message, and call nothing.' : 'Answer it with answer.show.'}` });
        continue;
      }
      const madeUp = madeUpLine(c.tool, args, text);
      if (madeUp) {
        calls.push({ tool: c.tool, args, ok: false, result: madeUp });
        continue;
      }
      signal?.throwIfAborted();
      const r = await exec(c.tool, args);
      calls.push({ tool: c.tool, args, ok: r.ok, result: r.ok ? forModel(c.tool, r.result, share) : measureHint(share ? r.error : withoutValues(r.error, args), pack().measures(currentBrief())) });
    }
    // Only the latest step's results are kept whole, so a model may ask again for one it can no longer read.
    // Show it that result instead of ending the run on a half-finished message.
    // Even a reply that says it is done was written blind when the rows it asks for weren't in its prompt.
    const unseen = again.some((c) => READS.test(c.tool) && !results.includes(c.result));
    if ((!reply.done || unseen) && !calls.length && again.length && !shownAgain && step < LIMITS.steps) {
      shownAgain = true;
      history.push({ step, calls: again.map((c) => ({ ...c, result: `${c.result} (You already ran this. Use this result: answer the person now.)` })) });
      continue;
    }
    history.push({ step, calls });
    all.push(...calls);
    onStep(step, all);
    const used = new Set(calls.map((c) => c.tool));
    loaded = load(loaded, [...[...used].filter((id) => loaded.includes(id)), ...searched], used);
    // Saying "done" in the same reply as the calls means the model never saw their results. If any call
    // failed or changed nothing, it gets one more step to see that, rather than reporting work it didn't do.
    const surprised = calls.some((c) => !c.ok || c.result.startsWith('No change'));
    // A reply written in the same step as a query is written blind: the numbers in it are guesses.
    // After any answer or query, the model gets one more step to read the result and say it.
    const blind = calls.some((c) => c.ok && (/^(answer|model)\./.test(c.tool) || c.tool === 'data.query'));
    if (reply.done && (surprised || (blind && !readBack)) && step < LIMITS.steps) {
      readBack ||= blind;
      continue;
    }
    // Retrying a call that already failed, unchanged, can only fail again.
    if (!calls.length && failedAgain) {
      const predicts = failedAgain.tool === 'answer.forecast';
      const asked = asksOnly(text) || failedAgain.tool.startsWith('answer.') || failedAgain.tool.startsWith('data.');
      // A question gets one more try: in words when its answer is in, else another way.
      if (asked && !toldToStop && step < LIMITS.steps) {
        toldToStop = true;
        wordsOnly = answered();
        if (!wordsOnly) loaded = load(loaded, ['answer.show'], new Set(['answer.show']));
        history.push({ step, calls: [{ ...failedAgain, result: `${failedAgain.result} (You already tried this, so don't call it again.${wordsOnly ? '' : ` ${predicts ? PAST_OR_FUTURE : 'Answer another way, or say plainly that you can\'t.'}`})` }] });
        continue;
      }
      // Then stop, honestly. What went wrong was written for the model, so the person opens it if they want it.
      return { calls: all, message: `I couldn't ${predicts ? 'make a prediction for this' : asked ? 'answer that' : failedAgain.tool.startsWith('model.') ? 'set that up' : 'make that change'}.`, why: failedAgain.result, steps: step };
    }
    if (reply.done || !calls.length) {
      let message = reply.message?.trim() || (wordsOnly ? 'The chart has the answer.' : repeats ? 'I stopped: I was repeating myself.' : 'Done.');
      const read = all.some((c) => c.ok && (READS.test(c.tool) || c.tool.startsWith('model.')));
      if (!read) {
        const values = (useApp.getState().profile?.columns ?? []).flatMap((c) => (c.top ?? []).map((t) => String(t.value)));
        // A highlight prints its own winners on the chart; what the model says they are is still a guess. An earlier reply
        // proves nothing either: it may have been one.
        const seen = [text, ...turns.map((t) => t.prompt), ...all.filter((c) => c.tool !== 'chart.annotate').map((c) => `${JSON.stringify(c.args)} ${c.result}`)].join('\n');
        const guessed = unreadValues(message, values, seen);
        if (guessed.length && !toldToQuery && step < LIMITS.steps) {
          toldToQuery = true;
          loaded = load(loaded, ['answer.show'], new Set(['answer.show']));
          history.push({ step, calls: [{ tool: 'answer.show', args: {}, ok: false, result: `You named ${guessed.slice(0, 5).join(', ')} without a query, so that is a guess. Call answer.show now, then answer from its rows. What you already changed stays: don't change it again.` }] });
          continue;
        }
        // The chart is there and has the numbers: what is certain is said instead of a guess with a warning under it.
        const added = guessed.length ? onlyAdded(all) : null;
        if (added) message = added;
        else if (guessed.length) message += ' I did not run a query for this, so check it before you use it.';
      }
      return { calls: all, message, steps: step, next: nextQuestions(reply.next, [text, ...turns.map((t) => t.prompt)]) };
    }
  }
  return { calls: all, message: `I stopped after ${LIMITS.steps} steps. Here is what I did so far.`, steps: LIMITS.steps };
}
