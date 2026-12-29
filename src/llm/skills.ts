// Skills: jobs that use a model. Each one is checked by Tools before anything is shown.
import { NO_FORECAST, nextQuestions } from './turns';
import { databaseName } from '../core/dialect';
import type { Brief, BriefField, DatasetProfile, SavedGrouping } from '../core/types';
import { mayIdentify, personalIn } from '../core/personal';
import { describeForModel } from '../core/privacy';
import { optionLabel } from '../core/brief';
import { RAW_TABLE, type DomainPack } from '../core/pack';
import { columnLabel, defined, groupingsIn, NAMED_RANGES, VALUES_SEEN, type Facts, type Proposal } from '../core/filterPresets';
import { RECENT, type SuggestionContext } from '../core/suggestedFilters';
import { CONTROL_IDS, controlsFor, FILTER_CONTROLS, type ControlKind, type FilterControl } from '../core/filterControls';
import { KPI_DETAIL_IDS, KPI_DETAILS, type KpiDetail } from '../core/kpis';
import { chatJson, trustOf, type ChatMessage, type LlmSettings } from './client';

// ---------- Draft the Brief ----------

interface DraftReply {
  roles: Record<string, string | null>;
  reasons: Record<string, string>;
  definitions?: Record<string, string>;
  definition_reasons?: Record<string, string>;
}

/**
 * The model maps columns to roles and picks each of the Domain pack's definitions, in one request. `candidates`
 * gives each role's label and the columns offered in its drop-down. A Tool then checks every pick: a column must
 * exist, and a definition must be one of the options that fit the columns chosen. What fails the check stays open.
 */
export async function draftBriefWithModel(s: LlmSettings, pack: DomainPack, profile: DatasetProfile, candidates: BriefField[]): Promise<BriefField[]> {
  const ROLES = pack.roles;
  const names = profile.columns.map((c) => c.name), personal = personalIn(profile.columns);
  // By their names alone: what a guess from the values would tell a model that may not see any.
  const toldPersonal = names.filter((name) => mayIdentify({ name }));
  // Every definition with every option it can have, as if each role had a column; which fit is known after the reply.
  const DEFS = pack.definitionFields(Object.fromEntries(ROLES.map((r) => [r.id, r.id])), profile).filter((f) => f.options.length);
  const map = (ids: string[], value: (id: string) => object) => ({ type: 'object', additionalProperties: false, required: ids, properties: Object.fromEntries(ids.map((id) => [id, value(id)])) });
  const text = () => ({ type: 'string' });
  const schema = {
    name: 'brief_draft',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['roles', 'reasons', ...(DEFS.length ? ['definitions', 'definition_reasons'] : [])],
      properties: {
        roles: map(ROLES.map((r) => r.id), () => ({ anyOf: [{ type: 'string', enum: names }, { type: 'null' }] })),
        reasons: map(ROLES.map((r) => r.id), text),
        ...(DEFS.length ? {
          definitions: map(DEFS.map((d) => d.id), (id) => ({ type: 'string', enum: DEFS.find((d) => d.id === id)!.options.map((o) => o.id) })),
          definition_reasons: map(DEFS.map((d) => d.id), text),
        } : {}),
      },
    },
  };
  const defsText = DEFS.length
    ? `\n\nDefinitions (pick one option id each; they decide what the numbers mean):\n${DEFS.map((d) => `- ${d.id}: ${d.label}\n${d.options.map((o) => `    - ${o.id}: ${o.label}${o.detail ? ` (${o.detail})` : ''}`).join('\n')}`).join('\n')}`
    : '';
  const reply = await chatJson<DraftReply>(s, [
    {
      role: 'system',
      content: `You map the columns of a dataset to roles${pack.id === 'generic' ? '' : ` for the ${pack.label} Domain pack`}${DEFS.length ? ', and pick the definition that fits this data best for each question' : ''}. Use only column names that exist. Use null when no column fits. A definition that needs a column you left null does not fit. ${toldPersonal.length ? `These columns may say who someone is, so none of them is a category or a measure: ${toldPersonal.join(', ')}. ` : ''}Give a short reason (under 15 words) for each choice, citing the evidence.`,
    },
    {
      role: 'user',
      content: `${describeForModel(profile, { trust: trustOf(s), shareValues: s.shareValues })}\n\nRoles:\n${ROLES.map((r) => `- ${r.id}: ${r.label} (${r.kind})`).join('\n')}${defsText}\n\nReply as JSON: {"roles": {role: column|null}, "reasons": {role: text}${DEFS.length ? ', "definitions": {definition: option}, "definition_reasons": {definition: text}' : ''}}`,
    },
  ], schema, { purpose: 'Draft the Brief' });

  const byId = new Map(candidates.map((f) => [f.id, f]));
  const roleFields = ROLES.map((r) => {
    const field = byId.get(r.id)!;
    const proposed = reply.roles?.[r.id];
    const reason = reply.reasons?.[r.id] || '';
    // A Tool checks the model: the column must exist. No column, or one that doesn't exist, leaves the role open.
    if (proposed == null) return { ...field, value: null, source: 'model' as const, reason: reason || 'No column fits.' };
    if (!names.includes(proposed)) return { ...field, value: null, source: 'model' as const, reason: `The model named "${proposed}", which isn't a column.` };
    // "Main category" can be any column. A pack's own role, such as an ID, says itself what it wants.
    if (field.anyColumn && r.kind !== 'date' && personal.has(proposed)) return { ...field, reason: `The model named "${proposed}", which may say who someone is.${field.value ? ` ${field.reason ?? ''}` : ''}` };
    const options = field.options.some((o) => o.id === proposed) ? field.options : [...field.options, { id: proposed, label: proposed }];
    return { ...field, value: proposed, options, source: 'model' as const, reason: reason || field.reason };
  });
  const roles = Object.fromEntries(roleFields.map((f) => [f.id, f.value]));
  const defFields = pack.definitionFields(roles, profile).map((field): BriefField => {
    const picked = reply.definitions?.[field.id];
    const reason = reply.definition_reasons?.[field.id] || '';
    // The option must fit the columns the model chose: an option that reads a column the model left out isn't offered.
    if (picked && field.options.some((o) => o.id === picked)) return { ...field, value: picked, source: 'model', reason: reason || field.reason };
    const why = !field.options.length ? field.reason : picked ? `The model chose "${picked}", which doesn't fit the columns chosen.` : 'The model gave no choice.';
    return { ...field, value: null, source: 'model', reason: why };
  });
  return [...roleFields, ...defFields];
}

