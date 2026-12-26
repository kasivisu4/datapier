// The Tool contract. Every action in the app is a Tool, and the UI and the model
// call the same ones through `invoke`. Pure: the concrete Tools live in src/tools/.
import type { Act } from './roles';
import type { Schema } from './schema';

/** What a Tool may change. `read` changes nothing; `view` changes presentation; `meaning` changes the Brief; `data` opens another file. */
export type Effect = 'read' | 'view' | 'meaning' | 'data';

/** @guide agent-access 20 What it can never do
 * Confirm a definition, undo, change the question mode, open a file from your computer, make a link to share, or change settings, apart from the chart colors. The [tools](tools#only-you-can) page has the list.
 */

/** `rule` is DataPier's own fixed rules, such as applying readability fixes in Auto. It may do what the model may. */
export type Caller = 'user' | 'model' | 'rule';

export interface Tool<A, C> {
  id: string;
  group: string;
  /** One line. Indexed for retrieval, and shown in the log. */
  summary: string;
  /** Words and short phrases people use for this, so retrieval finds it from a prompt. */
  keywords: string[];
  /**
   * Worked examples: a request as people phrase it, and the arguments that do it. Indexed for retrieval
   * (people phrase requests like examples, not like summaries) and shown to the model when the Tool is loaded.
   */
  examples?: { prompt: string; args: unknown }[];
  effect: Effect;
  /** false: only a person may call it, and it never appears in the model's catalog. */
  model: boolean;
  /** What someone's role in the Workspace has to allow. Left out: anyone may. The database checks too. */
  needs?: Act;
  /** Built from the current state, so enums list only real columns, fields and tiles. */
  args(ctx: C): Schema<A>;
  /** Throw to report a problem; the message reaches the caller as the error. */
  run(args: A, ctx: C, by: Caller): Promise<unknown> | unknown;
}

export const defineTool = <A, C>(tool: Tool<A, C>): Tool<A, C> => tool;

export type ToolResult = { ok: true; result?: unknown } | { ok: false; error: string; refused?: boolean };

/** Check the caller and the arguments, then run. Never throws. */
export async function invoke<C>(tool: Tool<unknown, C> | undefined, args: unknown, by: Caller, ctx: C): Promise<ToolResult> {
  if (!tool) return { ok: false, error: 'There is no such tool.', refused: true };
  if (by !== 'user' && !tool.model) return { ok: false, error: `Only a person can use "${tool.id}".`, refused: true };
  const parsed = tool.args(ctx).parse(args);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  try {
    return { ok: true, result: await tool.run(parsed.value, ctx, by) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** The Tools a caller may see. A person sees all of them; the model never sees person-only ones. */
export const visibleTo = <T extends { model: boolean }>(tools: T[], by: Caller): T[] => (by === 'user' ? tools : tools.filter((t) => t.model));

/** Does a run that had these effects need approval in this Question mode? Grill: any change. Hybrid: meaning. Auto: nothing. */
export function needsApproval(mode: 'hybrid' | 'auto' | 'grill', effects: ReadonlySet<Effect>): boolean {
  if (mode === 'grill') return effects.has('view') || effects.has('meaning');
  if (mode === 'hybrid') return effects.has('meaning');
  return false;
}
