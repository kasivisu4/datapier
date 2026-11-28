// The prompt box. Fixed rules first; anything they can't fully explain goes to the model's run.
// Question mode then decides whether the run's changes stay, or become a Proposal you approve.
import { matchRules } from '../core/promptRules';
import { optionLabel } from '../core/brief';
import { runModel } from '../llm/run';
import { TOOLS, ruleTiles, runById, runRuleCalls, titleOf } from '../tools';
import type { Doc, Edit } from '../core/edit';
import { needsApproval, type Effect } from '../core/tool';
import {
  addChat, approveEdits, headlineFor, historyNow, inOneStep, newId, note, recordEdits, resetHistory, updateChat, useApp,
  type ProposalItem,
} from './store';

interface CallEdits {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  edits: Edit[];
}

/** Proposals waiting for a click, by run id. Kept in memory: they make no sense after a reload. */
const proposals = new Map<string, { before: Doc; calls: CallEdits[] }>();

/** What an Edit changes: the Brief means a change of meaning; the Layout only how things are shown. */
const effectOf = (edits: Edit[]): Extract<Effect, 'view' | 'meaning'> => (edits.some((e) => e.on === 'brief') ? 'meaning' : 'view');

/** `target` is the Tile the prompt was typed on. */
export async function prompt(text: string, target?: string) {
  addChat({ kind: 'user', id: newId(), text: target ? `${text} (on "${titleOf(target)}")` : text });
  const r = matchRules(text, ruleTiles(), target);
  if (r?.kind === 'none') return note(`I understood: ${r.understood.join(' and ')}. ${r.reason}`);
  if (r?.kind === 'calls') return runRuleCalls(r.calls, r.understood);
  if (r?.kind === 'choose') {
    return addChat({
      kind: 'choice', id: newId(), understood: r.understood,
      text: `Which chart should I ${r.understood.join(' and ')} on?`,
      options: [...r.options.map((o) => ({ label: o.title, calls: o.calls })), { label: 'All of them', calls: r.options.flatMap((o) => o.calls) }],
    });
  }
  return runPrompt(text, target);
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
    case 'tile.scale': return `${tile}: ${a.scale} scale`;
    case 'tile.sort': return `${tile}: sort by ${a.by}`;
    case 'tile.labels': return `${tile}: labels ${a.labels === 'auto' ? 'back to normal' : a.labels === 'rotate' ? 'rotated' : 'hidden'}`;
    case 'tile.title': return `${tile}: ${a.title ? `rename to "${a.title}"` : 'original title'}`;
    case 'tile.size': return `${tile}: ${a.size} width`;
    case 'tile.hide': return `${tile}: ${a.hidden === 'yes' ? 'hide' : 'show again'}`;
    case 'tile.move': return `${tile}: move to position ${Number(a.to) + 1}`;
    case 'tile.chart': return `${tile}: draw as ${a.chart}`;
    case 'tile.applySuggestions': return `${tile || 'Every chart'}: apply suggested readability fixes`;
    case 'tile.dismissSuggestion': return `${tile}: stop suggesting ${String(a.suggestion)}`;
    case 'layout.removeTile': return `Remove ${tile}`;
    case 'layout.pinAnswer': return 'Pin the answer to the dashboard';
    case 'sql.pin': return `Pin the SQL result${a.title ? ` as "${a.title}"` : ''}`;
    default: return `${c.tool} ${JSON.stringify(a)}`;
  }
}

async function runPrompt(text: string, target?: string) {
  const { llm, llmStatus, mode } = useApp.getState();
  if (llmStatus !== 'ok') {
    return note('That needs a model. Connect LM Studio or Ollama in Model settings. Changes like "top 10" or "log scale" work without one.');
  }
  const id = newId();
  addChat({ kind: 'run', id, status: 'running', step: 0, calls: [] });
  const start = historyNow();
  const recorded: CallEdits[] = [];
  const exec = async (tool: string, args: Record<string, unknown>) => {
    const { result, edits } = await recordEdits(() => runById(tool, args, 'model'));
    if (result.ok && edits.length) recorded.push({ id: newId(), tool, args, edits });
    // A change that changed nothing must not read as done, or the model reports work it didn't do.
    const effect = (TOOLS as Record<string, { effect: string }>)[tool]?.effect;
    if (result.ok && !edits.length && (effect === 'view' || effect === 'meaning') && !tool.startsWith('layout.open') && tool !== 'layout.setPersona' && !tool.startsWith('sql.')) {
      return { ok: true as const, result: 'No change: it was already that way. If the person wants something different, use a different value; otherwise say nothing changed.' };
    }
    return result;
  };
  try {
    const outcome = await inOneStep(() =>
      runModel(llm, text, target, (step, calls) => updateChat(id, {
        step,
        calls: calls.map((c) => ({
          tool: c.tool, ok: c.ok,
          label: c.tool === 'tools.search' ? `Looked for tools: "${String(c.args.query ?? '')}"` : describeCall({ id: '', tool: c.tool, args: c.args, edits: [] }, start.present),
          note: !c.ok ? c.result : c.result.startsWith('No change') ? 'no change: it was already like that' : '',
        })),
      }), exec),
    );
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
      return updateChat(id, { status: 'proposed', message: outcome.message, proposal: items });
    }
    const autoMeaning = mode === 'auto' && effects.has('meaning') ? ' Brief changes stay assumed until you confirm them.' : '';
    updateChat(id, { status: 'done', message: outcome.message + (changed ? ` Undo reverts it.${autoMeaning}` : '') });
  } catch (e) {
    // In Grill nothing may change without approval, even half a run.
    if (mode === 'grill' && historyNow().present !== start.present) await resetHistory(start);
    updateChat(id, { status: 'error', message: e instanceof Error ? e.message : String(e) });
  }
}

/** Apply the chosen changes of a run's Proposal as one undo step, if the dashboard hasn't changed since. */
export async function approve(runId: string, chosen: string[]) {
  const p = proposals.get(runId);
  if (!p) return;
  proposals.delete(runId);
  if (historyNow().present !== p.before) {
    updateChat(runId, { status: 'discarded' });
    return note('The dashboard changed after that proposal, so I did not apply it. Ask again to get a fresh one.');
  }
  const edits = p.calls.filter((c) => chosen.includes(c.id)).flatMap((c) => c.edits);
  if (!edits.length) return discard(runId);
  await approveEdits(edits);
  updateChat(runId, { status: 'applied', applied: chosen });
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
  await runRuleCalls(option.calls, item.understood);
}
