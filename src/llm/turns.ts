// What a run carries over from the conversation, and the one number check it makes on the model's calls.
// Pure: no DOM, no I/O, so it is tested on its own.

/** Tokens for earlier turns: enough for a few prompt and reply pairs. */
export const EARLIER_BUDGET = 350;

const approxTokens = (s: string) => Math.ceil(s.length / 4);

/** Why no model may predict: it fits a line through two points, or gets the fit wrong in a way that still looks right. */
const NO_GUESS = 'Never work out, chart or state a value of your own for a period the data doesn\'t cover, not even as a simple trend.';

/** What to do when no prediction can be made. The model reads the question again: only it can tell whether it was about the future. */
export const PAST_OR_FUTURE = 'If the question is about what the data already covers, such as whether something is rising or falling, call answer.show now with the values by period. If it is about the future, call nothing, and say in your own words that there is no prediction, why, and what they can do, writing to them as "you".';

/** How a run answers a question about the future: the model runner predicts, and the model only says what came back. */
export const FORECAST_RULES = [
  `- Questions about the future ("predict", "forecast", "what will", "next year"): call answer.forecast once with the measure that fits. ${NO_GUESS}`,
  '  In your message give its predicted values with their ranges, copied exactly, say they are predictions, and pass on what its note says about how to read them. If the result is by age, say so and never call it the value of a calendar year.',
  '  If answer.forecast fails, say there is no prediction, why, and what they can do, writing to them as "you". Don\'t predict it another way.',
  '- Whether something is rising, falling or changing is about the past: call answer.show with mark "line" and the date on x, and say how it moved. If the notes on the data say recent periods can\'t be compared with older ones, your message must say so and why, and must not call it a real rise or fall.',
].join('\n');

/** How a run answers a wish to predict something for each row: it prepares the model, and a person starts it. */
export const MODEL_RULES = [
  '- To predict something for each row ("which ones will …", "predict who …", "train a model"): call model.propose once. Leave inputs out to use every column that fits, or list those known before the outcome.',
  '  It only opens a setup. In your message say what it would predict, what was left out and why, what it assumes, and that the person has to check it, confirm what it asks for and press Start training. Never say a model is trained, or give a prediction, unless model.status says so.',
].join('\n');

/** The same for a job that can only write one query. */
export const NO_FORECAST = `- A question about the future: ${NO_GUESS} Return the actual values by period up to now, and say in the explanation that they are not a forecast.`;

/** Numbers in the person's prompt ("12%", "0.1", "1,200"): the only numbers a model may place on a chart itself. */
export function promptNumbers(text: string): number[] {
  return [...text.matchAll(/-?\d[\d,]*(?:\.\d+)?/g)].map((m) => Number(m[0].replace(/,/g, ''))).filter(Number.isFinite);
}

/**
 * A line the model places at a number the person never gave is a number it made up (an "average" it
 * guessed, say). Refused with the fix, before it reaches the chart.
 */
export function madeUpLine(tool: string, args: Record<string, unknown>, prompt: string): string | null {
  if (tool !== 'chart.annotate' || !Array.isArray(args.notes)) return null;
  const given = promptNumbers(prompt);
  for (const n of args.notes as { kind?: string; value?: unknown; overall?: unknown }[]) {
    if (n?.kind !== 'line' || n.overall || typeof n.value !== 'number') continue;
    if (!given.some((g) => Math.abs(g - (n.value as number)) < 1e-9)) {
      return `The person didn't give ${n.value}: a line sits at a number from the prompt, or at overall: true for the average (worked out from the data). Don't guess values.`;
    }
  }
  return null;
}

/**
 * A measure is a formula, not a column, and a model that has only seen its name selects it like one.
 * When SQL fails for that reason, the error says what to write instead.
 */
export function measureHint(error: string, measures: { id: string; sql: string }[]): string {
  const missing = error.match(/Referenced column "([^"]+)" not found/i)?.[1]?.toLowerCase();
  const m = missing ? measures.find((x) => x.id.toLowerCase() === missing) : undefined;
  if (!m) return error;
  return `${error} "${m.id}" is a measure, not a column: write its formula, ${m.sql} AS ${m.id}, and GROUP BY the category.`;
}

/**
 * A prompt that opens as a question ("Which…", "How many…") wants an answer, and answers change nothing.
 * "Can you filter…?" is a request, so it doesn't count; neither does a question that also asks for a change.
 */
