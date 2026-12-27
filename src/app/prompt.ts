// The prompt box. Fixed rules first; anything they can't fully explain goes to the model's run.
// Question mode then decides whether the run's changes stay, or become a Proposal you approve.
import { partName } from '../core/drill';
import { matchRules } from '../core/promptRules';
import { parseMentions } from '../core/mentions';
import { resolveLink } from '../core/dataLink';
import { datasetOf } from '../core/hfDataset';
import { optionLabel } from '../core/brief';
import { runModel } from '../llm/run';
import { trustOf } from '../llm/client';
import { TOOLS, readFilter, ruleTiles, runById, runRuleCalls, shortWords, titleOf, type FilterArgs } from '../tools';
import type { Doc, DocHistory, Edit } from '../core/edit';
import { needsApproval, type Effect, type ToolResult } from '../core/tool';
import { KPI_DETAILS } from '../core/kpis';
import { SETTINGS } from '../core/workspaces';
import { PALETTES } from './theme';
import { keptQuestion, showKept } from './products';
import {
  addChat, approveEdits, creditChange, headlineFor, historyNow, inOneStep, inTalk, isWorking, loadLink, modelProblem, newId, note, recordEdits, resetHistory, startWork, talkHere, talkingIn, updateChat, useApp,
  type Answer, type ChatItem, type ProposalItem, type Talk,
} from './store';

interface CallEdits {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  edits: Edit[];
}

/** Proposals waiting for a click, by run id. Kept in memory: they make no sense after a reload. */
const proposals = new Map<string, { before: Doc; file?: string; calls: CallEdits[] }>();

/** What an Edit changes: the Brief means a change of meaning; the Layout only how things are shown. */
const effectOf = (edits: Edit[]): Extract<Effect, 'view' | 'meaning'> => (edits.some((e) => e.on === 'brief') ? 'meaning' : 'view');

/** @guide home 3 Decide what the numbers mean
 * When a change would alter what a number stands for, you see the number before and after, and nothing happens until you agree. [What the numbers mean](brief)
 *
 * ![A change of meaning waiting for approval](/approval.webp)
 */

/** @guide agent-access 10 What waits for you
 * Changes to how things look are made at once and listed above the prompt bar. Changes to what a number means wait there for [[Apply]]. Your [question mode](brief#how-much-datapier-asks) decides where the line is.
 *
 * ![A change by Claude that was made, and one that waits](/approval.webp)
 */

/** `target` is the Tile the prompt was typed on. */
export async function prompt(text: string, target?: string) {
  // Where it was typed: what comes of it goes there, wherever the person is by then.
  const talk = talkHere();
  // Charts named with @ win over the chart the bar is aimed at: one mention aims the prompt at it.
  const m = parseMentions(text, ruleTiles());
  const aim = m.ids.length === 1 ? m.ids[0] : m.ids.length > 1 ? undefined : target;
  addChat({ kind: 'user', id: newId(), text: aim && !m.ids.length ? `${text} (on "${titleOf(aim)}")` : text }, talk);
  if (m.unknown.length) note(`I couldn't tell which chart ${m.unknown.map((u) => `@${u}`).join(', ')} means. Pick one from the list that appears after typing @.`, talk);
  // "Clear filters" needs no model: on a mentioned chart it clears that chart's, otherwise every filter.
  if (/^(please\s+)?(clear|remove|reset|drop)\s+(all\s+)?(the\s+)?filters?\.?$/i.test((m.bare || text).trim())) {
    return runRuleCalls([{ tool: 'filter.clear', args: { on: m.ids.length === 1 ? m.ids[0] : 'all' } }], [m.ids.length === 1 ? 'clear this chart\'s filters' : 'clear every filter'], talk);
  }
  // A question kept with a Data Product, word for word, has its answer already worked out.
  const kept = keptQuestion(text);
  if (kept) return void await showKept(kept.id, talk).catch((e: Error) => note(`That question can't be answered: ${e.message}`, talk));
  // Fixed rules read the prompt without its mentions; several charts at once go to the model.
  const r = m.ids.length > 1 ? null : matchRules(m.bare || text, ruleTiles(), aim);
  if (r?.kind === 'none') return note(`I understood: ${r.understood.join(' and ')}. ${r.reason}`, talk);
  if (r?.kind === 'calls') return runRuleCalls(r.calls, r.understood, talk);
  if (r?.kind === 'choose') {
    return addChat({
      kind: 'choice', id: newId(), understood: r.understood,
      text: `Which chart should I ${r.understood.join(' and ')} on?`,
      options: [...r.options.map((o) => ({ label: o.title, calls: o.calls })), { label: 'All of them', calls: r.options.flatMap((o) => o.calls) }],
    }, talk);
  }
  return runPrompt(text, talk, aim, m.ids.length > 1 ? m.ids : []);
}

