// A prompt's run: a short loop in which the model calls Tools until it is done.
// Only the Tools a prompt probably needs are loaded (found in the browser with BM25), every step has a
// measured token budget, and what the model sees of results follows the privacy rule.
import { searchTools } from '../core/toolIndex';
import { pack, useApp, brief as currentBrief, tiles as currentTiles } from '../app/store';
import { logEvent } from '../app/log';
import { RUN_TOOLS, describeTool, runById, toolIndex } from '../tools';
import { chatJson, trustOf, type ChatMessage, type LlmSettings } from './client';
import type { ToolResult } from '../core/tool';
import { optionLabel } from '../core/brief';

/** Token budget per part of a step, for an 8k-context model. Measured as characters / 4. */
export const BUDGET = { fixed: 450, tools: 1500, names: 400, state: 500, results: 800 } as const;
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
  steps: number;
}

interface StepReply {
  calls: { tool: string; args: Record<string, unknown> }[];
  done: boolean;
  message: string;
}

const SEARCH = 'tools.search';

/** What the model may see of a Tool's result. Cloud models get only the shape unless values may be shared. */
export function forModel(tool: string, result: unknown, share: boolean): string {
  let r = result;
  if (r && typeof r === 'object' && 'rows' in r && Array.isArray((r as { rows: unknown[] }).rows)) {
    const { rows, ...rest } = r as { rows: unknown[] };
    r = share ? { ...rest, rows: rows.slice(0, LIMITS.rows), rowCount: rows.length } : { ...rest, rowCount: rows.length };
  }
  if (!share && tool === 'data.profileColumn' && r && typeof r === 'object') {
    const { name, type, nullPct, distinct } = r as Record<string, unknown>;
    r = { name, type, nullPct, distinct };
  }
  if (!share && tool === 'data.tileFacts' && Array.isArray(r)) {
    r = r.map((t) => ({ ...t, facts: t.facts && { ...t.facts, example: undefined } }));
  }
  const text = r === undefined ? 'ok' : JSON.stringify(r);
  return text.length > LIMITS.resultChars ? `${text.slice(0, LIMITS.resultChars)}… (cut)` : text;
}

function stateText(target: string | undefined, loaded: string[], share: boolean): string {
  const charts = new Map(pack().charts(currentBrief()).map((c) => [c.id, c]));
  const tileLines = currentTiles().map((t) => {
    const c = t.source.kind === 'brief' ? charts.get(t.source.chartId) : null;
    const title = t.view.title || c?.title || (t.source.kind === 'sql' ? 'SQL tile' : 'Answer');
    const kind = c ? c.chart.type : `${t.source.kind} tile`;
    // Size is always shown: "make it bigger" needs to know it is half width now.
    const view = [`size=${t.view.size ?? 'half'}`, ...Object.entries(t.view).filter(([k]) => k !== 'title' && k !== 'size').map(([k, v]) => `${k}=${Array.isArray(v) ? v.join('+') : k === 'topN' && v === 0 ? 'all' : v}`)].join(' ');
    return `- ${t.id} | ${title} | ${kind}${view ? ` | ${view}` : ''}`;
  });
  const b = currentBrief();
  // With brief.set loaded, the model needs each field's choices; otherwise one short line is enough.
  const withOptions = loaded.includes('brief.set');
  const brief = b.order.map((id) => {
    const f = b.fields[id];
    const choices = !withOptions ? '' : f.kind === 'role' ? ' (any column)' : ` (options: ${f.options.map((o) => `${o.id}="${o.label}"`).join(', ')})`;
    return `${id}=${f.kind === 'role' ? f.value ?? 'not set' : optionLabel(f)} [${f.status}]${choices}`;
  }).join('; ');
  const needsColumns = loaded.some((id) => ['answer.show', 'data.query', 'data.profileColumn', 'brief.set', 'sql.run'].includes(id));
  const profile = useApp.getState().profile;
  const cols = needsColumns && profile
    ? `\nView "${pack().viewName}" columns: ${[...profile.columns.slice(0, 60).map((c) => `${c.name} (${c.type})`), ...pack().derivedColumns.map((c) => `${c.name} (${c.type}): ${c.meaning}`)].join(', ')}`
    : '';
  const values = share ? '' : '\n(You see the shape of query results, not their values.)';
  return [
    `Dashboard tiles (id | title | chart | settings):`,
    ...tileLines,
    `Brief: ${brief}`,
    target ? `The person typed this on tile ${target}.` : '',
  ].filter(Boolean).join('\n') + cols + values;
}

