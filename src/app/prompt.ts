// The prompt box. Fixed rules first; anything they can't fully explain goes to the model's run.
// Question mode then decides whether the run's changes stay, or become a Proposal you approve.
import { matchRules } from '../core/promptRules';
import { runModel } from '../llm/run';
import { TOOLS, ruleTiles, runRuleCalls, titleOf } from '../tools';
import type { Doc } from '../core/edit';
import { needsApproval, type Effect } from '../core/tool';
import { addChat, applyDoc, historyNow, inOneStep, newId, note, resetHistory, updateChat, useApp } from './store';

/** Proposals waiting for a click, by run id. Kept in memory: they make no sense after a reload. */
const proposals = new Map<string, { before: Doc; after: Doc }>();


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

async function runPrompt(text: string, target?: string) {
  const { llm, llmStatus, mode } = useApp.getState();
  if (llmStatus !== 'ok') {
    return note('That needs a model. Connect LM Studio or Ollama in Model settings. Changes like "top 10" or "log scale" work without one.');
  }
  const id = newId();
  addChat({ kind: 'run', id, status: 'running', step: 0, calls: [] });
  const start = historyNow();
  try {
    const outcome = await inOneStep(() =>
      runModel(llm, text, target, (step, calls) => updateChat(id, { step, calls: calls.map((c) => ({ tool: c.tool, ok: c.ok, note: c.ok ? '' : c.result })) })),
    );
    const effects = new Set(outcome.calls.filter((c) => c.ok && c.tool in TOOLS).map((c) => TOOLS[c.tool as keyof typeof TOOLS].effect as Effect));
    const after = historyNow().present;
    if (after !== start.present && needsApproval(mode, effects)) {
      proposals.set(id, { before: start.present, after });
      await resetHistory(start);
      return updateChat(id, { status: 'proposed', message: outcome.message });
    }
    updateChat(id, { status: 'done', message: outcome.message + (after !== start.present ? ' Undo reverts it.' : '') });
  } catch (e) {
    // In Grill nothing may change without approval, even half a run.
    if (mode === 'grill' && historyNow().present !== start.present) await resetHistory(start);
    updateChat(id, { status: 'error', message: e instanceof Error ? e.message : String(e) });
  }
}

/** Apply a run's Proposal as one undo step, if the dashboard hasn't changed since. */
export async function approve(runId: string) {
  const p = proposals.get(runId);
  if (!p) return;
  proposals.delete(runId);
  if (historyNow().present !== p.before) {
    updateChat(runId, { status: 'discarded' });
    return note('The dashboard changed after that proposal, so I did not apply it. Ask again to get a fresh one.');
  }
  await applyDoc(p.after);
  updateChat(runId, { status: 'applied' });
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