/** A plain description of one call, written against the Doc before the run. */
function describeCall(c: CallEdits, before: Doc): string {
  const a = c.args;
  const tile = typeof a.tile === 'string' ? `"${titleOf(a.tile)}"` : '';
  switch (c.tool) {
    case 'brief.set': {
      const f = before.brief.fields[String(a.field)];
      if (!f) return `Set ${String(a.field)} to ${String(a.value)}`;
      const to = f.options.find((o) => o.id === a.value)?.label ?? String(a.value);
      return `${f.label}: ${optionLabel(f)} → ${to}`;
    }
    case 'tile.topN': return `${tile}: ${a.n ? `show the top ${a.n}` : 'show every category'}`;
    case 'tile.scale': return `${tile}: ${a.scale === 'sqrt' ? 'square root' : a.scale} scale`;
    case 'tile.sort': return `${tile}: sort by ${a.by}`;
    case 'tile.labels': return `${tile}: labels ${a.labels === 'auto' ? 'back to normal' : a.labels === 'rotate' ? 'rotated' : 'hidden'}`;
    case 'tile.title': return `${tile}: ${a.title ? `rename to "${a.title}"` : 'original title'}`;
    case 'tile.size': return `${tile}: ${[a.width && (a.width === 100 ? 'the full width' : `${a.width}% of the width`), a.height !== undefined && (a.height ? `${a.height}px tall` : 'automatic height')].filter(Boolean).join(', ')}`;
    case 'layout.arrange': return `Arrange the dashboard: ${((a.rows ?? []) as { tiles: { tile: string; under?: { tile: string }[] }[] }[]).map((r) => r.tiles.map((t) => [t, ...(t.under ?? [])].map((x) => titleOf(x.tile)).join(' over ')).join(' + ')).join(' / ')}`;
    case 'layout.grid': return 'Moved or resized charts by hand';
    case 'tile.hide': return `${tile}: ${a.hidden === 'yes' ? 'hide' : 'show again'}`;
    case 'tile.move': return `${tile}: move to position ${Number(a.to) + 1}`;
    case 'tile.place': {
      const on = titleOf(String(a.on));
      return `${tile}: ${a.side === 'swap' ? `swap with ${on}` : a.side === 'above' || a.side === 'below' ? `${a.side} ${on}` : `${a.side} of ${on}`}`;
    }
    case 'tile.chart': return `${tile}: draw as ${a.chart}`;
    case 'tile.applySuggestions': return `${tile || 'Every chart'}: apply suggested readability fixes`;
    case 'tile.dismissSuggestion': return `${tile}: stop suggesting ${String(a.suggestion)}`;
    case 'layout.removeTile': return `Remove ${tile}`;
    case 'layout.pinAnswer': return 'Pin the answer to the dashboard';
    case 'sql.pin': return `Pin the SQL result${a.title ? ` as "${a.title}"` : ''}`;
    case 'chart.update': {
      const spec = (a.spec ?? {}) as Record<string, unknown>;
      const what = (['mark', 'x', 'y', 'color', 'title', 'scales', 'look'] as const).filter((k) => k in spec).map((k) => {
        const v = spec[k] as Record<string, unknown> | string | null;
        if (v === null) return `no ${k}`;
        if (k === 'mark') return v === 'point' ? 'as a dot plot' : `as a ${v} chart`;
        if (k === 'title') return `titled "${v}"`;
        if (k === 'scales') return Object.entries(v as Record<string, Record<string, unknown>>).map(([axis, set]) => `${axis} ${Object.entries(set ?? {}).map(([sk, sv]) => (sk === 'type' ? `on a ${sv === 'sqrt' ? 'square root' : sv} scale` : `${sk} ${sv ?? 'automatic'}`)).join(', ')}`).join('; ');
        if (k === 'look') return Object.entries(v as Record<string, unknown>).map(([lk, lv]) => `${lk} ${lv}`).join(', ');
        const c = v as Record<string, unknown>;
        const name = c.role ?? c.field ?? c.measure;
        return `${k}: ${c.aggregate ? `${c.aggregate} of ` : ''}${String(name)}${c.time ? ` by ${c.time}` : ''}${c.relative ? ' vs average' : ''}${c.top !== undefined ? ` (top ${c.top || 'all'})` : ''}`;
      });
      return `${tile}: ${what.join('; ') || 'no change'}`;
    }
    case 'chart.create': return `New chart "${String(a.title)}"`;
    case 'chart.zoom': {
      if (a.min == null || a.max == null) return `Zoomed ${tile} back out`;
      const numbers = [a.min, a.max].every((v) => Number.isFinite(Number(v)));
      return `Zoomed ${tile} in on ${partName(numbers ? { min: Number(a.min), max: Number(a.max) } : { min: String(a.min), max: String(a.max) })}`;
    }
    case 'filter.set': {
      const where = a.on === 'dashboard' ? 'the whole dashboard' : `"${titleOf(String(a.on))}"`;
      const vals = (a.keep ?? a.drop) as string[] | undefined;
      const what = a.keep ? `only ${a.label ?? vals!.join(', ')}` : a.drop ? `everything except ${a.label ?? vals!.join(', ')}` : a.missing ? `${a.missing === 'only' ? 'only' : 'no'} missing values` : [a.min != null && `from ${a.min}`, a.max != null && `to ${a.max}`].filter(Boolean).join(' ');
      return `Filtered ${where} to ${what} (${String(a.column)})`;
    }
    case 'filter.clear':
      return a.on === 'all' ? 'Cleared every filter and zoom' : `Cleared ${a.column ? `the ${String(a.column)} filter` : 'the filters'} on ${a.on === 'dashboard' ? 'the whole dashboard' : `"${titleOf(String(a.on))}"`}`;
    case 'chart.annotate': {
      const notes = (a.notes ?? []) as { kind: string; top?: number; bottom?: number; categories?: string[]; category?: string; text?: string; label?: string; value?: number; overall?: boolean }[];
      const what = notes.map((n) => n.kind === 'highlight' ? `highlight ${[n.top && `top ${n.top}`, n.bottom && `bottom ${n.bottom}`, n.categories?.join(', ')].filter(Boolean).join(', ')}`
        : n.kind === 'text' ? `"${n.text}" on the chart` : n.kind === 'callout' ? `"${n.text}" beside ${n.category}` : `line "${n.label}" at ${n.overall ? 'the overall value' : n.value}`);
      return `${tile}: ${a.clear ? 'clear notes' : ''}${a.clear && what.length ? '; ' : ''}${what.join('; ')}`;
    }
    case 'tile.reset': return `${tile}: back to its default`;
    case 'answer.show': return `Answered with a query${a.title ? `: "${a.title}"` : ''}`;
    case 'answer.forecast': return `Asked the model runner to predict ${String(a.measure)}`;
    case 'model.propose': return `Set up a model to predict ${String(a.target)}, for you to check`;
    case 'model.status': return 'Looked at how the model is doing';
    case 'data.query': return 'Checked the data with a query (not shown to you)';
    case 'data.tileFacts': return `Read what the data looks like${tile ? ` in ${tile}` : ''}`;
    case 'data.profileColumn': return `Profiled the column "${String(a.column)}"`;
    case 'data.runChecks': return 'Ran the Checks';
    case 'sql.run': return 'Ran SQL in the SQL explorer';
    case 'sql.setText': return 'Put SQL in the SQL explorer';
    case 'layout.openPanel': return `Opened the ${String(a.panel)} panel`;
    case 'layout.openWorkspace': return `Went to ${String(a.workspace).replace(/^./, (x) => x.toUpperCase())}`;
    case 'layout.openAnswers': return a.open ? 'Opened the answers beside the dashboard' : 'Gave the dashboard the full width';
    case 'layout.openSettings': return `Opened the settings at ${SETTINGS.find((x) => x.id === a.section)?.label ?? String(a.section)}`;
    case 'layout.focus': return `Turned Focus mode ${a.on ? 'on' : 'off'}`;
    case 'theme.palette': return `Chart colors: ${PALETTES.find((p) => p.id === a.palette)?.label ?? String(a.palette)}`;
    case 'layout.filterRail': return (a.columns as string[])?.length ? `Filters offered: ${(a.columns as string[]).join(', ')}` : 'No filters offered';
    case 'layout.kpis': return `${a.kpi ? 'One headline number' : 'Headline numbers'}: ${a.detail === 'auto' ? 'Auto' : KPI_DETAILS.find((d) => d.id === a.detail)?.label ?? String(a.detail)}`;
    case 'layout.header': return `Dashboard: ${[a.title !== undefined && (a.title ? `title "${a.title}"` : 'no title'), a.takeaway !== undefined && (a.takeaway ? `takeaway "${a.takeaway}"` : 'no takeaway')].filter(Boolean).join(', ') || 'no change'}`;
    case 'chart.takeaway': return `${tile}: ${a.text ? `takeaway "${a.text}"` : 'no takeaway'}`;
    case 'block.controls': return a.block ? 'Change the control bar' : 'Add a control bar';
    case 'block.heading': return `${a.block ? 'Change a heading to' : 'Add the heading'} "${String(a.text)}"`;
    case 'block.text': return `${a.block ? 'Change a' : 'Add a'} ${a.style === 'note' ? 'note' : 'text'}: "${shortWords(String(a.text))}"`;
    default: return `${c.tool} ${JSON.stringify(a)}`;
  }
}