function fixedText(): string {
  return [
    'You change and explain a data dashboard by calling tools.',
    'Reply only with JSON: {"calls": [{"tool": id, "args": {...}}], "done": true|false, "message": text}.',
    '- Call only tools listed under "Loaded tools". To use another, call tools.search with a few words describing it, then call it next step.',
    '- Use tile ids exactly as listed. Make every change the prompt asks for, and nothing else.',
    '- Only call a tool that does what the prompt asks. If no loaded tool does, call tools.search once. If still none does, make no calls, set done to true, and say plainly that you cannot do that yet.',
    '- Never repeat a call that already succeeded.',
    '- A result "No change" means it was already that way: choose a different value if that fits the prompt, otherwise say nothing changed.',
    '- brief.set changes what numbers mean. Use it only when the prompt asks to change a definition or which column to use; depending on the person\'s settings it may wait for their approval.',
    '- Not built yet, so say so if asked: changing an axis range or start date, filtering a chart, splitting values like "a,b" into separate categories, changing the chart type of a built-in chart.',
    `- To answer a question about the data, call answer.show with one DuckDB SELECT over the view "${pack().viewName}": it shows the person the result. data.query is only for checking something yourself; its result is never shown.`,
    '- After answering, state the answer itself in your message (the top names or numbers), not just what you queried.',
    '- When finished, set done to true and say in one or two plain sentences what you did, for a person: chart titles, not tool names or ids. Never claim a change you did not make.',
    '- If no tool can do what is asked, set done to true and say so plainly.',
  ].join('\n');
}

/** Loaded Tools' signatures, and the names of the rest, grouped. Both shrink to fit the budget. */
function toolsText(loaded: string[]): { tools: string; names: string } {
  const lines = loaded.map((id) => describeTool(id)).filter((d) => d != null).map((d) => `- ${d.signature}: ${d.summary}`);
  const groups = new Map<string, string[]>();
  for (const t of RUN_TOOLS()) if (!loaded.includes(t.id)) groups.set(t.group, [...(groups.get(t.group) ?? []), t.id]);
  let names = [...groups].map(([g, ids]) => `${g}: ${ids.join(', ')}`).join('\n');
  if (approxTokens(names) > BUDGET.names) names = [...groups.keys()].map((g) => `${g} (${groups.get(g)!.length} tools)`).join(', ');
  return {
    tools: `Loaded tools:\n- ${SEARCH}(query: text): find and load more tools for the next step\n${lines.join('\n')}`,
    names: names ? `Other tools (load with ${SEARCH}):\n${names}` : '',
  };
}

/** Older results shrink to one line each; the latest step stays whole. */
function resultsText(history: { step: number; calls: RunCall[] }[]): string {
  const lines = history.flatMap((h, i) =>
    h.calls.map((c) => {
      const brief = `${c.tool} ${JSON.stringify(c.args)} → ${c.ok ? 'ok' : 'error'}`;
      return i === history.length - 1 ? `${brief}: ${c.result}` : brief;
    }),
  );
  let text = lines.length ? `Results so far:\n${lines.join('\n')}` : '';
  while (approxTokens(text) > BUDGET.results && lines.length > 1) {
    lines.shift();
    text = `Results so far (oldest left out):\n${lines.join('\n')}`;
  }
  return text;
}

/** The reply schema: each call is one of the loaded Tools with its own argument schema. */
function stepSchema(loaded: string[]) {
  const options = [
    { type: 'object', additionalProperties: false, required: ['tool', 'args'], properties: { tool: { const: SEARCH }, args: { type: 'object', additionalProperties: false, required: ['query'], properties: { query: { type: 'string' } } } } },
    ...loaded.map((id) => describeTool(id)).filter((d) => d?.usable).map((d) => ({
      type: 'object', additionalProperties: false, required: ['tool', 'args'], properties: { tool: { const: d!.id }, args: d!.json },
    })),
  ];
  return {
    name: 'run_step',
    schema: {
      type: 'object', additionalProperties: false, required: ['calls', 'done', 'message'],
      properties: { calls: { type: 'array', maxItems: LIMITS.callsPerStep, items: { anyOf: options } }, done: { type: 'boolean' }, message: { type: 'string' } },
    },
  };
}

