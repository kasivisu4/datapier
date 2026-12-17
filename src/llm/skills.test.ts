import { describe, expect, it, vi } from 'vitest';

const reply = vi.hoisted(() => ({ value: {} as unknown }));
vi.mock('./client', async (real) => ({ ...(await real<typeof import('./client')>()), chatJson: async () => reply.value }));

const { draftBriefWithModel } = await import('./skills');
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