/** What an answer showed, as it was asked for, so that "break that down" keeps its number and its rows. Never the rows themselves. */
function shownBy(a: Answer | undefined, share: boolean): string {
  if (a?.status !== 'done') return 'Showed no answer.';
  // Titles, filters and SQL can name values.
  const { filter = [], ...chart } = a.spec?.chart ?? {};
  if (!share) return `Showed an answer card${a.spec ? `: ${JSON.stringify(chart)}${filter.length ? ', for some of the rows (you may not see which)' : ''}` : ''}.`;
  return `Showed the answer card "${a.plan?.title || a.question}": ${a.spec ? JSON.stringify({ filter, ...chart }) : a.plan?.sql}.`;
}

/**
 * One conversation so far as prompt → reply pairs, so "make it bigger" or "undo that, try dots" can lean
 * on what came before. The newest user line is the prompt being run, so it is left out. Replies are the
 * model's own messages, DataPier's notes and what each answer worked out: no rows, so nothing reaches the
 * model it didn't already see.
 */
export function earlierTurns(talk: Talk, share: boolean, limit = 6): { prompt: string; reply: string }[] {
  const { chat: all, answers } = useApp.getState(), chat = inTalk(all, talk);
  const lastUser = chat.map((c) => c.kind).lastIndexOf('user');
  const turns: { prompt: string; reply: string }[] = [];
  chat.slice(0, lastUser).forEach((c) => {
    if (c.kind === 'user') return void turns.push({ prompt: c.text, reply: '' });
    const t = turns[turns.length - 1];
    // What agents open is between them and the person; a failure can quote the file.
    if (!t || c.kind === 'open') return;
    const said = c.kind === 'run'
      ? [(c.message ?? '').replace(/\s*Undo reverts it\.\s*/g, ' ').trim(), c.status === 'proposed' ? '(proposed, waiting for approval)' : c.status === 'discarded' ? '(the person discarded it)' : '',
        c.calls.length ? `[${[...new Set(c.calls.map((x) => x.tool + (x.ok ? '' : ' failed')))].join(', ')}]` : ''].filter(Boolean).join(' ')
      : c.kind === 'note' || c.kind === 'choice' ? c.text.replace(/\s*Undo reverts it\.\s*/g, ' ').trim()
        : shownBy(answers[c.answerId], share);
    // A reverted change must not read as in place: the model would build on it, or repeat it.
    const undone = (c.kind === 'run' || c.kind === 'note') && c.undone ? '(The person undid this: it is no longer on the dashboard.)' : '';
    t.reply = [t.reply, said, undone].filter(Boolean).join(' ');
  });
  return turns.slice(-limit);
}