/** Pin the newest use to the end; drop the least recently used past the limit, never ones used this step. */
function load(loaded: string[], ids: string[], keep: ReadonlySet<string> = new Set()): string[] {
  let next = [...loaded.filter((id) => !ids.includes(id)), ...ids];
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
): Promise<RunOutcome> {
  const share = trustOf(s) === 'local' || s.shareValues;
  const index = toolIndex();
  const scoped = target ? RUN_TOOLS().filter((t) => t.group === 'tile').map((t) => t.id).concat('data.tileFacts') : [];
  let loaded = load([], [...searchTools(index, text, LIMITS.firstRetrieval).reverse(), ...scoped]);
  const history: { step: number; calls: RunCall[] }[] = [];
  const all: RunCall[] = [];

  for (let step = 1; step <= LIMITS.steps; step++) {
    const fixed = fixedText();
    let { tools, names } = toolsText(loaded);
    // Over budget: unload the least recently used schemas first.
    while (approxTokens(tools) > BUDGET.tools && loaded.length > 2) {
      loaded = loaded.slice(1);
      ({ tools, names } = toolsText(loaded));
    }
    let state = stateText(target, loaded, share);
    if (approxTokens(state) > BUDGET.state) state = `${state.slice(0, BUDGET.state * 4)}\n… (state cut to fit)`;
    const results = resultsText(history);
    const messages: ChatMessage[] = [
      { role: 'system', content: `${fixed}\n\n${tools}${names ? `\n\n${names}` : ''}` },
      { role: 'user', content: [state, `Prompt: ${text}`, results].filter(Boolean).join('\n\n') },
    ];
    logEvent({
      kind: 'tool', source: 'Model', title: `run step ${step}: ~${approxTokens(messages.map((m) => m.content).join(''))} tokens`, status: 'ok',
      request: { tokens: { fixed: approxTokens(fixed), tools: approxTokens(tools), names: approxTokens(names), state: approxTokens(state), results: approxTokens(results), prompt: approxTokens(text) }, loaded },
    });

    const reply = await chatJson<StepReply>(s, messages, stepSchema(loaded), { purpose: `Run step ${step}: ${text}` });
    const calls: RunCall[] = [];
    const searched: string[] = [];
    let repeats = 0;
    for (const c of (reply.calls ?? []).slice(0, LIMITS.callsPerStep)) {
      const args = c.args ?? {};
      // A small model can loop on one call. A repeat of a call that already succeeded is skipped.
      if (all.some((p) => p.ok && p.tool === c.tool && JSON.stringify(p.args) === JSON.stringify(args))) {
        repeats++;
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
      const r = await exec(c.tool, args);
      calls.push({ tool: c.tool, args, ok: r.ok, result: r.ok ? forModel(c.tool, r.result, share) : r.error });
    }
    history.push({ step, calls });
    all.push(...calls);
    onStep(step, all);
    const used = new Set(calls.map((c) => c.tool));
    loaded = load(loaded, [...[...used].filter((id) => loaded.includes(id)), ...searched], used);
    // Saying "done" in the same reply as the calls means the model never saw their results. If any call
    // failed or changed nothing, it gets one more step to see that, rather than reporting work it didn't do.
    const surprised = calls.some((c) => !c.ok || c.result.startsWith('No change'));
    if (reply.done && surprised && step < LIMITS.steps) continue;
    if (reply.done || !calls.length) {
      const message = reply.message?.trim() || (repeats ? 'I stopped: I was repeating myself.' : 'Done.');
      return { calls: all, message, steps: step };
    }
  }
  return { calls: all, message: `I stopped after ${LIMITS.steps} steps. Here is what I did so far.`, steps: LIMITS.steps };
}
