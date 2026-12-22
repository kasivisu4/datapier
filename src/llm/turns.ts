// What a run carries over from the conversation, and the one number check it makes on the model's calls.
// Pure: no DOM, no I/O, so it is tested on its own.

/** Tokens for earlier turns: enough for a few prompt and reply pairs. */
export const EARLIER_BUDGET = 350;

const approxTokens = (s: string) => Math.ceil(s.length / 4);

/** Why no model may predict: it fits a line through two points, or gets the fit wrong in a way that still looks right. */
const NO_GUESS = 'Never work out, chart or state a value of your own for a period the data doesn\'t cover, not even as a simple trend.';

/** How a run answers a question about the future: the model runner predicts, and the model only says what came back. */
export const FORECAST_RULES = [
  `- Questions about the future ("predict", "forecast", "what will", "next year"): call answer.forecast once with the measure that fits. ${NO_GUESS}`,
  '  In your message give its predicted values with their ranges, copied exactly, say they are predictions, and pass on what its note says about how to read them. If the result is by age, say so and never call it the value of a calendar year.',
  '  If answer.forecast fails, say there is no prediction and give its reason and what the person can do. Don\'t predict it another way.',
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
  if (!/^(which|what|how|why|who|when|where|is|are|was|were|does|do|did)\b/.test(p) || /^(how|what) about\b/.test(p)) return false;
  return !/\b(highlight|annotate|mark|point out|filter|show it|change|make|add|chart it|plot|pin|hide|sort|set)\b/.test(p);
}

/**
 * Is this the same call again? A query is the same when its SQL is: a model that repeats itself often rewords the
 * title or the explanation, and the person would get the same card twice.
 */
export function sameCall(a: { tool: string; args: Record<string, unknown> }, b: { tool: string; args: Record<string, unknown> }): boolean {
  if (a.tool !== b.tool) return false;
  const sql = (x: Record<string, unknown>) => (typeof x.sql === 'string' ? x.sql.replace(/\s+/g, ' ').replace(/;\s*$/, '').trim() : null);
  return sql(a.args) != null ? sql(a.args) === sql(b.args) : JSON.stringify(a.args) === JSON.stringify(b.args);
}

/** Earlier prompts in this conversation and what came of them, newest last, cut to fit. */
export function earlierText(turns: { prompt: string; reply: string }[], budget = EARLIER_BUDGET): string {
  const lines = turns.map((t) => `Person: ${t.prompt}\nYou: ${t.reply || '(no reply)'}`);
  let text = lines.length ? `Earlier in this conversation (for context; act only on the new prompt):\n${lines.join('\n')}` : '';
  while (approxTokens(text) > budget && lines.length > 1) {
    lines.shift();
    text = `Earlier in this conversation (older left out; act only on the new prompt):\n${lines.join('\n')}`;
  }
  return approxTokens(text) > budget ? '' : text;
}