/** One change to the dashboard at a time: a prompt and an agent's call that overlapped would record each other's Edits. */
let last: Promise<unknown> = Promise.resolve();
function inTurn<T>(fn: () => Promise<T>): Promise<T> {
  const mine = last.then(fn, fn);
  last = mine.catch(() => {});
  return mine;
}

/** Runs Tool calls for a model and keeps the Edits each one made. */
function recording() {
  const recorded: CallEdits[] = [];
  const exec = async (tool: string, args: Record<string, unknown>) => {
    const { result, edits } = await recordEdits(() => runById(tool, args, 'model'));
    if (result.ok && edits.length) recorded.push({ id: newId(), tool, args, edits });
    // A change that changed nothing must not read as done, or the model reports work it didn't do.
    const effect = (TOOLS as Record<string, { effect: string }>)[tool]?.effect;
    if (result.ok && !edits.length && (effect === 'view' || effect === 'meaning') && !tool.startsWith('layout.open') && tool !== 'layout.focus' && tool !== 'theme.palette' && !tool.startsWith('sql.')) {
      return { ok: true as const, result: 'No change: it was already that way. If the person wants something different, use a different value; otherwise say nothing changed.' };
    }
    return result;
  };
  return { recorded, exec };
}

/** Question mode decides: the changes since `start` stay, or are put back and become a Proposal. True when they wait for approval. */
async function settle(id: string, start: DocHistory, recorded: CallEdits[], message: string): Promise<boolean> {
  const { mode } = useApp.getState();
  // Approval follows what changed, not what a Tool is called: opening a panel changes neither record.
  const effects = new Set(recorded.map((c) => effectOf(c.edits)));
  const changed = historyNow().present !== start.present;
  if (changed && needsApproval(mode, effects)) {
    await resetHistory(start);
    const items: ProposalItem[] = await Promise.all(recorded.map(async (c) => {
      const effect = effectOf(c.edits);
      const brief = c.edits.find((e) => e.on === 'brief');
      return {
        id: c.id, label: describeCall(c, start.present), effect,
        headline: brief?.on === 'brief' ? await headlineFor(brief.action) : undefined,
      };
    }));
    proposals.set(id, { before: start.present, calls: recorded });
    updateChat(id, { status: 'proposed', message, proposal: items });
    return true;
  }
  const autoMeaning = mode === 'auto' && effects.has('meaning') ? ' Brief changes stay assumed until you confirm them.' : '';
  updateChat(id, { status: 'done', message: message + (changed ? ` Undo reverts it.${autoMeaning}` : '') });
  creditChange(id, start.present);
  return false;
}

