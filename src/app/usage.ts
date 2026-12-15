// What one chat reply cost: model calls, tokens and time, read from the Logs it already writes.
import type { LogEntry } from './log';

export interface Usage {
  calls: number;
  /** From the first request to the last reply, in ms: tool work between calls counts too. */
  ms: number;
  /** Tokens sent and received, over the calls whose server reported them. */
  input: number;
  output: number;
  /** Calls whose server said nothing about tokens. */
  unreported: number;
}

type Reported = { prompt_tokens?: number; completion_tokens?: number };

/** The usage of one reply's model calls, once all of them have finished; null while any is still waiting. */
export function usageOf(entries: readonly LogEntry[]): Usage | null {
  const calls = entries.filter((e) => e.kind === 'model');
  if (calls.length === 0 || calls.some((e) => e.status === 'pending' || e.ms === undefined)) return null;
  const start = Math.min(...calls.map((e) => e.at));
  const end = Math.max(...calls.map((e) => e.at + (e.ms ?? 0)));
  let input = 0, output = 0, unreported = 0;
  for (const e of calls) {
    const u = ((e.response as { body?: { usage?: Reported } } | undefined)?.body?.usage);
    if (typeof u?.prompt_tokens !== 'number' && typeof u?.completion_tokens !== 'number') { unreported++; continue; }
    input += u.prompt_tokens ?? 0;
    output += u.completion_tokens ?? 0;
  }
  return { calls: calls.length, ms: end - start, input, output, unreported };
}

const seconds = (ms: number) => (ms < 10_000 ? `${(ms / 1000).toFixed(1)} s` : ms < 120_000 ? `${Math.round(ms / 1000)} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`);
const count = (n: number) => n.toLocaleString('en-US');

/** Short words for under a reply, such as "6.4 s · 2,052 tokens", and a longer explanation for its tooltip. */
export function usageWords(u: Usage): { short: string; long: string } {
  const tokens = u.input + u.output;
  const none = u.unreported === u.calls;
  const short = none ? seconds(u.ms) : `${seconds(u.ms)} · ${u.unreported ? 'at least ' : ''}${count(tokens)} tokens`;
  const calls = `${u.calls} model call${u.calls === 1 ? '' : 's'}`;
  const detail = none
    ? 'The model server did not say how many tokens it used.'
    : `${count(u.input)} tokens sent, ${count(u.output)} in replies.${u.unreported ? ` ${u.unreported} of the calls did not report tokens.` : ''}`;
  return { short, long: `${calls} in ${seconds(u.ms)}, from the first request to the last reply. ${detail}` };
}
