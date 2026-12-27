import { describe, expect, it, vi } from 'vitest';

const reply = vi.hoisted(() => ({ value: {} as unknown, sent: '' }));
vi.mock('./client', async (real) => ({ ...(await real<typeof import('./client')>()), chatJson: async (_s: unknown, messages: { content: string }[]) => { reply.sent = messages.map((m) => m.content).join('\n'); return reply.value; } }));

const { draftBriefWithModel, proposePresets } = await import('./skills');
const { genericPack } = await import('../domain/generic');

const profile = { table: 'raw', fileName: 'm.csv', rows: 100, fingerprint: 'f', columns: [
  { name: 'Day', type: 'DATE', nullPct: 0, distinct: 90 }, { name: 'Amount', type: 'DOUBLE', nullPct: 0, distinct: 80 }, { name: 'Region', type: 'VARCHAR', nullPct: 0, distinct: 6 },
] };
const llm = { baseUrl: 'http://localhost:1234/v1', model: 'local', apiKey: '', shareValues: false };
const roles = genericPack.roles.map((r) => r.id);
const answer = (pick: (id: string) => string | null) => ({ roles: Object.fromEntries(roles.map((id) => [id, pick(id)])), reasons: Object.fromEntries(roles.map((id) => [id, `why ${id}`])) });

describe('The model drafts the Brief', () => {
  it('uses the column the model picks for each role, with its reason', async () => {
    reply.value = answer(() => 'Region');
    const fields = await draftBriefWithModel(llm, genericPack, profile, genericPack.draftFields(profile));
    for (const id of roles) {
      const f = fields.find((x) => x.id === id)!;
      expect(f).toMatchObject({ value: 'Region', source: 'model', reason: `why ${id}` });
    }
  });

  it('leaves a role open when the model says no column fits, instead of falling back to a column-name rule', async () => {
    reply.value = answer(() => null);
    const fields = await draftBriefWithModel(llm, genericPack, profile, genericPack.draftFields(profile));
    for (const id of roles) expect(fields.find((x) => x.id === id)).toMatchObject({ value: null, source: 'model' });
  });

  it('leaves a role open when the model names a column that does not exist', async () => {
    reply.value = answer(() => 'Nope');
    const fields = await draftBriefWithModel(llm, genericPack, profile, genericPack.draftFields(profile));
    const f = fields.find((x) => x.id === roles[0])!;
    expect(f.value).toBeNull();
    expect(f.reason).toContain('"Nope"');
  });

  it('keeps the drafted category when the model names a column that may say who someone is, and tells it which those are', async () => {
    const more = { ...profile, columns: [...profile.columns, { name: 'agent_email', type: 'VARCHAR', nullPct: 0, distinct: 6 }] };
    reply.value = answer((id) => (id === 'category' ? 'agent_email' : null));
    const fields = await draftBriefWithModel(llm, genericPack, more, genericPack.draftFields(more));
    expect(fields.find((x) => x.id === 'category')).toMatchObject({ value: 'Region', reason: expect.stringContaining('agent_email') });
    expect(reply.sent).toContain('none of them is a category or a measure: agent_email.');
  });
});

describe('The model picks the definitions', async () => {
  const { lendingPack } = await import('../domain/lending');
  const loans = { table: 'raw', fileName: 'loans.csv', rows: 1000, fingerprint: 'l', columns: [
    { name: 'loan_id', type: 'VARCHAR', nullPct: 0, distinct: 1000 }, { name: 'issue_date', type: 'DATE', nullPct: 0, distinct: 300, max: '2025-10-12' },
    { name: 'loan_amount', type: 'BIGINT', nullPct: 0, distinct: 400 }, { name: 'loan_status', type: 'VARCHAR', nullPct: 0, distinct: 5 },
    { name: 'days_past_due', type: 'BIGINT', nullPct: 0, distinct: 90 },
  ] };
  const lroles = lendingPack.roles.map((r) => r.id);
  const cols: Record<string, string | null> = { loan_id: 'loan_id', issue_date: 'issue_date', amount: 'loan_amount', status: 'loan_status', dpd: 'days_past_due' };
  const reasons = Object.fromEntries(lroles.map((id) => [id, 'r']));
  const draft = (definitions: Record<string, string>, roles = cols) => {
    reply.value = { roles: Object.fromEntries(lroles.map((id) => [id, roles[id] ?? null])), reasons, definitions, definition_reasons: Object.fromEntries(Object.keys(definitions).map((id) => [id, `because ${id}`])) };
    return draftBriefWithModel(llm, lendingPack, loans, lendingPack.draftFields(loans));
  };
  const field = (fields: Awaited<ReturnType<typeof draft>>, id: string) => fields.find((f) => f.id === id)!;

  it('uses each definition the model picks, with its reason, instead of the pack default', async () => {
    const fields = await draft({ default_def: 'dpd60', rate_basis: 'amount', cohort_date: 'issue_date', partial_month: 'include' });
    expect(field(fields, 'default_def')).toMatchObject({ value: 'dpd60', source: 'model', reason: 'because default_def' });
    expect(field(fields, 'rate_basis')).toMatchObject({ value: 'amount', source: 'model' });
    expect(field(fields, 'partial_month')).toMatchObject({ value: 'include', source: 'model' });
  });

  it('leaves a definition open when it needs a column the model left out', async () => {
    const fields = await draft({ default_def: 'dpd90', rate_basis: 'count', cohort_date: 'issue_date', partial_month: 'exclude' }, { ...cols, dpd: null });
    expect(field(fields, 'default_def').value).toBeNull();
    expect(field(fields, 'default_def').reason).toContain('"dpd90"');
    expect(field(fields, 'rate_basis').value).toBe('count');
  });

  it('leaves a definition open when the model gives no choice', async () => {
    const fields = await draft({ rate_basis: 'count' });
    expect(field(fields, 'default_def')).toMatchObject({ value: null, source: 'model' });
  });
});