/** What changes which rows the whole dashboard shows. */
const narrowsAll = (tool: string, args: Record<string, unknown>) =>
  ((tool === 'filter.set' || tool === 'filter.clear') && (args.on === 'dashboard' || args.on === 'all')) || tool === 'chart.zoom';

/**
 * Asked in Brief, a prompt never narrows the whole dashboard by itself: every number someone is reading would change
 * for the sake of one answer. What the model wanted to do is kept, and `offer` leaves it to the person.
 */
function readingOnly(exec: ReturnType<typeof recording>['exec'], talk: Talk) {
  const wanted: { tool: string; args: Record<string, unknown> }[] = [];
  return {
    exec: async (tool: string, args: Record<string, unknown>): Promise<ToolResult> => {
      if (!narrowsAll(tool, args)) return exec(tool, args);
      if (tool === 'filter.set') {
        const { col, missing } = await readFilter(args as unknown as FilterArgs).catch((e: Error) => ({ col: '', missing: [e.message] }));
        if (missing.length) return { ok: false, error: col ? `"${col}" has no ${missing.map((v) => `"${v}"`).join(', ')}.` : missing[0] };
      }
      wanted.push({ tool, args });
      return { ok: false, error: 'Nothing on the dashboard changed. For a question, call answer.show with these rows in the filter of its spec. If the prompt asks to change the dashboard itself, call nothing more: say that it changes every chart, and that they can choose it below.' };
    },
    /** Only when nothing answered the prompt: then the dashboard is what it was about. */
    offer: (calls: { tool: string; ok: boolean }[], before: Doc) => {
      if (!wanted.length || calls.some((c) => c.ok && c.tool.startsWith('answer.'))) return;
      const does = wanted.map((c) => describeCall({ id: '', ...c, edits: [] }, before).replace(/^Filtered/, 'Filter').replace(/^Cleared/, 'Clear').replace(/^Zoomed/, 'Zoom'));
      addChat({
        kind: 'choice', id: newId(), understood: does.map((d) => d.replace(/^./, (x) => x.toLowerCase())),
        text: 'This changes every chart and number on the dashboard, not only an answer.',
        options: [{ label: does.join(', and '), calls: wanted }, { label: 'Leave the dashboard as it is', calls: [] }],
      }, talk);
    },
  };
}

/** Prompts that failed, by run id, with what each had changed by then. In memory: after a reload the dashboard may have moved on. */
const failures = new Map<string, { again: () => Promise<unknown>; start: DocHistory; left: Doc }>();