// ---------- Starter questions ----------

/** Three questions someone new to this data would ask first. Throws when the model fails; the caller has the pack's own. */
export async function starterQuestions(s: LlmSettings, pack: DomainPack, brief: Brief, profile: DatasetProfile): Promise<string[]> {
  const reply = await chatJson<{ questions: string[] }>(s, [
    { role: 'system', content: 'You help someone who runs a business read a dataset. Reply with three short questions (under 12 words each) they would ask first. Each must be answerable with one query over the columns listed: a total, a rate, a trend or a comparison. Plain words, no column names in code style. No questions about the future.' },
    { role: 'user', content: `${schemaPrompt(pack, brief, profile, s)}\n\nReply as JSON: {"questions": [text, text, text]}` },
  ], { name: 'starter_questions', schema: { type: 'object', additionalProperties: false, required: ['questions'], properties: { questions: { type: 'array', maxItems: 3, items: { type: 'string' } } } } }, { purpose: 'Suggest first questions' });
  return nextQuestions(reply.questions, []);
}

/**
 * Which columns someone reading the dashboard would filter by, and what each is filtered with. `offered` has the
 * controls that work on each column. These add to the ranking in core/suggestedFilters.ts, so what the charts show and what was asked still count. Throws when the model fails: the ranking does without.
 */