export function asksOnly(prompt: string): boolean {
  const p = prompt.replace(/@"[^"]*"|@\S+/g, ' ').trim().toLowerCase();
  // "Have the rates gone up?" asks; "have the bars in green" doesn't.
  if (!/^(which|what|how|why|who|when|where|is|are|was|were|does|do|did|has|had|will)\b|^have\b.*\?$/.test(p) || /^(how|what) about\b/.test(p)) return false;
  return !/\b(highlight|annotate|mark|point out|filter|show it|change|make|add|chart it|plot|pin|hide|sort|set)\b/.test(p);
}

/**
 * The data values a reply names that nothing it was shown for this prompt contains: with no query run, it is a guess.
 * A model knows a column's common values from its description, and names those when asked which is highest.
 * One-letter values are left out, since "A" is also a word.
 */
export function unreadValues(message: string, values: string[], seen: string): string[] {
  const has = (text: string, v: string) => new RegExp(`(?<![\\p{L}\\p{N}])${v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u').test(text);
  return [...new Set(values)].filter((v) => v.trim().length > 1 && has(message, v) && !has(seen, v));
}

/**
 * Is this the same call again? A question is the same when its spec or its SQL is: a model that repeats itself often
 * rewords the title or the explanation, and the person would get the same card twice.
 */
export function sameCall(a: { tool: string; args: Record<string, unknown> }, b: { tool: string; args: Record<string, unknown> }): boolean {
  if (a.tool !== b.tool) return false;
  if (a.tool === 'answer.show' && (a.args.spec || b.args.spec)) return JSON.stringify(a.args.spec) === JSON.stringify(b.args.spec);
  const sql = (x: Record<string, unknown>) => (typeof x.sql === 'string' ? x.sql.replace(/\s+/g, ' ').replace(/;\s*$/, '').trim() : null);
  return sql(a.args) != null ? sql(a.args) === sql(b.args) : JSON.stringify(a.args) === JSON.stringify(b.args);
}

const FOLLOW_UP = 'A prompt that only makes sense after the last answer ("break that down by …", "and for …?") is about that answer: keep its measure and its filters, and change only what the prompt says.';

/**
 * Earlier prompts in this conversation and what came of them, newest last, cut to fit. The last one always stays,
 * without its middle if it is long: without it, "break that down" would be about something else on the dashboard.
 */
export function earlierText(turns: { prompt: string; reply: string }[], budget = EARLIER_BUDGET): string {
  const lines = turns.map((t) => `Person: ${t.prompt}\nYou: ${t.reply || '(no reply)'}`);
  if (!lines.length) return '';
  const write = (left: string) => `Earlier in this conversation (${left}; act only on the new prompt). ${FOLLOW_UP}\n${lines.join('\n')}`;
  let text = write('for context');
  while (approxTokens(text) > budget && lines.length > 1) {
    lines.shift();
    text = write('older left out');
  }
  const over = text.length - budget * 4;
  if (over <= 0) return text;
  const [last] = lines, keep = Math.max(0, last.length - over - 5) / 2;
  lines[0] = `${last.slice(0, Math.ceil(keep))} … ${last.slice(last.length - Math.floor(keep))}`;
  return write('older left out');
}

/**
 * The message of a step's reply while it is still being written, once it is certain that the step calls no Tool. A
 * message beside a query is written before its result is known, so its numbers are guesses: that one is never shown early.
 */
export function messageSoFar(json: string): string | null {
  const m = /^\s*(?:```(?:json)?\s*)?\{\s*"calls"\s*:\s*\[\s*\]\s*,\s*(?:"done"\s*:\s*(?:true|false)\s*,\s*)?"message"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(json);
  if (!m) return null;
  // An escape cut in half (\u00) is left for the next chunk.
  const whole = m[1].replace(/\\(?:u[0-9a-fA-F]{0,3})?$/, '');
  try { return JSON.parse(`"${whole}"`) as string; } catch { return null; }
}

/** The questions a model suggests next: short, different, and not one already asked. */
export function nextQuestions(given: unknown, asked: readonly string[], most = 3): string[] {
  const key = (q: string) => q.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const seen = new Set(asked.map(key));
  return (Array.isArray(given) ? given : []).flatMap((q) => {
    const text = typeof q === 'string' ? q.replace(/\s+/g, ' ').trim() : '';
    if (!text || text.length > 120 || seen.has(key(text))) return [];
    seen.add(key(text));
    return [text];
  }).slice(0, most);
}