/** Sends a prompt again that failed. What the failed run had already changed is put back first, so that nothing is done twice. */
export async function retry(runId: string) {
  const f = failures.get(runId);
  if (!f || isWorking(useApp.getState())) return;
  failures.delete(runId);
  useApp.setState((s) => ({ chat: s.chat.filter((c) => c.id !== runId) }));
  if (f.left !== f.start.present && historyNow().present === f.left) await inTurn(() => resetHistory(f.start));
  await f.again();
}

const runPrompt = (text: string, talk: Talk, target?: string, mentions: string[] = []): Promise<void> => inTurn(async () => {
  const { llm, llmStatus, mode } = useApp.getState();
  const turns = earlierTurns(talk, trustOf(llm) === 'local' || llm.shareValues);
  if (llmStatus !== 'ok') {
    if (useApp.getState().product) return note('Your own questions need a model. Connect one in Settings, under Model. The questions kept with this dashboard need none: they are under the box.', talk);
    return note('That needs a model. Connect LM Studio or Ollama in Model settings. Changes like "top 10" or "log scale" work without one.', talk);
  }
  const id = newId();
  addChat({ kind: 'run', id, status: 'running', step: 0, calls: [] }, talk);
  const start = historyNow();
  const { recorded, exec: does } = recording(), signal = startWork();
  const brief = talk === 'brief' ? readingOnly(does, talk) : null, exec = brief?.exec ?? does;
  try {
    const outcome = await talkingIn(talk, () => inOneStep(() =>
      runModel(llm, text, target, (step, calls) => updateChat(id, {
        step,
        calls: calls.map((c) => ({
          tool: c.tool, ok: c.ok,
          label: c.tool === 'tools.search' ? `Looked for tools: "${String(c.args.query ?? '')}"` : describeCall({ id: '', tool: c.tool, args: c.args, edits: [] }, start.present),
          note: !c.ok ? c.result : c.result.startsWith('No change') ? 'no change: it was already like that' : '',
          sql: typeof c.args.sql === 'string' ? c.args.sql : undefined,
        })),
      }), exec, mentions, turns, id, (soFar) => updateChat(id, { draft: soFar }), signal, !!brief),
    ));
    updateChat(id, { draft: undefined, next: outcome.next, why: outcome.why });
    await settle(id, start, recorded, outcome.message);
    brief?.offer(outcome.calls, start.present);
  } catch (e) {
    // Stopped: what it had changed so far is half a job, so it is put back. An answer already on screen stays.
    if (signal.aborted) {
      if (historyNow().present !== start.present) await resetHistory(start);
      return updateChat(id, { status: 'done', draft: undefined, message: 'Stopped.' });
    }
    // In Grill nothing may change without approval, even half a run.
    if (mode === 'grill' && historyNow().present !== start.present) await resetHistory(start);
    const { says, why } = modelProblem(e);
    failures.set(id, { again: () => runPrompt(text, talk, target, mentions), start, left: historyNow().present });
    updateChat(id, { status: 'error', draft: undefined, message: says, why, retry: true });
  }
});

/** A Tool call from an MCP agent: the model's own rules, with each change in the chat as a run of one call. */
export const agentCall = (agent: string, tool: string, args: Record<string, unknown>): Promise<ToolResult> => inTurn(async () => {
  const start = historyNow(), { recorded, exec } = recording();
  const result = await inOneStep(() => exec(tool, args));
  if (!recorded.length) return result;
  const id = newId(), file = useApp.getState().profile?.fingerprint;
  const made = [{ tool, ok: result.ok, label: describeCall({ id: '', tool, args, edits: [] }, start.present), note: '' }];
  addChat({ kind: 'run', id, by: agent, status: 'running', step: 1, calls: made });
  const waits = await settle(id, start, recorded, `${agent}: ${made[0].label}.`);
  if (waits) {
    updateChat(id, { message: `${agent} asks to make this change.` });
    const mine = proposals.get(id)!;
    // What one agent asks for waits together, so that approving one change doesn't leave the next behind.
    const chat = useApp.getState().chat;
    const open = chat.find((c) => c.kind === 'run' && c.by === agent && c.status === 'proposed' && c.id !== id && proposals.get(c.id)?.file === file);
    const latest = chat.find((c) => c.id === id);
    if (open?.kind === 'run' && latest?.kind === 'run') {
      const earlier = proposals.get(open.id)!;
      proposals.delete(open.id);
      updateChat(id, { calls: [...open.calls, ...latest.calls], proposal: [...open.proposal ?? [], ...latest.proposal ?? []], message: `${agent} asks to make these changes.` });
      mine.calls = [...earlier.calls, ...mine.calls];
      useApp.setState((s) => ({ chat: s.chat.filter((c) => c.id !== open.id) }));
    }
    mine.file = file;
  }
  return waits ? { ok: true, result: 'Not applied yet: the person has to approve it in DataPier. Tell them it is waiting there, and do not call this again.' } : result;
});