export async function filterControls(s: LlmSettings, pack: DomainPack, brief: Brief, profile: DatasetProfile, offered: { column: string; controls: ControlKind[] }[]): Promise<FilterControl[]> {
  const kinds = FILTER_CONTROLS.map((c) => `- ${c.id}: ${c.about}`).join('\n');
  const columns = offered.map((o) => `- ${o.column}: ${o.controls.join(', ')}`).join('\n');
  const reply = await chatJson<{ filters: { column: string; control: ControlKind }[] }>(s, [
    { role: 'system', content: `You set up the filters of a dashboard. Choose the three or four columns its reader would most want to narrow by: groups that mean something to a business, such as a segment, region or status, when something happened, or an amount that matters. Most useful first. For each, choose the control that fits its data best, from the ones listed beside it.\nControls:\n${kinds}` },
    { role: 'user', content: `${schemaPrompt(pack, brief, profile, s)}\n\nColumns to choose from, with the controls that work on each:\n${columns}\n\nReply as JSON: {"filters": [{"column": name, "control": id}]}` },
  ], {
    name: 'filter_controls',
    schema: { type: 'object', additionalProperties: false, required: ['filters'], properties: { filters: { type: 'array', maxItems: 4, items: { type: 'object', additionalProperties: false, required: ['column', 'control'], properties: { column: { type: 'string', enum: offered.map((o) => o.column) }, control: { type: 'string', enum: CONTROL_IDS } } } } } },
  }, { purpose: 'Choose the filters of the dashboard' });
  const picked = new Map((reply.filters ?? []).map((f) => [f.column, f.control]));
  return [...picked].flatMap(([column, control]) => {
    const can = offered.find((o) => o.column === column)?.controls ?? [];
    return can.length ? [{ column, as: can.includes(control) ? control : can[0] }] : [];
  }).slice(0, 4);
}

/** What a model proposes for the suggested filters, unchecked. */
export interface PresetProposals { presets: Proposal[]; groupings: SavedGrouping[] }

/**
 * Suggested filters: named slices of two filters or more, from the schema, the spec (the Brief, its definitions and the
 * groupings) and what was asked, all in the prompt. It also proposes groupings for columns the spec doesn't group. What comes
 * back is unchecked: `checkProposals` and `checkGroupings` keep what holds up against the data. Values go only to a model
 * that may see them, and one that may not can't group them. Throws when the model fails: the spec does without.
 */
