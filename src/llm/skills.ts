// Skills: jobs that use a model. Each one is checked by Tools before anything is shown.
import { databaseName } from '../core/dialect';
import type { Brief, BriefField, DatasetProfile } from '../core/types';
import { describeForModel } from '../core/privacy';
import { optionLabel } from '../core/brief';
import { RAW_TABLE, type DomainPack } from '../core/pack';
import { chatJson, trustOf, type ChatMessage, type LlmSettings } from './client';

// ---------- Draft the Brief ----------

interface DraftReply {
  roles: Record<string, string | null>;
  reasons: Record<string, string>;
}

/**
 * The model maps columns to roles. Definitions then come from the Domain pack, as assumptions. `candidates` gives
 * each role's label and the columns offered in its drop-down; the model's pick is what the Brief uses.
 */
export async function draftBriefWithModel(s: LlmSettings, pack: DomainPack, profile: DatasetProfile, candidates: BriefField[]): Promise<BriefField[]> {
  const ROLES = pack.roles;
  const names = profile.columns.map((c) => c.name);
  const schema = {
    name: 'brief_draft',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['roles', 'reasons'],
      properties: {
        roles: {
          type: 'object', additionalProperties: false, required: ROLES.map((r) => r.id),
          properties: Object.fromEntries(ROLES.map((r) => [r.id, { anyOf: [{ type: 'string', enum: names }, { type: 'null' }] }])),
        },
        reasons: {
          type: 'object', additionalProperties: false, required: ROLES.map((r) => r.id),
          properties: Object.fromEntries(ROLES.map((r) => [r.id, { type: 'string' }])),
        },
      },
    },
  };
  const reply = await chatJson<DraftReply>(s, [
    {
      role: 'system',
      content: `You map the columns of a dataset to roles${pack.id === 'generic' ? '' : ` for the ${pack.label} Domain pack`}. Use only column names that exist. Use null when no column fits. Give a short reason (under 15 words) for each role, citing the evidence.`,
    },
    {
      role: 'user',
      content: `${describeForModel(profile, { trust: trustOf(s), shareValues: s.shareValues })}\n\nRoles:\n${ROLES.map((r) => `- ${r.id}: ${r.label} (${r.kind})`).join('\n')}\n\nReply as JSON: {"roles": {role: column|null}, "reasons": {role: text}}`,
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
    const options = field.options.some((o) => o.id === proposed) ? field.options : [...field.options, { id: proposed, label: proposed }];
    return { ...field, value: proposed, options, source: 'model' as const, reason: reason || field.reason };
  });
  const roles = Object.fromEntries(roleFields.map((f) => [f.id, f.value]));
  return [...roleFields, ...pack.definitionFields(roles, profile)];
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
- "uses" lists the Brief fields the answer depends on.
- "explanation" is one plain sentence on how the number is worked out.
- Fill unused text fields with "" and unused arrays with [].`;

export async function planAnswer(s: LlmSettings, pack: DomainPack, brief: Brief, profile: DatasetProfile, question: string, opts: { noClarify?: boolean; previousError?: { sql: string; error: string }; run?: string } = {}): Promise<AnswerPlan> {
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
  return chatJson<AnswerPlan>(s, messages, answerSchema(brief.order), { purpose: opts.previousError ? `Fix SQL: ${question}` : `Answer: ${question}`, run: opts.run });
}