type Opening = Extract<ChatItem, { kind: 'open' }>;

/** Opens the file an agent asked for, and leaves a card saying so. Loading empties the chat, so the card is put back if it went. */
async function openNow(card: Opening): Promise<ToolResult> {
  // An agent can't answer the start page's questions, so a dataset opens its first part, or the one named.
  await loadLink(card.link, { part: card.part, pick: false });
  const { error, phase, chat } = useApp.getState();
  const done: Opening = { ...card, status: error ? 'failed' : 'opened', problem: error ?? undefined };
  // With nothing open, the start page shows the problem and the link.
  if (phase === 'ready') chat.some((c) => c.id === card.id) ? updateChat(card.id, done) : addChat(done);
  return error ? { ok: false, error } : { ok: true };
}

/**
 * An MCP agent opens a link. With nothing open it just does. Otherwise the person is asked in every Question mode,
 * since the dashboard it replaces can't be brought back with Undo. Throws when the link can't lead to a file.
 */
export const agentOpen = (agent: string, link: string, part?: string): Promise<ToolResult & { waits?: boolean }> => inTurn(async () => {
  const dataset = datasetOf(link);
  if (part && !dataset) throw new Error('"part" is only for a Hugging Face dataset page. This link is one file: leave "part" out.');
  const { name, service } = dataset ? { name: part ? `${dataset.repo} (${part})` : dataset.repo, service: 'Hugging Face' } : resolveLink(link);
  const card: Opening = { kind: 'open', id: newId(), by: agent, link, ...(part ? { part } : {}), name, from: service, status: 'waiting' };
  if (useApp.getState().phase === 'empty') return openNow(card);
  // Asking again replaces what the same agent asked before.
  useApp.setState((s) => ({ chat: [...s.chat.filter((c) => !(c.kind === 'open' && c.by === agent && c.status === 'waiting')), card] }));
  return { ok: true, waits: true };
});

/** The person's answer to an agent that asked to open a file. */
export const answerOpen = (card: Opening, yes: boolean) => inTurn(async () => {
  const now = useApp.getState().chat.find((c) => c.id === card.id);
  if (now?.kind !== 'open' || now.status !== 'waiting') return;
  if (yes) await openNow(now);
  else updateChat(card.id, { status: 'declined' });
});

/** Apply the chosen changes of a run's Proposal as one undo step, if the dashboard hasn't changed since. */
export async function approve(runId: string, chosen: string[]) {
  const p = proposals.get(runId);
  if (!p) return;
  proposals.delete(runId);
  // An agent goes on working while its Proposal waits, so its changes go onto the dashboard as it is now; only another file ends them.
  if (p.file ? p.file !== useApp.getState().profile?.fingerprint : historyNow().present !== p.before) {
    updateChat(runId, { status: 'discarded' });
    return note('The dashboard changed after that proposal, so I did not apply it. Ask again to get a fresh one.');
  }
  const edits = p.calls.filter((c) => chosen.includes(c.id)).flatMap((c) => c.edits);
  if (!edits.length) return discard(runId);
  const before = historyNow().present;
  await approveEdits(edits);
  updateChat(runId, { status: 'applied', applied: chosen });
  creditChange(runId, before);
}

export function discard(runId: string) {
  proposals.delete(runId);
  updateChat(runId, { status: 'discarded' });
}

/** Answer a choice card: run the chosen calls and mark the card answered. */
export async function choose(itemId: string, label: string) {
  const item = useApp.getState().chat.find((c) => c.id === itemId);
  if (item?.kind !== 'choice' || item.chosen) return;
  const option = item.options.find((o) => o.label === label);
  if (!option) return;
  updateChat(itemId, { chosen: label });
  if (option.calls.length) await runRuleCalls(option.calls, item.understood, item.talk);
}