export async function proposePresets(s: LlmSettings, pack: DomainPack, brief: Brief, profile: DatasetProfile, ctx: SuggestionContext, facts: Facts): Promise<PresetProposals> {
  const seen = trustOf(s) === 'local' || s.shareValues, definitions = defined(ctx);
  const offered = ctx.columns.filter((c) => { const k = controlsFor(ctx.fields[c.name])[0]; return k && k !== 'search'; });
  const columns = offered.map((c) => {
    const type = ctx.fields[c.name].type, known = facts[c.name]?.values?.map((x) => x.v);
    return `- ${c.name}, called "${columnLabel(brief, c.name)}": ${type === 'time' ? 'min and max dates, or a range' : type === 'number' ? 'min and max, or range "high" or "low" (the top or bottom quarter)' : `keep${seen && known?.length ? `, from ${known.slice(0, VALUES_SEEN).map((v) => JSON.stringify(v)).join(', ')}` : ''}`}`;
  });
  const defs = definitions.map((d) => `- ${d.filter.column}: "${d.name}" means ${d.means} [${d.confirmed ? 'confirmed' : 'assumed'}]. Use it as {"column": "${d.filter.column}", "keep": ${JSON.stringify(d.filter.keep ?? [])}}.`);
  const spec = groupingsIn({ ...ctx, proposed: [] }, facts);
  const groups = spec.map((g) => `- ${g.column}, by ${g.name}: ${g.groups.map((x) => `"${x.name}"${seen ? ` (${x.keep.join(', ')})` : ''}`).join(', ')}. Use one as {"column": "${g.column}", "group": "${g.groups[0].name}"}.`);
  const open = seen ? offered.filter((c) => ctx.fields[c.name].type === 'category' && (facts[c.name]?.values?.length ?? 0) > 3 && !spec.some((g) => g.column === c.name)).map((c) => c.name) : [];
  const names = [...offered.map((c) => c.name), ...definitions.map((d) => d.filter.column)];
  const asked = (ctx.asked ?? []).slice(0, RECENT).map((q) => `- ${q.text}`);
  const reply = await chatJson<Partial<PresetProposals>>(s, [
    { role: 'system', content: `You suggest filters for a dashboard. Each suggestion is a slice of the data that someone who runs this business would want to look at in one click, such as one group of customers in the latest year, or orders that went wrong with a high amount. It combines two or three filters on different columns.
Rules:
- Use only the columns listed. Write values exactly as they are listed; if none are listed, use ranges and definitions.
- When a group from the spec covers what you mean, use the group by its name, not a list of values of your own.
- When a definition covers what you mean, use it, not a list of values of your own. A confirmed definition is the business's own word.
- For dates and amounts prefer "range": ${NAMED_RANGES.map((r) => `"${r}"`).join(', ')}.
- Name each in plain words, under 40 characters, with the names people use for the columns. A number in a name must be in its filters.
- Make them differ. Put the most useful first.${open.length ? `
Also propose groupings: for a column listed under "Not grouped yet", put its values in a few named groups that people in this field use, such as places by part of the country or statuses that need attention. Only when the values themselves make it clear; else an empty list. Each value goes in one group at most, written as listed. Say what the groups are in "name".` : ''}` },
    { role: 'user', content: `${schemaPrompt(pack, brief, profile, s)}\n\nColumns to filter by:\n${columns.join('\n')}${defs.length ? `\n\nDefinitions:\n${defs.join('\n')}` : ''}${groups.length ? `\n\nGroups in the spec:\n${groups.join('\n')}` : ''}${open.length ? `\n\nNot grouped yet: ${open.join(', ')}` : ''}${asked.length ? `\n\nAsked lately, the latest first:\n${asked.join('\n')}` : ''}\n\nReply as JSON: {"presets": [{"name": text, "filters": [{"column": name, "group": name or null, "keep": [values] or null, "min": text or null, "max": text or null, "range": one of the ranges or null}]}], "groupings": [{"column": name, "name": text, "groups": [{"name": text, "values": [values]}]}]}` },
  ], {
    name: 'filter_presets',
    schema: { type: 'object', additionalProperties: false, required: ['presets', 'groupings'], properties: { presets: { type: 'array', maxItems: 6, items: { type: 'object', additionalProperties: false, required: ['name', 'filters'], properties: {
      name: { type: 'string' },
      filters: { type: 'array', minItems: 2, maxItems: 3, items: { type: 'object', additionalProperties: false, required: ['column', 'group', 'keep', 'min', 'max', 'range'], properties: {
        column: { type: 'string', enum: names }, group: { anyOf: [{ type: 'string' }, { type: 'null' }] }, keep: { anyOf: [{ type: 'array', items: { type: 'string' } }, { type: 'null' }] },
        min: { anyOf: [{ type: 'string' }, { type: 'null' }] }, max: { anyOf: [{ type: 'string' }, { type: 'null' }] }, range: { anyOf: [{ type: 'string', enum: NAMED_RANGES }, { type: 'null' }] },
      } } },
    } } }, groupings: { type: 'array', maxItems: Math.max(1, Math.min(3, open.length)), items: { type: 'object', additionalProperties: false, required: ['column', 'name', 'groups'], properties: {
      column: { type: 'string', ...(open.length ? { enum: open } : {}) }, name: { type: 'string' },
      groups: { type: 'array', maxItems: 12, items: { type: 'object', additionalProperties: false, required: ['name', 'values'], properties: { name: { type: 'string' }, values: { type: 'array', items: { type: 'string' } } } } },
    } } } } },
  }, { purpose: 'Suggest filters' });
  return { presets: reply.presets ?? [], groupings: reply.groupings ?? [] };
}

/** How much each headline number should say. Throws when the model fails: they are all Compact then. */
export async function kpiDetails(s: LlmSettings, pack: DomainPack, brief: Brief): Promise<Record<string, KpiDetail>> {
  const kpis = pack.kpis(brief), measures = pack.measures(brief);
  const lines = kpis.map((k) => { const note = measures.find((m) => m.sql === k.sql)?.matures?.note; return `- ${k.id}: ${k.label}. ${k.means}${note ? ` ${note}` : ''}`; }).join('\n');
  const reply = await chatJson<{ numbers: { id: string; detail: KpiDetail }[] }>(s, [
    { role: 'system', content: `You set up the headline numbers on top of a dashboard, for someone who runs the business. For each, choose how much it says:\n${KPI_DETAILS.map((d) => `- ${d.id}: ${d.about}`).join('\n')}\nThe one or two they would act on, or could misread, say the most. Plain totals can say little. Don't make them all detailed.` },
    { role: 'user', content: `The numbers:\n${lines}\n\nReply as JSON: {"numbers": [{"id": id, "detail": choice}]}` },
  ], {
    name: 'kpi_details',
    schema: { type: 'object', additionalProperties: false, required: ['numbers'], properties: { numbers: { type: 'array', maxItems: kpis.length, items: { type: 'object', additionalProperties: false, required: ['id', 'detail'], properties: { id: { type: 'string', enum: kpis.map((k) => k.id) }, detail: { type: 'string', enum: KPI_DETAIL_IDS } } } } } },
  }, { purpose: 'Choose how much the headline numbers say' });
  return Object.fromEntries((reply.numbers ?? []).filter((n) => kpis.some((k) => k.id === n.id) && KPI_DETAIL_IDS.includes(n.detail)).map((n) => [n.id, n.detail]));
}