describe('The model proposes filter presets', async () => {
  const { lendingPack } = await import('../domain/lending');
  const { semanticTypes } = await import('../core/semantic');
  const field = (id: string, kind: string, label: string, value: string, status: string, options: object[] = []) => ({ id, kind, label, value, status, options });
  const brief = { order: ['status', 'default_def'], version: 1, fields: {
    status: field('status', 'role', 'Loan status', 'loan_status', 'confirmed'),
    default_def: field('default_def', 'definition', 'What counts as a default', 'chargeoff', 'confirmed', [{ id: 'chargeoff', label: 'Charged off only' }]),
  } } as never;
  const data = { table: 'raw', fileName: 'loans.csv', rows: 1000, fingerprint: 'l', columns: [
    { name: 'issue_date', type: 'DATE', nullPct: 0, distinct: 300, min: '2023-01-01', max: '2025-10-12' }, { name: 'loan_status', type: 'VARCHAR', nullPct: 0, distinct: 5, top: [{ value: 'Current', n: 5 }] },
  ] };
  const ctx = { brief, columns: data.columns, rows: 1000, fields: semanticTypes(data, lendingPack.derivedColumns, brief), definitions: lendingPack.slices!(brief), asked: [{ text: 'How is 2025 going?' }] };
  const facts = { loan_status: { values: [{ v: 'Secret status', n: 3 }] } };
  it('from the schema, the Brief and the questions in its prompt', async () => {
    reply.value = { presets: [{ name: 'x', filters: [] }] };
    expect(await proposePresets(llm, lendingPack, brief, data, ctx, facts)).toEqual({ presets: [{ name: 'x', filters: [] }], groupings: [] });
    for (const part of ['issue_date', 'called "Loan status"', '"Secret status"', '"Defaulted loans" means Charged off only [confirmed]', 'How is 2025 going?']) expect(reply.sent).toContain(part);
  });
  it('with the spec’s groups to use by name, and a request to group what it doesn’t', async () => {
    const seen = { loan_status: { values: ['Current', 'Charged Off', 'Late (31-60 days)', 'Fully Paid'].map((v) => ({ v, n: 1 })) } };
    await proposePresets(llm, lendingPack, brief, data, { ...ctx, groupings: lendingPack.groupings }, seen);
    expect(reply.sent).toContain('loan_status, by Trouble: "Charged-off" (Charged Off), "Late" (Late (31-60 days))');
    expect(reply.sent).not.toContain('Not grouped yet');
    reply.value = { presets: [], groupings: [{ column: 'loan_status', name: 'State', groups: [] }] };
    expect((await proposePresets(llm, lendingPack, brief, data, ctx, seen)).groupings).toHaveLength(1);
    expect(reply.sent).toContain('Not grouped yet: loan_status');
    // A model that may not see values is told the names of the groups, and can't group anything itself.
    await proposePresets({ ...llm, baseUrl: 'https://api.example.com/v1' }, lendingPack, brief, data, { ...ctx, groupings: lendingPack.groupings }, seen);
    expect(reply.sent).toContain('"Late"');
    for (const x of ['Charged Off', '31-60', 'Not grouped yet']) expect(reply.sent).not.toContain(x);
  });
  it('without showing a cloud model any value', async () => {
    await proposePresets({ ...llm, baseUrl: 'https://api.example.com/v1' }, lendingPack, brief, data, ctx, facts);
    for (const value of ['Secret status', '"Current"', '2023-01-01']) expect(reply.sent).not.toContain(value);
  });
});
