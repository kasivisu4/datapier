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