// ---------- Answer a question ----------

export interface AnswerPlan {
  kind: 'sql' | 'clarify';
  title: string;
  sql: string;
  chart: 'line' | 'bar' | 'table' | 'number';
  uses: string[];
  explanation: string;
  clarify_question: string;
  options: { label: string; question: string }[];
}

export function schemaPrompt(pack: DomainPack, brief: Brief, profile: DatasetProfile, s: LlmSettings): string {
  const fields = brief.order
    .map((id) => brief.fields[id])
    .map((f) => `- ${f.id} = ${optionLabel(f)} [${f.status}]`)
    .join('\n');
  return [
    `You can query one ${databaseName()} view, "${pack.viewName}". It has every column of the loaded file:`,
    describeForModel(profile, { trust: trustOf(s), shareValues: s.shareValues }).replace(`Table "${RAW_TABLE}"`, `View "${pack.viewName}"`),
    ...(pack.derivedColumns.length ? ['plus these columns computed from the Brief:', ...pack.derivedColumns.map((c) => `- ${c.name} (${c.type}): ${c.meaning}. Set by Brief field ${c.from.join(', ')}.`)] : []),
    '',
    ...(pack.promptNotes ? [pack.promptNotes, ''] : []),
    'Brief fields in effect:',
    fields,
  ].join('\n');
}

const answerSchema = (fieldIds: string[]) => ({
  name: 'answer_plan',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['kind', 'title', 'sql', 'chart', 'uses', 'explanation', 'clarify_question', 'options'],
    properties: {
      kind: { type: 'string', enum: ['sql', 'clarify'] },
      title: { type: 'string' },
      sql: { type: 'string' },
      chart: { type: 'string', enum: ['line', 'bar', 'table', 'number'] },
      uses: { type: 'array', items: { type: 'string', enum: fieldIds } },
      explanation: { type: 'string' },
      clarify_question: { type: 'string' },
      options: {
        type: 'array',
        items: { type: 'object', additionalProperties: false, required: ['label', 'question'], properties: { label: { type: 'string' }, question: { type: 'string' } } },
      },
    },
  },
});

const answerRules = (view: string) => `You answer questions about a dataset by writing one ${databaseName()} SELECT over the view "${view}".
Rules:
- Only SELECT from "${view}". Never read files or other tables.
- If the question could mean two things that give different numbers (for example "by month" could mean two different date columns), set kind to "clarify", ask one short question, and give 2 options, each with a fully rewritten question. Otherwise set kind to "sql".
- For trends, return a date or category in the first column and the number in the second, ordered by the first column.
- Show rates as percentages (multiply by 100) and round to 2 decimals.
${NO_FORECAST}
- "uses" lists the Brief fields the answer depends on.
- "explanation" is one plain sentence on how the number is worked out. Never say what the result is: the query hasn't run yet.
- Fill unused text fields with "" and unused arrays with [].`;

export async function planAnswer(s: LlmSettings, pack: DomainPack, brief: Brief, profile: DatasetProfile, question: string, opts: { noClarify?: boolean; previousError?: { sql: string; error: string }; run?: string; signal?: AbortSignal } = {}): Promise<AnswerPlan> {
  const messages: ChatMessage[] = [
    { role: 'system' as const, content: `${answerRules(pack.viewName)}\n\n${schemaPrompt(pack, brief, profile, s)}` },
    { role: 'user' as const, content: opts.noClarify ? `${question}\n(The meaning is settled: do not ask, write the SQL.)` : question },
  ];
  if (opts.previousError) {
    messages.push(
      { role: 'assistant' as const, content: JSON.stringify({ kind: 'sql', sql: opts.previousError.sql }) },
      { role: 'user' as const, content: `That SQL failed: ${opts.previousError.error}\nFix it and reply with the full JSON again.` },
    );
  }
  return chatJson<AnswerPlan>(s, messages, answerSchema(brief.order), { purpose: opts.previousError ? `Fix SQL: ${question}` : `Answer: ${question}`, run: opts.run, signal: opts.signal });
}
