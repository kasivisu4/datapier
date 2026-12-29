// What every version of the stores must do, whatever it keeps things in. Each one's own test file calls this.
import { describe, expect, it } from 'vitest';
import type { FoundFlag } from './flags';
import type { ProductMetadata } from './metadata';
import { PIPELINE_COMPILER, type Pipeline } from './pipeline';
import type { NewDataset } from './registry';
import type { Role } from './roles';
import { makeReview, readSql, type Submission } from './reviewArtifact';
import { isReturned, isReworked, sha256, type Ask, type DraftAt, type Person, type ProductContent, type StoreProblem, type Stores } from './stores';

export interface StoresUnderTest {
  /** The stores as this person sees them, who has an account from then on. */
  as(person: Person & { email?: string }): Stores;
  /** Changes the bytes of a file where they are kept. */
  damage(workspaceId: string, sha256: string): void | Promise<void>;
}

/** One ID for each name used in a test: real ones are UUIDs. */
const ids = new Map<string, string>();
const uuid = (who: string) => { if (!ids.has(who)) ids.set(who, crypto.randomUUID()); return ids.get(who)!; };
const person = (who: string): Person => ({ userId: uuid(who), name: `${who} name` });
const mail = (who: string) => `${who}@example.com`;
let asked = 0;
const ask = (by?: Ask['by']): Ask => ({ requestId: `r${++asked}`, ...(by ? { by } : {}) });
const bytes = (words: string) => new TextEncoder().encode(words);

const question = (id: string, title = 'Rows') => ({ id, datasetId: 'main', question: 'How many?', title, explanation: 'All rows.', chart: { mark: 'number' as const, y: { measure: 'rows' } } });
const doc = (change: (m: ProductMetadata) => void = () => {}): ProductMetadata => {
  const m: ProductMetadata = {
    v: 1, made: { format: 1, compiler: 1, pack: { id: 'generic', version: 1 } },
    datasets: [{ id: 'main', name: 'orders.csv', columns: [{ name: 'region', type: 'VARCHAR' }] }],
    brief: [{ id: 'category', value: 'region', confirmed: true, by: 'user' }],
    layout: { header: { title: 'Orders' }, tiles: [
      { id: 'c1', source: { kind: 'chart' }, patch: { mark: 'bar', x: { field: 'region' }, y: { measure: 'rows' } }, takeaway: { text: 'The north leads.' }, datasetId: 'main' },
      { id: 't1', source: { kind: 'text', text: 'Some words.', style: 'plain' }, patch: {} },
    ] },
    questions: [question('q1')],
  };
  change(m);
  return m;
};

/** What the app sends when someone submits this draft. */
export const review = ({ metadata, snapshots }: Pick<ProductContent, 'metadata' | 'snapshots'>, releaseNote?: string, flags: FoundFlag[] = []): Submission => ({
  ...makeReview({
    metadata, sha256: snapshots[0].sha256, rows: 1, nullPct: {}, assumed: [], checks: [], otherRows: new Set(), readAgain: new Set(), titleOf: (x) => x.id, labelOf: (id) => id,
    leftOut: [{ name: 'email', personal: true }], views: [{ id: 'data', sql: 'SELECT * FROM "raw"' }],
    parts: [...metadata.layout.tiles.filter((x) => x.datasetId).map((x) => ({ kind: 'chart' as const, id: x.id, title: x.id, sql: 'SELECT "region", count(*) FROM "data" GROUP BY 1', works: true })), ...metadata.questions.map((q) => ({ kind: 'question' as const, id: q.id, title: q.question, sql: 'SELECT count(*) FROM "data"', works: true }))],
  }), flags, ...(releaseNote === undefined ? {} : { releaseNote }),
});

const fails = async (doing: Promise<unknown>, problem: StoreProblem) => {
  const error = await doing.then(() => null, (e: unknown) => e);
  expect(error, `expected it to be ${problem}`).toMatchObject({ problem });
};

/** One workspace with someone in each role, two analysts, and someone who isn't in it. */
async function team(make: () => StoresUnderTest | Promise<StoresUnderTest>) {
  const cloud = await make(), id = crypto.randomUUID().slice(0, 8);
  const to = (who: string) => cloud.as({ ...person(`${who}-${id}`), email: mail(`${who}-${id}`) });
  const [owner, engineer, analyst, other, viewer, outsider] = ['owner', 'engineer', 'analyst', 'other', 'viewer', 'outsider'].map(to);
  const ws = (await owner.metadata.createWorkspace(ask(), 'Sales team')).id;
  const add = async (who: string, role: Role) => { const { id: invite } = await owner.metadata.invite(ask(), ws, { email: mail(`${who}-${id}`), role }); await to(who).metadata.join(ask(), invite); };
  await add('engineer', 'engineer'); await add('analyst', 'analyst'); await add('other', 'analyst'); await add('viewer', 'viewer');

  const content = async (metadata = doc(), data = 'region\nnorth', by: Stores = analyst): Promise<ProductContent> => {
    const file = await by.snapshots.save(ws, bytes(data));
    return { metadata, snapshots: [{ datasetId: 'main', ...file }] };
  };
  const draft = async (given?: ProductContent, by = analyst, productId?: string) => by.metadata.createDraft(ask(), ws, given ?? await content(), productId);
  const submit = async (at: DraftAt, by = analyst, note?: string) => by.metadata.submitForReview(ask(), at, review(await by.metadata.getDraft(at.productId), note));
  /** Submitted by who made it, checked and published. */
  const publish = async (at: DraftAt, by = engineer) => { const d = await engineer.metadata.getDraft(at.productId); if (!d.submitted) await submit(at, cloud.as(d.author)); await by.metadata.recordReview(ask(), at, { kind: 'question', item: 'q1' }, true); return by.metadata.publish(ask(), at); };
  const events = () => owner.metadata.auditLog(ws);
  return { cloud, ws, to, mail: (who: string) => mail(`${who}-${id}`), userId: (who: string) => uuid(`${who}-${id}`), whom: (who: string) => person(`${who}-${id}`), owner, engineer, analyst, other, viewer, outsider, content, draft, submit, publish, events };
}

export function storesContract(name: string, make: () => StoresUnderTest | Promise<StoresUnderTest>) {
  describe(`${name}: who may do what`, () => {
    it('a viewer reads what is published, and can\'t read or list a draft, or its data', async () => {
      const t = await team(make), given = await t.content(), at = await t.draft(given), file = given.snapshots[0].sha256;
      await fails(t.viewer.metadata.getDraft(at.productId), 'missing');
      await fails(t.viewer.snapshots.open(t.ws, file), 'missing');
      expect(await t.viewer.metadata.listProducts(t.ws)).toEqual([]);
      await fails(t.viewer.metadata.getPublished(at.productId), 'missing');
      await t.publish(at);
      expect((await t.viewer.metadata.getPublished(at.productId)).metadata).toEqual(given.metadata);
      expect(await t.viewer.snapshots.open(t.ws, file)).toEqual(bytes('region\nnorth'));
    });
    it('a viewer can\'t promote or upload', async () => {
      const t = await team(make);
      await fails(t.viewer.snapshots.save(t.ws, bytes('x')), 'refused');
      await fails(t.viewer.metadata.createDraft(ask(), t.ws, await t.content()), 'refused');
    });
    it('an analyst can\'t publish or check, even their own draft', async () => {
      const t = await team(make), at = await t.draft();
      await fails(t.analyst.metadata.recordReview(ask(), at, { kind: 'question', item: 'q1' }, true), 'refused');
      await fails(t.analyst.metadata.publish(ask(), at), 'refused');
      expect((await t.analyst.metadata.getDraft(at.productId)).reviews).toEqual([]);
    });
    it('an analyst can\'t see, change or delete another\'s draft', async () => {
      const t = await team(make), given = await t.content(), at = await t.draft(given);
      expect(await t.other.metadata.listProducts(t.ws)).toEqual([]);
      await fails(t.other.metadata.getDraft(at.productId), 'missing');
      await fails(t.other.metadata.saveDraft(ask(), at, given), 'missing');
      await fails(t.other.metadata.deleteDraft(ask(), at), 'missing');
      await fails(t.other.snapshots.open(t.ws, given.snapshots[0].sha256), 'missing');
      await fails(t.draft(given, t.other, at.productId), 'missing');
    });
    it('an engineer reads and publishes any draft, and leaves deleting it and the Owner\'s controls alone', async () => {
      const t = await team(make), at = await t.draft();
      expect((await t.engineer.metadata.getDraft(at.productId)).author.userId).toBe(t.userId('analyst'));
      await fails(t.engineer.metadata.deleteDraft(ask(), at), 'refused');
      await t.publish(at);
      const m = t.engineer.metadata;
      await fails(m.withdraw(ask(), at.productId, 1), 'refused');
      await fails(m.purge(ask(), at.productId, 1), 'refused');
      await fails(m.setPublic(ask(), at.productId, true), 'refused');
      await fails(m.invite(ask(), t.ws, { email: t.mail('new'), role: 'viewer' }), 'refused');
      await fails(m.listInvites(t.ws), 'refused');
      await fails(m.cancelInvite(ask(), t.ws, uuid('any')), 'refused');
      await fails(m.setRole(ask(), t.ws, t.userId('viewer'), 'owner'), 'refused');
      await fails(m.listMembers(t.ws), 'refused');
      await fails(m.auditLog(t.ws), 'refused');
      await fails(m.deleteWorkspace(ask(), t.ws), 'refused');
    });
    it('an agent can\'t promote, publish or manage people, whoever it works for', async () => {
      const t = await team(make), given = await t.content(), at = await t.draft(given), m = t.owner.metadata, by = () => ask('agent');
      await fails(m.createDraft(by(), t.ws, given), 'refused');
      await fails(m.recordReview(by(), at, { kind: 'question', item: 'q1' }, true), 'refused');
      await fails(m.publish(by(), at), 'refused');
      await fails(m.invite(by(), t.ws, { email: t.mail('new'), role: 'viewer' }), 'refused');
      await fails(t.outsider.metadata.join(by(), (await m.invite(ask(), t.ws, { email: t.mail('outsider'), role: 'viewer' })).id), 'refused');
      await fails(m.removeMember(by(), t.ws, t.userId('viewer')), 'refused');
      await fails(m.removeMember(by(), t.ws, t.userId('owner')), 'refused');
      await fails(m.deleteWorkspace(by(), t.ws), 'refused');
      await fails(m.createWorkspace(by(), 'Another'), 'refused');
    });
    it('an outsider finds nothing, and isn\'t told what is there', async () => {
      const t = await team(make), given = await t.content(), at = await t.draft(given);
      await t.publish(at);
      const { metadata: m, snapshots } = t.outsider;
      expect(await m.listWorkspaces()).toEqual([]);
      const tries = [
        () => m.listProducts(t.ws),
        () => m.listMembers(t.ws),
        () => m.auditLog(t.ws),
        () => m.invite(ask(), t.ws, { email: t.mail('outsider'), role: 'owner' }),
        () => m.listInvites(t.ws),
        () => m.getPublished(at.productId),
        () => m.getDraft(at.productId),
        () => m.withdraw(ask(), at.productId, 1),
        () => m.createDraft(ask(), t.ws, given),
        () => m.deleteWorkspace(ask(), t.ws),
        () => snapshots.open(t.ws, given.snapshots[0].sha256),
        () => snapshots.save(t.ws, bytes('x')),
        () => snapshots.delete(t.ws, given.snapshots[0].sha256),
      ];
      for (const doing of tries) await fails(doing(), 'missing');
    });
    it('someone removed is refused at once, by stores they already had', async () => {
      const t = await team(make), given = await t.content(), at = await t.draft(given);
      await t.publish(at);
      await t.owner.metadata.removeMember(ask(), t.ws, t.userId('viewer'));
      await t.owner.metadata.removeMember(ask(), t.ws, t.userId('engineer'));
      await fails(t.viewer.metadata.getPublished(at.productId), 'missing');
      await fails(t.viewer.snapshots.open(t.ws, given.snapshots[0].sha256), 'missing');
      await fails(t.engineer.metadata.listProducts(t.ws), 'missing');
      await fails(t.engineer.snapshots.save(t.ws, bytes('x')), 'missing');
    });
    it('a lower role counts at once', async () => {
      const t = await team(make), at = await t.draft();
      await t.owner.metadata.setRole(ask(), t.ws, t.userId('engineer'), 'viewer');
      await t.owner.metadata.setRole(ask(), t.ws, t.userId('analyst'), 'viewer');
      await fails(t.engineer.metadata.publish(ask(), at), 'missing');
      await fails(t.analyst.metadata.getDraft(at.productId), 'missing');
    });
  });

  describe(`${name}: people`, () => {
    it('the last Owner can\'t leave, be removed or get a lower role', async () => {
      const t = await team(make), me = t.userId('owner'), m = t.owner.metadata;
      await fails(m.removeMember(ask(), t.ws, me), 'refused');
      await fails(m.setRole(ask(), t.ws, me, 'engineer'), 'refused');
      await m.setRole(ask(), t.ws, t.userId('engineer'), 'owner');
      await m.setRole(ask(), t.ws, me, 'viewer');
      await fails(t.engineer.metadata.removeMember(ask(), t.ws, t.userId('engineer')), 'refused');
      expect(await m.listWorkspaces()).toEqual([{ id: t.ws, name: 'Sales team', role: 'viewer', fourEyes: false }]);
    });
    it('join when they are invited by their address, under their own name', async () => {
      const t = await team(make), m = t.owner.metadata, out = t.outsider.metadata;
      const { id } = await m.invite(ask(), t.ws, { email: `  ${t.mail('outsider').toUpperCase()} `, role: 'analyst' });
      expect(await m.listInvites(t.ws)).toEqual([{ id, email: t.mail('outsider'), role: 'analyst' }]);
      expect(await out.myInvites()).toEqual([{ id, workspace: 'Sales team', role: 'analyst', from: t.whom('owner').name }]);
      await fails(out.listProducts(t.ws), 'missing');
      expect(await out.join(ask(), id)).toEqual({ id: t.ws });
      expect((await m.listMembers(t.ws)).find((x) => x.userId === t.userId('outsider'))).toEqual({ ...t.whom('outsider'), role: 'analyst' });
      expect((await t.events()).at(-1)).toMatchObject({ action: 'member.add', actor: { id: t.userId('outsider') }, roleAtTime: null, details: { role: 'analyst', invite: id } });
      expect([await out.myInvites(), await m.listInvites(t.ws)]).toEqual([[], []]);
      await fails(out.join(ask(), id), 'missing');
    });
    it('can\'t join with an invitation to someone else, one that was cancelled, or without a confirmed address', async () => {
      const t = await team(make), m = t.owner.metadata, { id } = await m.invite(ask(), t.ws, { email: t.mail('outsider'), role: 'owner' });
      const other = t.to('stranger').metadata, nobody = t.cloud.as(person(`plain-${t.ws}`)).metadata;
      for (const who of [other, nobody]) { expect(await who.myInvites()).toEqual([]); await fails(who.join(ask(), id), 'missing'); }
      await m.cancelInvite(ask(), t.ws, id);
      await fails(t.outsider.metadata.join(ask(), id), 'missing');
      await fails(m.cancelInvite(ask(), t.ws, id), 'missing');
      expect((await t.events()).slice(-2).map((e) => [e.action, e.target.kind])).toEqual([['member.invite', 'invite'], ['member.uninvite', 'invite']]);
    });
    it('aren\'t asked to a workspace that was deleted', async () => {
      const t = await team(make), { id } = await t.owner.metadata.invite(ask(), t.ws, { email: t.mail('outsider'), role: 'viewer' });
      await t.owner.metadata.deleteWorkspace(ask(), t.ws);
      expect(await t.outsider.metadata.myInvites()).toEqual([]);
      await fails(t.outsider.metadata.join(ask(), id), 'missing');
    });
    it('anyone else may leave, and nobody is invited twice, or with a role or an address that isn\'t one', async () => {
      const t = await team(make);
      await t.viewer.metadata.removeMember(ask(), t.ws, t.userId('viewer'));
      expect((await t.owner.metadata.listMembers(t.ws)).map((x) => x.userId)).not.toContain(t.userId('viewer'));
      expect((await t.events()).at(-1)).toMatchObject({ action: 'member.remove', roleAtTime: 'viewer', details: { left: true } });
      await fails(t.owner.metadata.invite(ask(), t.ws, { email: t.mail('analyst'), role: 'viewer' }), 'conflict');
      await t.owner.metadata.invite(ask(), t.ws, { email: t.mail('new'), role: 'viewer' });
      await fails(t.owner.metadata.invite(ask(), t.ws, { email: t.mail('new'), role: 'owner' }), 'conflict');
      for (const email of ['', 'nobody', 'a b@example.com', `${'x'.repeat(250)}@example.com`]) await fails(t.owner.metadata.invite(ask(), t.ws, { email, role: 'viewer' }), 'invalid');
      await fails(t.owner.metadata.invite(ask(), t.ws, { email: t.mail('newer'), role: 'admin' as never }), 'invalid');
      await fails(t.owner.metadata.setRole(ask(), t.ws, uuid('nobody'), 'viewer'), 'missing');
    });
  });

  describe(`${name}: saved work`, () => {
    it('comes back to the person who saved it, the last one only, and nobody else sees it', async () => {
      const t = await team(make), m = t.viewer.metadata;
      expect(await m.getWork(t.ws)).toBeNull();
      await m.saveWork(ask(), t.ws, doc());
      const second = doc((d) => { d.layout.header = { title: 'Second' }; }), { savedAt } = await m.saveWork(ask(), t.ws, second);
      expect(await m.getWork(t.ws)).toEqual({ metadata: second, savedAt });
      expect(await t.owner.metadata.getWork(t.ws)).toBeNull();
      expect(await t.owner.metadata.listProducts(t.ws)).toEqual([]);
      expect((await t.events()).at(-1)).toMatchObject({ action: 'work.save', actor: { id: t.userId('viewer') }, details: { charts: 1, questions: 1, columns: 1 } });
      await m.deleteWork(ask(), t.ws);
      await m.deleteWork(ask(), t.ws);
      expect(await m.getWork(t.ws)).toBeNull();
      expect((await t.events()).filter((e) => e.action === 'work.delete')).toHaveLength(1);
    });
    it('holds only what the schema lists, is refused to an outsider, and goes with the person', async () => {
      const t = await team(make), m = t.viewer.metadata, rows = { ...doc(), rows: [[1]] };
      await fails(m.saveWork(ask(), t.ws, rows), 'invalid');
      await fails(t.outsider.metadata.saveWork(ask(), t.ws, doc()), 'missing');
      await fails(t.outsider.metadata.getWork(t.ws), 'missing');
      await m.saveWork(ask(), t.ws, doc());
      await m.removeMember(ask(), t.ws, t.userId('viewer'));
      await fails(m.getWork(t.ws), 'missing');
      const { id } = await t.owner.metadata.invite(ask(), t.ws, { email: t.mail('viewer'), role: 'viewer' });
      await m.join(ask(), id);
      expect(await m.getWork(t.ws)).toBeNull();
    });
  });

  describe(`${name}: drafts`, () => {
    it('a save is refused if someone else changed the draft first, and changes nothing', async () => {
      const t = await team(make), at = await t.draft();
      const theirs = doc((m) => { m.layout.header = { title: 'Theirs' }; });
      const now = await t.engineer.metadata.saveDraft(ask(), at, await t.content(theirs));
      expect(now.revision).toBe(at.revision + 1);
      const before = await t.events();
      await fails(t.analyst.metadata.saveDraft(ask(), at, await t.content(doc((m) => { m.layout.header = { title: 'Mine' }; }))), 'conflict');
      await fails(t.engineer.metadata.publish(ask(), at), 'conflict');
      await fails(t.analyst.metadata.submitForReview(ask(), at, review(await t.content(theirs))), 'conflict');
      await fails(t.analyst.metadata.deleteDraft(ask(), at), 'conflict');
      expect((await t.analyst.metadata.getDraft(at.productId)).metadata).toEqual(theirs);
      expect(await t.events()).toEqual(before);
    });
    it('of two saves at the same moment, one wins', async () => {
      const t = await team(make), at = await t.draft(), given = await t.content();
      const done = await Promise.allSettled([t.analyst.metadata.saveDraft(ask(), at, given), t.engineer.metadata.saveDraft(ask(), at, given)]);
      expect(done.map((d) => d.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect((await t.events()).filter((e) => e.action === 'draft.save')).toHaveLength(1);
    });
    it('hold only what the schema lists, with every file uploaded', async () => {
      const t = await team(make), given = await t.content(), at = await t.draft(given), m = t.analyst.metadata;
      const rows = structuredClone(given); (rows.metadata as never as { rows: unknown }).rows = [[1]];
      await fails(m.createDraft(ask(), t.ws, rows), 'invalid');
      await fails(m.saveDraft(ask(), at, rows), 'invalid');
      await fails(m.saveDraft(ask(), at, { ...given, snapshots: [] }), 'invalid');
      await fails(m.saveDraft(ask(), at, { ...given, snapshots: [{ datasetId: 'main', sha256: await sha256(bytes('never sent')), bytes: 1 }] }), 'missing');
      await m.saveDraft(ask(), at, { ...given, snapshots: [{ ...given.snapshots[0], bytes: 999_999 }] });
      expect((await m.getDraft(at.productId)).snapshots[0].bytes).toBe(given.snapshots[0].bytes);
    });
    it('are submitted once', async () => {
      const t = await team(make), at = await t.draft();
      await t.submit(at);
      expect((await t.engineer.metadata.listProducts(t.ws))[0].draft).toMatchObject({ submitted: true, returned: false, version: 1 });
      await fails(t.submit(at), 'conflict');
    });
    it('deleted, are gone with their data, and any draft can be by an Owner', async () => {
      const t = await team(make), given = await t.content(), at = await t.draft(given), file = given.snapshots[0].sha256;
      await t.owner.metadata.deleteDraft(ask(), at);
      await fails(t.analyst.metadata.getDraft(at.productId), 'missing');
      await fails(t.analyst.snapshots.open(t.ws, file), 'missing');
      expect(await t.owner.metadata.listProducts(t.ws)).toEqual([]);
      await fails(t.draft(given), 'missing');
      expect((await t.events()).at(-1)).toMatchObject({ action: 'draft.delete', details: { files: 1 } });
    });
    it('lose the checks of what changed, and keep the others', async () => {
      const t = await team(make), at = await t.draft(), m = t.engineer.metadata;
      const check = (a: DraftAt, kind: 'question' | 'text' | 'definition', item: string, ok = true) => m.recordReview(ask(), a, { kind, item }, ok);
      const held = async () => (await m.getDraft(at.productId)).reviews.map((r) => r.item).sort();
      await check(at, 'question', 'q1'); await check(at, 'text', 't1'); await check(at, 'text', 'c1'); await check(at, 'definition', 'category');
      await fails(check(at, 'question', 'q9'), 'missing');
      const words = doc((d) => { d.layout.tiles[1].source = { kind: 'text', text: 'Other words.', style: 'plain' }; });
      let now = await m.saveDraft(ask(), at, await t.content(words));
      expect(await held()).toEqual(['c1', 'category', 'q1']);
      // New data: every number may be another one.
      now = await m.saveDraft(ask(), now, await t.content(words, 'region\nsouth'));
      expect(await held()).toEqual([]);
      await check(now, 'question', 'q1'); await check(now, 'question', 'q1');
      expect(await held()).toEqual(['q1']);
      await check(now, 'question', 'q1', false);
      expect(await held()).toEqual([]);
    });
  });

  describe(`${name}: where the data came from`, () => {
    const from = { address: 'https://db.example.com', query: 'SELECT region FROM orders', notes: 'Ask Ana about March' };
    it('is read by who may read a draft of it, before and after it is published, and by nobody else', async () => {
      const t = await team(make), at = await t.draft({ ...await t.content(), origin: from });
      for (const who of [t.analyst, t.engineer, t.owner]) expect((await who.metadata.getDraft(at.productId)).origin).toEqual(from);
      await t.publish(at);
      for (const who of [t.analyst, t.engineer]) expect((await who.metadata.getPublished(at.productId)).origin).toEqual(from);
      for (const who of [t.viewer, t.other]) expect(await who.metadata.getPublished(at.productId)).not.toHaveProperty('origin');
      expect(JSON.stringify(await t.events())).not.toMatch(/example|SELECT/);
    });
    it('stays when a save says nothing of it, and changes with one that does', async () => {
      const t = await team(make), given = await t.content(), at = await t.draft({ ...given, origin: from });
      const next = await t.analyst.metadata.saveDraft(ask(), at, given);
      expect((await t.analyst.metadata.getDraft(at.productId)).origin).toEqual(from);
      await t.analyst.metadata.saveDraft(ask(), next, { ...given, origin: { query: 'SELECT 2' } });
      expect((await t.analyst.metadata.getDraft(at.productId)).origin).toEqual({ query: 'SELECT 2' });
    });
    it('keeps the names of the columns that were left out, for the same people, and nothing else about them', async () => {
      const t = await team(make), given = await t.content(), leftOut = [{ name: 'email', personal: true as const }, { name: 'note' }], at = await t.draft({ ...given, origin: { leftOut } });
      expect((await t.engineer.metadata.getDraft(at.productId)).origin).toEqual({ leftOut });
      await t.publish(at);
      expect(await t.viewer.metadata.getPublished(at.productId)).not.toHaveProperty('origin');
      for (const more of [{ type: 'VARCHAR' }, { top: ['x'] }, { personal: false }]) await fails(t.draft({ ...given, origin: { leftOut: [{ name: 'a', ...more }] } as never }), 'invalid');
    });
    it('is refused with a password or a key in its address, and then nothing is saved', async () => {
      const t = await team(make), given = await t.content();
      for (const address of ['https://me:secret@db.example.com', 'https://files.example.com/a.csv?key=1', 'https://files.example.com/a.csv#x']) await fails(t.draft({ ...given, origin: { address } }), 'invalid');
      await fails(t.draft({ ...given, origin: { rows: [1] } as never }), 'invalid');
      expect(await t.analyst.metadata.listProducts(t.ws)).toEqual([]);
    });
  });

  describe(`${name}: connections`, () => {
    const server = { name: 'Orders', url: 'https://db.example.com:8443' };
    it('are listed by an engineer, for everyone in the workspace', async () => {
      const t = await team(make);
      await fails(t.analyst.metadata.addConnection(ask(), t.ws, server), 'refused');
      await fails(t.engineer.metadata.addConnection(ask('agent'), t.ws, server), 'refused');
      const { id } = await t.engineer.metadata.addConnection(ask(), t.ws, server);
      expect(await t.viewer.metadata.listConnections(t.ws)).toEqual([{ id, ...server }]);
      await fails(t.outsider.metadata.listConnections(t.ws), 'missing');
      await fails(t.engineer.metadata.addConnection(ask(), t.ws, server), 'conflict');
      await fails(t.analyst.metadata.removeConnection(ask(), t.ws, id), 'refused');
      await t.engineer.metadata.removeConnection(ask(), t.ws, id);
      expect(await t.viewer.metadata.listConnections(t.ws)).toEqual([]);
      expect((await t.events()).slice(-2).map((e) => [e.action, e.target, e.details])).toEqual([['connection.add', { kind: 'connection', id }, {}], ['connection.remove', { kind: 'connection', id }, {}]]);
    });
    it('hold only where the server is', async () => {
      const t = await team(make);
      for (const url of ['db.example.com', 'https://me:secret@db.example.com', 'https://db.example.com/?password=x', 'https://db.example.com/path', 'ftp://db.example.com', '']) await fails(t.engineer.metadata.addConnection(ask(), t.ws, { name: 'x', url }), 'invalid');
      await fails(t.engineer.metadata.addConnection(ask(), t.ws, { ...server, name: ' ' }), 'invalid');
      expect(await t.engineer.metadata.listConnections(t.ws)).toEqual([]);
    });
  });

  describe(`${name}: maker and checker`, () => {
    it('a draft is submitted before it is published, with a review of exactly what it holds', async () => {
      const t = await team(make), at = await t.draft(), m = t.engineer.metadata;
      await m.recordReview(ask(), at, { kind: 'question', item: 'q1' }, true);
      await fails(m.publish(ask(), at), 'invalid');
      const d = await t.analyst.metadata.getDraft(at.productId), good = review(d), change = (f: (a: any) => void) => { const s = structuredClone(good); f(s.artifact); return s; };
      for (const wrong of [
        change((a) => { a.data.sha256 = 'a'.repeat(64); }), change((a) => { a.columns = []; }), change((a) => { a.columns[0].personal = true; }), change((a) => { a.columns[0].top = ['north']; }), change((a) => { a.columns[0].nullPct = 4; }),
        change((a) => { a.specs.pop(); }), change((a) => { a.rows = [[1]]; }), change((a) => { a.preflight[0].result = 'fine'; }),
        { ...good, sql: 'SELECT 1' }, { ...good, sql: '[{"kind":"chart","id":"nope","sql":"SELECT 1"}]' }, { ...good, releaseNote: 'x'.repeat(2001) },
      ]) await fails(t.analyst.metadata.submitForReview(ask(), at, wrong), 'invalid');
      await fails(t.viewer.metadata.submitForReview(ask(), at, good), 'missing');
      await fails(t.owner.metadata.submitForReview(ask('agent'), at, good), 'refused');
      expect((await t.analyst.metadata.getReview(at.productId, 1)).artifact).toBeNull();
      await t.analyst.metadata.submitForReview(ask(), at, { ...good, releaseNote: '  Now by region. ' });
      const got = await m.getReview(at.productId, 1);
      expect(got).toEqual({ artifact: good.artifact, sql: readSql(good.sql), sqlSha256: await sha256(bytes(good.sql)), signOff: null });
      expect(await m.getDraft(at.productId)).toMatchObject({ submitted: true, submission: { by: t.whom('analyst'), releaseNote: 'Now by region.' } });
      expect((await t.events()).at(-1)).toMatchObject({ action: 'draft.submit', details: { revision: 1, releaseNote: true, errors: 0, warnings: 0 } });
      expect(await m.publish(ask(), at)).toEqual({ version: 1 });
    });
    it('a checker asks for changes with a note, which the maker reads, and it is submitted again', async () => {
      const t = await team(make), at = await t.draft(), id = at.productId, m = t.engineer.metadata;
      await fails(m.requestChanges(ask(), at, 'Not yet submitted'), 'conflict');
      await t.submit(at, t.analyst, 'First');
      await fails(t.analyst.metadata.requestChanges(ask(), at, 'My own'), 'refused');
      await fails(m.requestChanges(ask('agent'), at, 'x'), 'refused');
      await fails(m.requestChanges(ask(), at, '  '), 'invalid');
      await fails(m.requestChanges(ask(), at, 'x'.repeat(2001)), 'invalid');
      await m.requestChanges(ask(), at, ' The average is of shipped orders only. ');
      expect(await t.analyst.metadata.getDraft(id)).toMatchObject({ submitted: false, submission: { releaseNote: 'First' }, changes: { by: t.whom('engineer'), note: 'The average is of shipped orders only.' } });
      expect((await t.analyst.metadata.listProducts(t.ws))[0].draft).toMatchObject({ submitted: false, returned: true });
      expect(await m.getReview(id, 1)).toEqual({ artifact: null, sql: null, sqlSha256: null, signOff: null });
      await m.recordReview(ask(), at, { kind: 'question', item: 'q1' }, true);
      await fails(m.publish(ask(), at), 'invalid');
      expect((await t.events()).filter((e) => e.action === 'draft.return')).toMatchObject([{ details: { revision: 1 } }]);
      expect(JSON.stringify(await t.events())).not.toMatch(/shipped orders|First/);
      const now = await t.analyst.metadata.saveDraft(ask(), at, await t.content(doc((d) => { d.layout.header = { title: 'Better' }; })));
      await t.submit(now, t.analyst, 'Second');
      expect(await m.getDraft(id)).toMatchObject({ submitted: true, submission: { releaseNote: 'Second' }, changes: { note: 'The average is of shipped orders only.' } });
      expect((await m.listProducts(t.ws))[0].draft).toMatchObject({ submitted: true, returned: false });
      await t.publish(now);
      expect((await m.getReview(id, 1)).signOff).toMatchObject({ releaseNote: 'Second' });
    });
    it('a draft that was sent back takes corrected data, and stays the same Data Product up to its publication', async () => {
      const t = await team(make), at = await t.draft(), id = at.productId, m = t.engineer.metadata, mine = t.analyst.metadata;
      await t.submit(at, t.analyst);
      await m.requestChanges(ask(), at, 'The south is missing.');
      const back = await mine.getDraft(id), fixed = await t.content(doc((d) => { d.layout.header = { title: 'With the south' }; }), 'region\nnorth\nsouth');
      expect([isReturned(back), isReworked(back)]).toEqual([true, false]);
      expect(fixed.snapshots[0].sha256).not.toBe(back.snapshots[0].sha256);
      // Fixing it takes a person longer than the clock's smallest step.
      await new Promise((done) => setTimeout(done, 5));
      const now = await mine.saveDraft(ask(), back, { ...fixed, origin: { leftOut: [{ name: 'phone', personal: true }] } });
      expect(now).toEqual({ productId: id, revision: 2 });
      const again = await mine.getDraft(id);
      expect(again).toMatchObject({ version: 1, snapshots: fixed.snapshots, origin: { leftOut: [{ name: 'phone', personal: true }] }, changes: { note: 'The south is missing.' } });
      expect([isReturned(again), isReworked(again)]).toEqual([true, true]);
      // Over the draft as it was seen: a second promotion of the same one would lose the first.
      await fails(mine.saveDraft(ask(), back, fixed), 'conflict');
      await t.submit(now, t.analyst);
      const waiting = await m.getDraft(id);
      expect([isReturned(waiting), isReworked(waiting)]).toEqual([false, false]);
      await t.publish(now);
      expect(await mine.listProducts(t.ws)).toHaveLength(1);
      expect(await t.viewer.metadata.getPublished(id)).toMatchObject({ version: 1, snapshots: fixed.snapshots });
      const events = (await t.events()).map((e) => e.action);
      expect(events.filter((a) => /^(draft|version)\./.test(a))).toEqual(['draft.create', 'draft.submit', 'draft.return', 'draft.save', 'draft.submit', 'version.publish']);
    });
    it('a change to a submitted draft takes it back: what is published is what was submitted', async () => {
      const t = await team(make), at = await t.draft(), m = t.engineer.metadata;
      await t.submit(at);
      const now = await m.saveDraft(ask(), at, await t.content(doc((d) => { d.layout.header = { title: 'Edited' }; })));
      await m.recordReview(ask(), now, { kind: 'question', item: 'q1' }, true);
      expect(await m.getDraft(at.productId)).toMatchObject({ submitted: false });
      expect((await m.getReview(at.productId, 1)).artifact).toBeNull();
      await fails(m.publish(ask(), now), 'invalid');
    });
    it('each publication leaves a sign-off: who made it, who checked it, and the hashes', async () => {
      const t = await team(make), given = await t.content(), at = await t.draft(given), id = at.productId;
      await t.submit(at, t.analyst, 'The first one');
      await t.publish(at);
      const { sql, sqlSha256, signOff, artifact } = await t.engineer.metadata.getReview(id, 1), { publishedAt } = await t.viewer.metadata.getPublished(id);
      expect(signOff).toEqual({ maker: t.whom('analyst'), checker: t.whom('engineer'), at: publishedAt, selfVerified: false, releaseNote: 'The first one', snapshotSha256: given.snapshots[0].sha256, sqlSha256 });
      expect([sql!.length, artifact!.leftOut]).toEqual([3, [{ name: 'email', personal: true }]]);
      // Who made the draft reads it too, and readers don't.
      expect((await t.analyst.metadata.getReview(id, 1)).signOff).toEqual(signOff);
      for (const who of [t.viewer, t.other, t.outsider]) await fails(who.metadata.getReview(id, 1), 'missing');
      await fails(t.engineer.metadata.getReview(id, 2), 'missing');
    });
    it('one person may do both, and the sign-off and the log say so', async () => {
      const t = await team(make), mine = await t.draft(await t.content(doc(), 'region\nnorth', t.engineer), t.engineer);
      await t.publish(mine);
      expect((await t.owner.metadata.getReview(mine.productId, 1)).signOff).toMatchObject({ maker: t.whom('engineer'), checker: t.whom('engineer'), selfVerified: true });
      expect((await t.events()).at(-1)!.details).toMatchObject({ ownWork: true, selfVerified: true });
      // Submitted by the checker, though someone else wrote it.
      const theirs = await t.draft();
      await t.submit(theirs, t.engineer);
      await t.publish(theirs);
      expect((await t.owner.metadata.getReview(theirs.productId, 1)).signOff).toMatchObject({ maker: t.whom('engineer'), selfVerified: true });
      expect((await t.events()).at(-1)!.details).toMatchObject({ ownWork: false, selfVerified: true });
    });
    it('a purge deletes the SQL, and keeps the sign-off, the hashes and the review', async () => {
      const t = await team(make), at = await t.draft(), id = at.productId;
      await t.publish(at);
      const before = await t.engineer.metadata.getReview(id, 1);
      await t.owner.metadata.withdraw(ask(), id, 1);
      expect(await t.engineer.metadata.getReview(id, 1)).toEqual(before);
      await t.owner.metadata.purge(ask(), id, 1);
      expect(before.sql).not.toBeNull();
      expect(await t.engineer.metadata.getReview(id, 1)).toEqual({ ...before, sql: null });
    });
  });

  describe(`${name}: versions`, () => {
    it('need every question checked, and say who verified them', async () => {
      const t = await team(make), at = await t.draft();
      await t.submit(at);
      await fails(t.engineer.metadata.publish(ask(), at), 'invalid');
      expect(await t.publish(at)).toEqual({ version: 1 });
      const v = await t.viewer.metadata.getPublished(at.productId);
      expect(v).toMatchObject({ version: 1, author: t.whom('analyst'), publishedBy: t.whom('engineer'), ownWork: false });
      await fails(t.engineer.metadata.getDraft(at.productId), 'missing');
    });
    it('say when someone verified what they had written, or changed', async () => {
      const t = await team(make), at = await t.draft();
      const now = await t.engineer.metadata.saveDraft(ask(), at, await t.content(doc((m) => { m.layout.header = { title: 'Edited' }; })));
      await t.publish(now);
      expect((await t.viewer.metadata.getPublished(at.productId)).ownWork).toBe(true);
      expect((await t.events()).at(-1)).toMatchObject({ action: 'version.publish', details: { ownWork: true } });
    });
    it('never change: the next draft is v2, and readers keep v1 until it is published', async () => {
      const t = await team(make), at = await t.draft();
      await t.publish(at);
      const v1 = structuredClone(await t.viewer.metadata.getPublished(at.productId));
      await fails(t.engineer.metadata.saveDraft(ask(), at, await t.content()), 'missing');
      await fails(t.engineer.metadata.publish(ask(), at), 'missing');
      // What a reader does with their copy is their own business.
      (await t.viewer.metadata.getPublished(at.productId)).metadata.layout.header = { title: 'Hacked' };

      const next = await t.draft(await t.content(doc((m) => { m.layout.header = { title: 'Second' }; }), 'region\nsouth'), t.other, at.productId);
      expect(next).toMatchObject({ productId: at.productId, version: 2, revision: 1 });
      expect((await t.engineer.metadata.getDraft(at.productId)).reviews).toEqual([]);
      await fails(t.draft(undefined, t.analyst, at.productId), 'conflict');
      expect(await t.viewer.metadata.getPublished(at.productId)).toEqual(v1);
      await t.publish(next);
      expect(await t.viewer.metadata.getPublished(at.productId)).toMatchObject({ version: 2, metadata: { layout: { header: { title: 'Second' } } } });
      expect(await t.viewer.metadata.getPublished(at.productId, 1)).toEqual(v1);
    });
    it('withdrawn, give readers the one before, or nothing', async () => {
      const t = await team(make), given = await t.content(), at = await t.draft(given), id = at.productId, m = t.owner.metadata;
      await t.publish(at); await t.publish(await t.draft(await t.content(doc(), 'region\nsouth'), t.analyst, id));
      await m.withdraw(ask(), id, 2);
      expect((await t.viewer.metadata.getPublished(id)).version).toBe(1);
      await fails(t.viewer.metadata.getPublished(id, 2), 'missing');
      await fails(m.withdraw(ask(), id, 2), 'conflict');
      await fails(m.withdraw(ask(), id, 9), 'missing');
      await m.withdraw(ask(), id, 1);
      await fails(t.viewer.metadata.getPublished(id), 'missing');
      await fails(t.viewer.snapshots.open(t.ws, given.snapshots[0].sha256), 'missing');
      expect(await t.viewer.metadata.listProducts(t.ws)).toEqual([]);
      expect((await t.engineer.metadata.listProducts(t.ws))[0].versions.map((v) => [v.version, v.state])).toEqual([[2, 'withdrawn'], [1, 'withdrawn']]);
      // The one that puts it right is v3: a number is never used again.
      expect((await t.draft(await t.content(), t.engineer, id)).version).toBe(3);
    });
    it('purged, keep their record and lose their data, unless another version uses it', async () => {
      const t = await team(make), given = await t.content(), at = await t.draft(given), id = at.productId, m = t.owner.metadata, file = given.snapshots[0].sha256;
      await t.publish(at); await t.publish(await t.draft(given, t.analyst, id));
      expect(await m.purge(ask(), id, 1)).toEqual({ files: 0, filesKept: 1 });
      expect(await t.viewer.snapshots.open(t.ws, file)).toEqual(bytes('region\nnorth'));
      expect(await m.purge(ask(), id, 2)).toEqual({ files: 1, filesKept: 0 });
      await fails(t.owner.snapshots.open(t.ws, file), 'missing');
      await fails(m.getPublished(id, 1), 'missing');
      await fails(m.purge(ask(), id, 1), 'conflict');
      expect((await m.listProducts(t.ws))[0].versions.map((v) => v.state)).toEqual(['purged', 'purged']);
    });
    it('are private until an Owner makes the product public, and then only the newest is read', async () => {
      const t = await team(make), first = await t.content(), at = await t.draft(first), id = at.productId, m = t.owner.metadata;
      await fails(m.setPublic(ask(), id, true), 'invalid');
      await t.publish(at);
      const second = await t.content(doc(), 'region\nsouth');
      await t.publish(await t.draft(second, t.analyst, id));
      await m.setPublic(ask(), id, true);
      const out = t.outsider;
      expect((await out.metadata.getPublished(id)).version).toBe(2);
      expect(await out.snapshots.open(t.ws, second.snapshots[0].sha256)).toEqual(bytes('region\nsouth'));
      await fails(out.metadata.getPublished(id, 1), 'missing');
      await fails(out.snapshots.open(t.ws, first.snapshots[0].sha256), 'missing');
      await fails(out.metadata.listProducts(t.ws), 'missing');
      await fails(out.metadata.withdraw(ask(), id, 2), 'missing');
      await m.setPublic(ask(), id, false);
      await fails(out.metadata.getPublished(id), 'missing');
    });
  });

  describe(`${name}: flags`, () => {
    const drop = (over: Partial<FoundFlag> = {}): FoundFlag => ({ kind: 'rows_dropped', item: 'category', severity: 'error', title: 'The charts leave out 60 rows (6.0%)', detail: 'Nobody has confirmed it.', ...over });
    const few = (over: Partial<FoundFlag> = {}) => drop({ item: 'silver', severity: 'warning', title: 'The cleaning query leaves out 36 rows (3.6%)', ...over });
    const submitWith = async (t: Awaited<ReturnType<typeof team>>, at: DraftAt, flags: FoundFlag[], by = t.analyst) => by.metadata.submitForReview(ask(), at, review(await by.metadata.getDraft(at.productId), undefined, flags));
    const checkQuestion = (t: Awaited<ReturnType<typeof team>>, at: DraftAt) => t.engineer.metadata.recordReview(ask(), at, { kind: 'question', item: 'q1' }, true);

    it('of the fixed checks come with a submission: an error blocks publishing, a warning doesn\'t', async () => {
      const t = await team(make), at = await t.draft(), m = t.engineer.metadata;
      await submitWith(t, at, [drop(), few()]);
      await checkQuestion(t, at);
      const flags = await m.listFlags(at.productId);
      expect(flags.map(({ id: _, at: _a, ...f }) => f)).toEqual(expect.arrayContaining([{ ...drop(), version: 1, source: 'check', status: 'open', by: null }, { ...few(), version: 1, source: 'check', status: 'open', by: null }]));
      expect((await t.events()).filter((e) => e.action === 'draft.submit')).toMatchObject([{ details: { errors: 1, warnings: 1 } }]);
      await expect(m.publish(ask(), at)).rejects.toMatchObject({ problem: 'invalid', message: expect.stringContaining('6.0%') });
      expect(await t.viewer.metadata.listProducts(t.ws)).toEqual([]);
      const error = flags.find((f) => f.severity === 'error')!, warning = flags.find((f) => f.severity === 'warning')!;
      // Only fixing it, or an Owner, settles an error a check found.
      await fails(m.resolveFlag(ask(), error.id), 'refused');
      await m.resolveFlag(ask(), warning.id, ' Test orders. ');
      expect((await m.listFlags(at.productId)).find((f) => f.id === warning.id)).toMatchObject({ status: 'resolved', resolved: { how: 'person', by: t.whom('engineer'), note: 'Test orders.' } });
      await fails(m.resolveFlag(ask(), warning.id), 'conflict');
    });
    it('are overridden by an Owner only, with a note, which readers get and the log doesn\'t', async () => {
      const t = await team(make), at = await t.draft(), m = t.owner.metadata;
      await submitWith(t, at, [drop(), few()]);
      await checkQuestion(t, at);
      const flags = await m.listFlags(at.productId), id = flags.find((f) => f.severity === 'error')!.id;
      for (const who of [t.engineer, t.analyst]) await fails(who.metadata.overrideFlag(ask(), id, 'Fine'), 'refused');
      for (const who of [t.viewer, t.other, t.outsider]) await fails(who.metadata.overrideFlag(ask(), id, 'Fine'), 'missing');
      await fails(m.overrideFlag(ask('agent'), id, 'Fine'), 'refused');
      for (const note of ['  ', 'x'.repeat(2001)]) await fails(m.overrideFlag(ask(), id, note), 'invalid');
      await fails(m.overrideFlag(ask(), flags.find((f) => f.severity === 'warning')!.id, 'Fine'), 'invalid');
      await m.overrideFlag(ask(), id, ' Those stores closed in May. ');
      await fails(m.overrideFlag(ask(), id, 'Again'), 'conflict');
      expect((await t.events()).at(-1)).toMatchObject({ action: 'flag.override', target: { kind: 'version', id: at.productId, version: 1 }, details: { flag: id, kind: 'rows_dropped' } });
      expect(JSON.stringify(await t.events())).not.toMatch(/closed in May|6\.0%/);
      await t.engineer.metadata.publish(ask(), at);
      expect((await t.events()).at(-1)!.details).toMatchObject({ overrides: 1 });
      expect((await t.viewer.metadata.getPublished(at.productId)).overrides).toEqual([{ title: drop().title, note: 'Those stores closed in May.', by: t.whom('owner'), at: expect.any(String) }]);
      // From then on they are part of the version.
      for (const f of flags) { await fails(m.resolveFlag(ask(), f.id), 'conflict'); await fails(m.overrideFlag(ask(), f.id, 'x'), 'conflict'); }
      expect(await t.viewer.metadata.listFlags(at.productId)).toEqual([]);
    });
    it('are worked out again with each submission: what is fixed is settled, and an override is only of what it said', async () => {
      const t = await team(make), at = await t.draft(), m = t.owner.metadata, id = at.productId;
      await submitWith(t, at, [drop(), few()]);
      const [error] = (await m.listFlags(id)).filter((f) => f.severity === 'error');
      await m.overrideFlag(ask(), error.id, 'Known');
      const again = async (from: DraftAt, title: string, flags: FoundFlag[]) => { const now = await t.analyst.metadata.saveDraft(ask(), from, await t.content(doc((d) => { d.layout.header = { title }; }))); await submitWith(t, now, flags); return now; };
      let now = await again(at, 'B', [drop()]);
      expect((await m.listFlags(id)).map((f) => [f.item, f.status, f.resolved?.how])).toEqual(expect.arrayContaining([['category', 'overridden', undefined], ['silver', 'resolved', 'gone']]));
      now = await again(now, 'C', [drop({ title: 'The charts leave out 90 rows (9.0%)' })]);
      const [grown] = (await m.listFlags(id)).filter((f) => f.item === 'category');
      expect(grown).toMatchObject({ id: error.id, status: 'open', title: 'The charts leave out 90 rows (9.0%)' });
      expect(grown.override).toBeUndefined();
      await checkQuestion(t, now);
      await fails(m.publish(ask(), now), 'invalid');
      now = await again(now, 'D', []);
      await checkQuestion(t, now);
      expect(await m.publish(ask(), now)).toEqual({ version: 1 });
      expect((await m.getPublished(id)).overrides).toBeUndefined();
    });
    it('about a definition are settled by checking it, and come back when the check is taken back', async () => {
      const t = await team(make), at = await t.draft(), m = t.engineer.metadata, item = { kind: 'definition' as const, item: 'category' };
      await submitWith(t, at, [drop(), few()]);
      const states = async () => Object.fromEntries((await m.listFlags(at.productId)).map((f) => [f.item, f.status]));
      await m.recordReview(ask(), at, item, true);
      expect(await states()).toEqual({ category: 'resolved', silver: 'open' });
      await m.recordReview(ask(), at, item, false);
      expect(await states()).toEqual({ category: 'open', silver: 'open' });
    });
    it('from a person can block, and from a model or an agent never do', async () => {
      const t = await team(make), at = await t.draft(), m = t.engineer.metadata, one = (over: Partial<FoundFlag> = {}): FoundFlag => ({ kind: 'suggestion', severity: 'error', title: 'The south looks low', ...over });
      await t.submit(at);
      await checkQuestion(t, at);
      await fails(t.viewer.metadata.raiseFlag(ask(), at, { ...one(), source: 'person' }), 'missing');
      await fails(m.raiseFlag(ask('agent'), at, { ...one(), source: 'person' }), 'refused');
      await fails(m.raiseFlag(ask('agent'), at, { ...one(), source: 'check' }), 'refused');
      const { id: hint } = await m.raiseFlag(ask('agent'), at, { ...one(), source: 'ai' });
      await fails(m.raiseFlag(ask(), at, { ...one(), source: 'ai' }), 'conflict');
      await fails(t.owner.metadata.overrideFlag(ask(), hint, 'x'), 'invalid');
      const { id: said } = await m.raiseFlag(ask(), at, { ...one({ kind: 'definition', item: 'category' }), source: 'person' });
      expect((await m.listFlags(at.productId)).find((f) => f.id === said)).toMatchObject({ by: t.whom('engineer'), source: 'person', item: 'category' });
      await fails(m.publish(ask(), at), 'invalid');
      await m.resolveFlag(ask(), said);
      expect(await m.publish(ask(), at)).toEqual({ version: 1 });
      expect((await t.events()).filter((e) => e.action === 'flag.raise').map((e) => [e.actor.kind, e.details.source])).toEqual([['agent', 'ai'], ['person', 'person']]);
    });
    it('hold only what the schema lists: no rows, results or SQL', async () => {
      const t = await team(make), at = await t.draft(), m = t.engineer.metadata;
      const wrong = [{ ...few(), rows: [['north', 4]] }, { ...few(), sql: 'SELECT 1' }, { ...few(), severity: 'fatal' }, { ...few(), kind: 'mood' }, { ...few(), title: '' }, { ...few(), detail: 'x'.repeat(2001) }] as unknown as FoundFlag[];
      for (const w of wrong) { await fails(submitWith(t, at, [w]), 'invalid'); await fails(m.raiseFlag(ask(), at, { ...w, source: 'person' }), 'invalid'); }
      await fails(m.raiseFlag(ask(), at, { ...few({ kind: 'question' }), source: 'person' }), 'invalid');
      await fails(m.raiseFlag(ask(), at, { ...few(), source: 'reader_question' as 'ai' }), 'invalid');
      expect([(await m.getDraft(at.productId)).submitted, await m.listFlags(at.productId)]).toEqual([false, []]);
    });
    it('go with their draft, and are read by who may read it', async () => {
      const t = await team(make), first = await t.draft();
      await t.publish(first);
      const at = await t.draft(undefined, t.analyst, first.productId);
      await submitWith(t, at, [few()]);
      expect(await t.analyst.metadata.listFlags(at.productId)).toHaveLength(1);
      for (const who of [t.viewer, t.other]) expect(await who.metadata.listFlags(at.productId)).toEqual([]);
      await fails(t.outsider.metadata.listFlags(at.productId), 'missing');
      await t.analyst.metadata.deleteDraft(ask(), at);
      expect(await t.engineer.metadata.listFlags(at.productId)).toEqual([]);
    });
  });

  describe(`${name}: readers' questions`, () => {
    it('arrive as flags, and the answer goes to the reader who asked', async () => {
      const t = await team(make), at = await t.draft(), id = at.productId, m = t.engineer.metadata;
      await fails(t.viewer.metadata.sendQuestion(ask(), id, 1, 'How many?'), 'missing');
      await t.publish(at);
      const { id: flag } = await t.viewer.metadata.sendQuestion(ask(), id, 1, '  Who buys most? ');
      expect(await t.viewer.metadata.listFlags(id)).toEqual([{ id: flag, version: 1, source: 'reader_question', kind: 'question', severity: 'info', status: 'open', title: 'Who buys most?', by: t.whom('viewer'), at: expect.any(String) }]);
      expect(await t.other.metadata.listFlags(id)).toEqual([]);
      expect([(await m.listProducts(t.ws))[0].questions, (await t.viewer.metadata.listProducts(t.ws))[0].questions]).toEqual([1, undefined]);
      await fails(t.viewer.metadata.sendQuestion(ask(), id, 1, 'Who buys most?'), 'conflict');
      for (const text of [' ', 'x'.repeat(1001)]) await fails(t.viewer.metadata.sendQuestion(ask(), id, 1, text), 'invalid');
      await fails(t.viewer.metadata.sendQuestion(ask('agent'), id, 1, 'And next?'), 'refused');
      await fails(t.viewer.metadata.sendQuestion(ask(), id, 2, 'And next?'), 'missing');
      await fails(t.outsider.metadata.sendQuestion(ask(), id, 1, 'And next?'), 'missing');

      const { id: _i, datasetId: _d, ...spec } = question('x', 'By region');
      for (const who of [t.viewer, t.analyst]) await fails(who.metadata.answerQuestion(ask(), flag, { text: 'The north.' }), 'refused');
      await fails(m.resolveFlag(ask(), flag), 'invalid');
      await fails(m.answerQuestion(ask(), flag, { text: '  ' }), 'invalid');
      for (const bad of [{ ...spec, rows: [[1]] }, { ...spec, sql: 'SELECT 1' }, { ...spec, chart: { mark: 'pie' } }]) await fails(m.answerQuestion(ask(), flag, { text: 'x', question: bad as unknown as typeof spec }), 'invalid');
      await m.answerQuestion(ask(), flag, { text: ' The north. ', question: spec });
      expect((await t.viewer.metadata.listFlags(id))[0]).toMatchObject({ status: 'resolved', reply: { by: t.whom('engineer'), text: 'The north.', question: spec } });
      expect((await m.listProducts(t.ws))[0].questions).toBeUndefined();
      const log = await t.events();
      expect(log.slice(-2)).toMatchObject([{ action: 'question.send', details: { flag } }, { action: 'question.answer', details: { flag, chart: true } }]);
      expect(JSON.stringify(log)).not.toMatch(/buys|The north/);
    });
    it('don\'t keep the next version from being published, and stay when it is', async () => {
      const t = await team(make), first = await t.draft(), id = first.productId;
      await t.publish(first);
      await t.viewer.metadata.sendQuestion(ask(), id, 1, 'Who buys most?');
      await t.publish(await t.draft(undefined, t.analyst, id));
      expect(await t.viewer.metadata.listFlags(id)).toHaveLength(1);
      expect((await t.engineer.metadata.listProducts(t.ws))[0].questions).toBe(1);
    });
  });

  describe(`${name}: the version someone saw last`, () => {
    it('is their own, only goes up, and isn\'t in the log', async () => {
      const t = await team(make), first = await t.draft(), id = first.productId, m = t.viewer.metadata;
      await fails(m.markSeen(id, 1), 'missing');
      await t.publish(first);
      expect(await m.lastSeen(id)).toBeNull();
      const before = (await t.events()).length;
      await m.markSeen(id, 1);
      await t.publish(await t.draft(undefined, t.analyst, id));
      expect([await m.lastSeen(id), await t.other.metadata.lastSeen(id)]).toEqual([1, null]);
      await m.markSeen(id, 2); await m.markSeen(id, 1);
      expect(await m.lastSeen(id)).toBe(2);
      await fails(m.markSeen(id, 3), 'missing');
      for (const doing of [t.outsider.metadata.lastSeen(id), t.outsider.metadata.markSeen(id, 2)]) await fails(doing, 'missing');
      expect((await t.events()).slice(before).map((e) => e.action)).not.toContain('version.read');
      expect((await t.events()).length).toBe(before + 4);
      // It goes with the person.
      await t.owner.metadata.removeMember(ask(), t.ws, t.userId('viewer'));
      const { id: invite } = await t.owner.metadata.invite(ask(), t.ws, { email: t.mail('viewer'), role: 'viewer' });
      await m.join(ask(), invite);
      expect(await m.lastSeen(id)).toBeNull();
    });
  });

  describe(`${name}: a different reviewer`, () => {
    it('is required once an Owner says so, of whoever submitted or changed the draft, Owners too', async () => {
      const t = await team(make), four = async () => (await t.viewer.metadata.listWorkspaces())[0].fourEyes;
      for (const who of [t.engineer, t.viewer]) await fails(who.metadata.setFourEyes(ask(), t.ws, true), 'refused');
      await fails(t.owner.metadata.setFourEyes(ask('agent'), t.ws, true), 'refused');
      await fails(t.outsider.metadata.setFourEyes(ask(), t.ws, true), 'missing');
      await t.owner.metadata.setFourEyes(ask(), t.ws, true);
      await fails(t.owner.metadata.setFourEyes(ask(), t.ws, true), 'conflict');
      expect(await four()).toBe(true);
      expect((await t.events()).at(-1)).toMatchObject({ action: 'workspace.settings', details: { fourEyes: true } });
      const mine = await t.draft(await t.content(doc(), 'region\nnorth', t.engineer), t.engineer);
      await fails(t.publish(mine), 'refused');
      // Someone else wrote it, and the checker submitted it.
      const theirs = await t.draft();
      await t.submit(theirs, t.owner);
      await fails(t.publish(theirs, t.owner), 'refused');
      expect(await t.publish(theirs)).toEqual({ version: 1 });
      expect(await t.owner.metadata.publish(ask(), mine)).toEqual({ version: 1 });
      expect((await t.owner.metadata.getReview(mine.productId, 1)).signOff!.selfVerified).toBe(false);
      await t.owner.metadata.setFourEyes(ask(), t.ws, false);
      expect(await t.publish(await t.draft(await t.content(doc(), 'region\nnorth', t.engineer), t.engineer))).toEqual({ version: 1 });
    });
  });

  describe(`${name}: shared measures`, () => {
    const late = { name: 'Late rate', unit: '%' as const, formula: { top: { aggregate: 'count' as const, where: { column: 'region', is: ['north'] } }, per: { aggregate: 'count' as const } } };
    const using = (id: string, revision = 1) => doc((m) => { m.measures = [{ ...late, id, revision }]; });

    it('are defined by an engineer, and read by everyone in the workspace', async () => {
      const t = await team(make);
      await fails(t.analyst.metadata.addMeasure(ask(), t.ws, late), 'refused');
      await fails(t.owner.metadata.addMeasure(ask('agent'), t.ws, late), 'refused');
      const { id } = await t.engineer.metadata.addMeasure(ask(), t.ws, { ...late, name: '  Late rate ', about: ' ' });
      expect(await t.viewer.metadata.listMeasures(t.ws)).toEqual([{ ...late, id, revision: 1, by: t.whom('engineer'), at: expect.any(String), usedBy: [] }]);
      await fails(t.outsider.metadata.listMeasures(t.ws), 'missing');
      await fails(t.outsider.metadata.addMeasure(ask(), t.ws, late), 'missing');
      await fails(t.engineer.metadata.addMeasure(ask(), t.ws, { ...late, name: 'late RATE' }), 'conflict');
    });
    it('hold a formula that names columns, and never SQL or a half of one', async () => {
      const t = await team(make), add = (m: object) => t.engineer.metadata.addMeasure(ask(), t.ws, { ...late, ...m });
      await fails(add({ sql: 'select 1' }), 'invalid');
      await fails(add({ name: ' ' }), 'invalid');
      await fails(add({ formula: { top: { aggregate: 'count' } } }), 'invalid');
      await fails(add({ unit: 'number', formula: { top: { aggregate: 'sum' } } }), 'invalid');
      await fails(add({ unit: 'number', formula: { top: { aggregate: 'count', where: { column: 'region', is: [] } } } }), 'invalid');
      expect(await t.engineer.metadata.listMeasures(t.ws)).toEqual([]);
    });
    it('are changed only once the person knows which Data Products use them, and those keep the one they have', async () => {
      const t = await team(make), { id } = await t.engineer.metadata.addMeasure(ask(), t.ws, late), at = { id, revision: 1 }, next = { ...late, name: 'Delayed rate' };
      const v1 = await t.draft(await t.content(using(id)));
      await t.publish(v1);
      await t.draft(await t.content(using(id), 'region\nsouth'), t.analyst, v1.productId);
      const uses = (await t.engineer.metadata.listMeasures(t.ws))[0].usedBy;
      expect(uses).toEqual([{ productId: v1.productId, title: 'Orders', published: { version: 1, revision: 1 }, draft: { version: 2, revision: 1 } }]);
      // Someone who can't read the draft sees only what is published.
      expect((await t.viewer.metadata.listMeasures(t.ws))[0].usedBy).toEqual([{ productId: v1.productId, title: 'Orders', published: { version: 1, revision: 1 } }]);
      await fails(t.engineer.metadata.updateMeasure(ask(), t.ws, at, next, []), 'conflict');
      await fails(t.engineer.metadata.removeMeasure(ask(), t.ws, at, []), 'conflict');
      await fails(t.analyst.metadata.updateMeasure(ask(), t.ws, at, next, [v1.productId]), 'refused');
      expect(await t.engineer.metadata.updateMeasure(ask(), t.ws, at, next, [v1.productId])).toEqual({ revision: 2 });
      await fails(t.engineer.metadata.updateMeasure(ask(), t.ws, at, next, [v1.productId]), 'conflict');
      expect((await t.viewer.metadata.listMeasures(t.ws))[0]).toMatchObject({ name: 'Delayed rate', revision: 2 });
      expect((await t.viewer.metadata.getPublished(v1.productId)).metadata.measures).toEqual([{ ...late, id, revision: 1 }]);
      await t.engineer.metadata.removeMeasure(ask(), t.ws, { id, revision: 2 }, [v1.productId]);
      expect(await t.viewer.metadata.listMeasures(t.ws)).toEqual([]);
      await fails(t.engineer.metadata.removeMeasure(ask(), t.ws, { id, revision: 2 }, []), 'missing');
      expect((await t.events()).filter((e) => e.action.startsWith('measure.')).map((e) => [e.action, e.target.kind, e.details])).toEqual([['measure.add', 'measure', {}], ['measure.change', 'measure', { revision: 2, products: 1 }], ['measure.remove', 'measure', { products: 1 }]]);
    });
    it('in a draft drop the checks of its questions when they change, and not those of its definitions', async () => {
      const t = await team(make), given = await t.content(using(uuid('m'))), at = await t.draft(given), m = t.engineer.metadata;
      await m.recordReview(ask(), at, { kind: 'question', item: 'q1' }, true); await m.recordReview(ask(), at, { kind: 'definition', item: 'category' }, true);
      await t.analyst.metadata.saveDraft(ask(), at, { ...given, metadata: using(uuid('m'), 2) });
      expect((await m.getDraft(at.productId)).reviews.map((r) => r.kind)).toEqual(['definition']);
    });
  });

  describe(`${name}: the datasets registry`, () => {
    const AT = '2026-12-28T10:00:00.000Z';
    const columns = [{ name: 'region', type: 'VARCHAR' }, { name: 'email', type: 'VARCHAR', personal: true as const }];
    const pipeline: Pipeline = { v: 1, compiler: PIPELINE_COMPILER, request: '', sources: [{ id: 'orders', name: 'orders.csv', columns, pulled: { from: 'file', at: AT } }], silver: [{ id: 's', source: 'orders', steps: [{ id: 'k', by: 'user', reason: '', op: 'keepRows', filter: { field: 'region', keep: ['a secret value'] } }] }], gold: { grain: [], from: 'orders', steps: [], columns: [] } };
    const raw = async (by: Stores, ws: string, words = 'region,email\nnorth,a@b.co', more: object = {}): Promise<NewDataset> => ({
      name: 'orders.csv', layer: 'raw', grain: ['region'], lineage: { sources: [{ name: 'orders.csv' }], steps: [] }, file: { sha256: (await by.snapshots.save(ws, bytes(words))).sha256, columns, pulled: { from: 'file', at: AT } }, ...more,
    });

    it('keeps raw and Silver for their owner and Engineers: a viewer gets neither the line nor the file', async () => {
      const t = await team(make), given = await raw(t.analyst, t.ws), hash = given.file.sha256;
      const { id } = await t.analyst.metadata.registerDataset(ask(), t.ws, given);
      const silver = await t.analyst.metadata.registerDataset(ask(), t.ws, await raw(t.analyst, t.ws, 'region,email\nnorth,', { layer: 'silver', name: 'orders, cleaned', lineage: { sources: [{ name: 'orders.csv', dataset: id }], steps: ['keepRows'] }, pipeline }));
      const kept = { id, name: 'orders.csv', layer: 'raw', grain: ['region'], readAt: AT, updatedAt: expect.any(String), owner: t.whom('analyst'), lineage: given.lineage, verified: false, file: { ...given.file, bytes: 25 } };
      for (const who of [t.analyst, t.engineer, t.owner]) {
        const list = await who.metadata.listDatasets(t.ws);
        expect(list.find((d) => d.id === id)).toEqual(kept);
        expect(list.find((d) => d.id === silver.id)).toMatchObject({ layer: 'silver', pipeline, lineage: { sources: [{ name: 'orders.csv', dataset: id }], steps: ['keepRows'] } });
        expect(await who.snapshots.open(t.ws, hash)).toEqual(bytes('region,email\nnorth,a@b.co'));
      }
      for (const who of [t.viewer, t.other]) {
        expect(await who.metadata.listDatasets(t.ws)).toEqual([]);
        await fails(who.snapshots.open(t.ws, hash), 'missing');
        await fails(who.metadata.removeDataset(ask(), id), 'missing');
      }
      await fails(t.outsider.metadata.listDatasets(t.ws), 'missing');
      await fails(t.outsider.snapshots.open(t.ws, hash), 'missing');
    });
    it('shows a viewer the Gold of a version once it is verified, and never how it was made', async () => {
      const t = await team(make), given = await t.content(), at = await t.draft(given), file = given.snapshots[0].sha256;
      const lineage = { sources: [{ name: '2023.csv' }, { name: '2024.csv' }], steps: ['union' as const] };
      expect(await t.analyst.metadata.listDatasets(t.ws)).toMatchObject([{ name: 'orders.csv', layer: 'gold', verified: false, grain: [], owner: t.whom('analyst'), snapshot: { productId: at.productId, sha256: file }, lineage: { sources: [{ name: 'orders.csv' }], steps: [] } }]);
      await fails(t.other.metadata.describeGold(ask(), at, { grain: [], lineage }), 'missing');
      const { id } = await t.analyst.metadata.describeGold(ask(), at, { grain: ['region'], lineage, pipeline });
      expect(await t.viewer.metadata.listDatasets(t.ws)).toEqual([]);
      await t.publish(at);
      const [seen, ...more] = await t.viewer.metadata.listDatasets(t.ws);
      expect(more).toEqual([]);
      expect(seen).toEqual({ id, name: 'orders.csv', layer: 'gold', grain: ['region'], readAt: expect.any(String), updatedAt: expect.any(String), owner: t.whom('analyst'), lineage, verified: true, snapshot: { productId: at.productId, sha256: file } });
      expect((await t.engineer.metadata.listDatasets(t.ws))[0].pipeline).toEqual(pipeline);
      expect(await t.viewer.snapshots.open(t.ws, seen.snapshot!.sha256)).toEqual(bytes('region\nnorth'));
      // Said once, it stays: another version of the same data can't change it for the one readers have.
      const next = await t.draft(given, t.analyst, at.productId);
      await fails(t.analyst.metadata.describeGold(ask(), next, { grain: [], lineage: { sources: [], steps: [] } }), 'conflict');
    });
    it('follows the versions: Gold is verified while readers have it, and gone with its data', async () => {
      const t = await team(make), at = await t.draft(), id = at.productId, gold = async (who: Stores) => (await who.metadata.listDatasets(t.ws)).map((d) => [d.snapshot!.sha256.slice(0, 4), d.verified]).sort();
      const [a, b] = await Promise.all(['region\nnorth', 'region\nsouth'].map(async (x) => (await sha256(bytes(x))).slice(0, 4)));
      await t.publish(at);
      const next = await t.draft(await t.content(doc(), 'region\nsouth'), t.analyst, id);
      expect(await gold(t.viewer)).toEqual([[a, true]]);
      expect(await gold(t.engineer)).toEqual([[a, true], [b, false]].sort());
      await t.publish(next);
      expect(await gold(t.viewer)).toEqual([[b, true]]);
      await t.owner.metadata.withdraw(ask(), id, 2);
      expect(await gold(t.viewer)).toEqual([[a, true]]);
      await t.owner.metadata.purge(ask(), id, 2);
      expect(await gold(t.engineer)).toEqual([[a, true]]);
      const gone = await t.draft(await t.content(doc(), 'region\neast'));
      await t.analyst.metadata.deleteDraft(ask(), gone);
      expect(await gold(t.engineer)).toEqual([[a, true]]);
    });
    it('is written to by an analyst for themselves, and a source goes with its file', async () => {
      const t = await team(make), given = await raw(t.analyst, t.ws), hash = given.file.sha256;
      await fails(t.viewer.metadata.registerDataset(ask(), t.ws, given), 'refused');
      await fails(t.outsider.metadata.registerDataset(ask(), t.ws, given), 'missing');
      await fails(t.analyst.metadata.registerDataset(ask('agent'), t.ws, given), 'refused');
      const { id } = await t.analyst.metadata.registerDataset(ask(), t.ws, given);
      expect(await t.analyst.metadata.registerDataset(ask(), t.ws, { ...given, name: 'Orders' })).toEqual({ id });
      expect((await t.analyst.metadata.listDatasets(t.ws)).map((d) => d.name)).toEqual(['Orders']);
      // It is in use, so it isn't cleaned up, or deleted by who knows its name.
      await fails(t.owner.snapshots.delete(t.ws, hash), 'conflict');
      await t.engineer.metadata.removeDataset(ask(), id);
      await fails(t.analyst.snapshots.open(t.ws, hash), 'missing');
      expect((await t.events()).slice(-3).map((e) => [e.action, e.target, e.details])).toEqual([
        ['dataset.register', { kind: 'dataset', id }, { layer: 'raw', sources: 1, columns: 2, bytes: 25 }], ['dataset.register', { kind: 'dataset', id }, { layer: 'raw', sources: 1, columns: 2, bytes: 25 }],
        ['dataset.remove', { kind: 'dataset', id }, { layer: 'raw', files: 1 }]]);
      const at = await t.draft();
      await fails(t.owner.metadata.removeDataset(ask(), (await t.owner.metadata.listDatasets(t.ws))[0].id), 'conflict');
      expect(at.version).toBe(1);
    });
    it('keeps the file a version is made of when the same file was a source, and the other way round', async () => {
      const t = await team(make), given = await t.content(), file = given.snapshots[0].sha256, at = await t.draft(given);
      const { id } = await t.analyst.metadata.registerDataset(ask(), t.ws, await raw(t.analyst, t.ws, 'region\nnorth', { grain: [], lineage: { sources: [], steps: [] } }));
      await t.publish(at);
      await t.analyst.metadata.removeDataset(ask(), id);
      expect(await t.viewer.snapshots.open(t.ws, file)).toEqual(bytes('region\nnorth'));
      await t.analyst.metadata.registerDataset(ask(), t.ws, await raw(t.analyst, t.ws, 'region\nnorth', { grain: [] }));
      expect(await t.owner.metadata.purge(ask(), at.productId, 1)).toEqual({ files: 0, filesKept: 1 });
      // Purged, the version is gone for a reader, though its owner has the source still.
      await fails(t.viewer.snapshots.open(t.ws, file), 'missing');
      expect(await t.analyst.snapshots.open(t.ws, file)).toEqual(bytes('region\nnorth'));
    });
    it('holds names and steps only: no rows, unknown fields or passwords', async () => {
      const t = await team(make), given = await raw(t.analyst, t.ws), add = (m: object) => t.analyst.metadata.registerDataset(ask(), t.ws, { ...given, ...m });
      await fails(add({ rows: [1] }), 'invalid');
      await fails(add({ verified: true }), 'invalid');
      await fails(add({ layer: 'gold' }), 'invalid');
      await fails(add({ grain: ['nope'] }), 'invalid');
      await fails(add({ lineage: { sources: [{ name: 'a', address: 'https://x.y' }], steps: [] } }), 'invalid');
      await fails(add({ file: { ...given.file, sample: 'north' } }), 'invalid');
      await fails(add({ file: { ...given.file, sha256: 'a'.repeat(64) } }), 'missing');
      await fails(add({ pipeline: { ...pipeline, sources: [{ ...pipeline.sources[0], origin: { address: 'https://me:secret@example.com/x.csv' } }] } }), 'invalid');
      expect(await t.analyst.metadata.listDatasets(t.ws)).toEqual([]);
    });
  });

  describe(`${name}: data contracts`, () => {
    const contract = { columns: [{ name: 'region', kind: 'text' as const, missing: 0 }], key: ['region'], rows: { min: 1 }, fresh: { days: 30 } };

    it('are set by an engineer, and read by who may read what was reviewed', async () => {
      const t = await team(make), { productId } = await t.draft(), m = t.engineer.metadata;
      expect(await m.getContract(productId)).toBeNull();
      await fails(t.analyst.metadata.setContract(ask(), productId, contract, 0), 'refused');
      await fails(t.owner.metadata.setContract(ask('agent'), productId, contract, 0), 'refused');
      await m.setContract(ask(), productId, contract, 0);
      const held = { contract, revision: 1, by: t.whom('engineer'), at: expect.any(String) };
      expect(await m.getContract(productId)).toEqual(held);
      expect(await t.analyst.metadata.getContract(productId)).toEqual(held);
      for (const who of [t.viewer, t.other, t.outsider]) { await fails(who.metadata.getContract(productId), 'missing'); }
      await fails(t.outsider.metadata.setContract(ask(), productId, contract, 1), 'missing');
    });
    it('are never written over unseen, and can be taken away', async () => {
      const t = await team(make), { productId } = await t.draft(), m = t.engineer.metadata;
      await m.setContract(ask(), productId, contract, 0);
      await fails(t.owner.metadata.setContract(ask(), productId, contract, 0), 'conflict');
      await m.setContract(ask(), productId, { columns: [], rows: { max: 9 } }, 1);
      expect(await m.getContract(productId)).toMatchObject({ contract: { columns: [], rows: { max: 9 } }, revision: 2 });
      await m.setContract(ask(), productId, null, 2);
      expect(await m.getContract(productId)).toBeNull();
      await fails(m.setContract(ask(), productId, null, 0), 'missing');
      expect((await t.events()).filter((e) => e.action.startsWith('contract.')).map((e) => [e.action, e.target, e.details])).toEqual([
        ['contract.set', { kind: 'product', id: productId }, { revision: 1, columns: 1 }], ['contract.set', { kind: 'product', id: productId }, { revision: 2, columns: 0 }], ['contract.remove', { kind: 'product', id: productId }, {}]]);
    });
    it('hold names and limits only, and don\'t contradict themselves', async () => {
      const t = await team(make), { productId } = await t.draft();
      for (const bad of [{ ...contract, rowsSeen: [['north']] }, { ...contract, key: ['other'] }, { ...contract, key: [] }, { ...contract, rows: {} }, { ...contract, rows: { min: 3, max: 2 } }, { ...contract, fresh: { days: 1, column: 'region' } }, { columns: [] }, { columns: [contract.columns[0], contract.columns[0]] }]) {
        await fails(t.engineer.metadata.setContract(ask(), productId, bad as never, 0), 'invalid');
      }
      expect(await t.engineer.metadata.getContract(productId)).toBeNull();
    });
    it('raise errors that keep a version from being published, until an Owner overrides them', async () => {
      const t = await team(make), at = await t.draft(), m = t.engineer.metadata;
      await t.analyst.metadata.submitForReview(ask(), at, review(await m.getDraft(at.productId), undefined, [{ kind: 'contract', item: 'rows', severity: 'error', title: 'Contract: the data has only 1 row' }]));
      await m.recordReview(ask(), at, { kind: 'question', item: 'q1' }, true);
      await fails(m.publish(ask(), at), 'invalid');
      const [f] = await m.listFlags(at.productId);
      expect(f).toMatchObject({ source: 'check', kind: 'contract', item: 'rows' });
      await t.owner.metadata.overrideFlag(ask(), f.id, 'It is a small month.');
      expect(await m.publish(ask(), at)).toEqual({ version: 1 });
    });
  });

  describe(`${name}: the expiry date`, () => {
    it('is set by an engineer on what is published, and every reader sees it', async () => {
      const t = await team(make), at = await t.draft(), m = t.engineer.metadata, on = '2027-01-31';
      await fails(m.setExpiry(ask(), at.productId, on), 'invalid');
      await t.publish(at);
      expect((await t.viewer.metadata.getPublished(at.productId)).expiresOn).toBeUndefined();
      await fails(t.analyst.metadata.setExpiry(ask(), at.productId, on), 'refused');
      await fails(t.owner.metadata.setExpiry(ask('agent'), at.productId, on), 'refused');
      await fails(t.outsider.metadata.setExpiry(ask(), at.productId, on), 'missing');
      for (const bad of ['2027-02-30', 'tomorrow', '1999-01-01', '2027-1-1']) await fails(m.setExpiry(ask(), at.productId, bad), 'invalid');
      await m.setExpiry(ask(), at.productId, on);
      await fails(m.setExpiry(ask(), at.productId, on), 'conflict');
      expect((await t.viewer.metadata.getPublished(at.productId)).expiresOn).toBe(on);
      expect((await t.viewer.metadata.listProducts(t.ws))[0].expiresOn).toBe(on);
      await m.setExpiry(ask(), at.productId, null);
      expect((await t.viewer.metadata.listProducts(t.ws))[0].expiresOn).toBeUndefined();
      expect((await t.events()).filter((e) => e.action === 'product.expiry').map((e) => e.details)).toEqual([{ on }, {}]);
    });
    it('is of one version: the next is published with its own, or none', async () => {
      const t = await team(make), at = await t.draft(), m = t.engineer.metadata;
      const publish = async (d: DraftAt, on?: string) => { await t.submit(d); await m.recordReview(ask(), d, { kind: 'question', item: 'q1' }, true); return m.publish(ask(), d, on); };
      await fails(publish(at, '2027-02-30'), 'invalid');
      expect(await m.publish(ask(), at, '2027-01-31')).toEqual({ version: 1 });
      expect((await m.getPublished(at.productId)).expiresOn).toBe('2027-01-31');
      const next = await t.draft(await t.content(doc(), 'region\nsouth'), t.analyst, at.productId);
      expect((await m.listProducts(t.ws))[0].expiresOn).toBe('2027-01-31');
      await publish(next);
      expect((await m.getPublished(at.productId)).expiresOn).toBeUndefined();
      expect((await t.events()).filter((e) => e.action === 'version.publish').map((e) => e.details.expires)).toEqual(['2027-01-31', undefined]);
    });
  });

  describe(`${name}: the audit log`, () => {
    it('has one event for each action, numbered without a gap, with who, their role then and the request', async () => {
      const t = await team(make), at = await t.draft();
      await t.submit(at);
      await t.engineer.metadata.recordReview({ requestId: 'review-1' }, at, { kind: 'question', item: 'q1' }, true);
      await t.engineer.metadata.publish({ requestId: 'publish-1' }, at);
      await t.owner.metadata.setRole(ask(), t.ws, t.userId('engineer'), 'viewer');
      const log = await t.events();
      expect(log.map((e) => e.seq)).toEqual(log.map((_, i) => i + 1));
      expect(log.map((e) => e.action)).toEqual(['workspace.create', ...['', '', '', ''].flatMap(() => ['member.invite', 'member.add']), 'draft.create', 'draft.submit', 'review.record', 'version.publish', 'member.role']);
      expect(log[12]).toMatchObject({ workspaceId: t.ws, requestId: 'publish-1', actor: { kind: 'person', id: t.userId('engineer') }, roleAtTime: 'engineer', target: { kind: 'version', id: at.productId, version: 1 }, details: { charts: 1, questions: 1, columns: 1, checks: 1, ownWork: false, selfVerified: false } });
      expect((await t.owner.metadata.auditLog(t.ws, { after: 12, limit: 1 })).map((e) => e.seq)).toEqual([13]);
      expect((await t.owner.metadata.auditLog(t.ws, { before: Number.MAX_SAFE_INTEGER, limit: 2 })).map((e) => e.seq)).toEqual([13, 14]);
      expect((await t.owner.metadata.auditLog(t.ws, { before: 3, limit: 50 })).map((e) => e.seq)).toEqual([1, 2]);
    });
    it('says when an agent saved', async () => {
      const t = await team(make), at = await t.draft();
      await t.analyst.metadata.saveDraft(ask('agent'), at, await t.content());
      expect((await t.events()).at(-1)).toMatchObject({ action: 'draft.save', actor: { kind: 'agent', id: t.userId('analyst') } });
    });
    it('succeeds or fails together with the action', async () => {
      // An ID that is a sentence is allowed in a draft, but never in the log.
      const t = await team(make), at = await t.draft(await t.content(doc((m) => { m.questions = [question('Who is Jane Doe')]; })));
      const before = await t.events();
      await fails(t.engineer.metadata.recordReview(ask(), at, { kind: 'question', item: 'Who is Jane Doe' }, true), 'invalid');
      expect((await t.engineer.metadata.getDraft(at.productId)).reviews).toEqual([]);
      await fails(t.owner.metadata.invite({ requestId: 'not an id' }, t.ws, { email: t.mail('new'), role: 'viewer' }), 'invalid');
      expect(await t.owner.metadata.listInvites(t.ws)).toEqual([]);
      expect(await t.events()).toEqual(before);
    });
    it('says how many columns that may say who someone is were included', async () => {
      const t = await team(make);
      await t.draft(await t.content(doc((m) => { m.datasets[0].columns.push({ name: 'email', type: 'VARCHAR', personal: true }); })));
      expect((await t.events()).at(-1)!.details).toMatchObject({ columns: 2, personal: 1 });
    });
    it('holds nothing of what was saved, and can\'t be changed through what it gives back', async () => {
      const t = await team(make), at = await t.draft();
      await t.publish(at);
      const log = await t.events(), text = JSON.stringify(log);
      for (const word of ['north', 'region', 'How many', 'Orders', 'orders.csv', 'Sales team', ' name', '@']) expect(text).not.toContain(word);
      log[0].action = 'workspace.delete';
      expect((await t.events())[0].action).toBe('workspace.create');
    });
    it('ends with the workspace, which nobody can open after', async () => {
      const t = await team(make), given = await t.content(), at = await t.draft(given);
      await t.publish(at);
      await t.owner.metadata.setPublic(ask(), at.productId, true);
      await t.owner.metadata.deleteWorkspace(ask(), t.ws);
      expect(await t.owner.metadata.listWorkspaces()).toEqual([]);
      await fails(t.events(), 'missing');
      await fails(t.outsider.metadata.getPublished(at.productId), 'missing');
      await fails(t.outsider.snapshots.open(t.ws, given.snapshots[0].sha256), 'missing');
    });
  });

  describe(`${name}: discussion`, () => {
    const card = { title: 'Rows by region', spec: { mark: 'bar' as const, x: { field: 'region' }, y: { measure: 'rows' } }, filters: [{ field: 'region', keep: ['north'] }] };
    const notices = async (who: Stores, ws: string) => (await who.metadata.listNotices(ws)).items.map((n) => n.kind);
    const published = async () => { const t = await team(make), at = await t.draft(); await t.publish(at); return { ...t, at, product: at.productId }; };

    it('a mention reaches the person named, and a reply who took part', async () => {
      const t = await published();
      const { threadId } = await t.viewer.metadata.addComment(ask(), t.product, { version: 1, chart: 'c1' }, { text: '@Engineer why?', mentions: [t.userId('engineer')], card });
      const [n] = (await t.engineer.metadata.listNotices(t.ws)).items;
      expect(n).toMatchObject({ kind: 'mention', threadId, chart: 'c1', version: 1, productTitle: 'Orders', by: { userId: t.userId('viewer') }, read: false, text: '@Engineer why?' });
      await t.engineer.metadata.addComment(ask(), t.product, { version: 1, thread: threadId }, { text: 'Because.' });
      expect((await notices(t.viewer, t.ws))[0]).toBe('reply');
      const [thread] = await t.viewer.metadata.listThreads(t.product);
      expect(thread).toMatchObject({ id: threadId, chart: 'c1', version: 1, draft: false });
      expect(thread.comments.map((c) => c.text)).toEqual(['@Engineer why?', 'Because.']);
      expect(thread.comments[0].card).toEqual({ version: 1, draft: false, state: 'published', content: card });
      // Nobody is told of what they did.
      expect(await notices(t.engineer, t.ws)).not.toContain('reply');
    });
    it('a viewer is not told of, and can\'t read, a draft\'s thread', async () => {
      const t = await team(make), at = await t.draft(), m = t.viewer.metadata;
      await t.engineer.metadata.addComment(ask(), at.productId, { version: 1 }, { text: '@Viewer look', mentions: [t.userId('viewer')] });
      expect(await m.listThreads(at.productId)).toEqual([]);
      expect(await m.listNotices(t.ws)).toEqual({ unread: 0, items: [] });
      await fails(m.addComment(ask(), at.productId, { version: 1 }, { text: 'hi' }), 'missing');
      await fails(t.outsider.metadata.listThreads(at.productId), 'missing');
      await fails(t.outsider.metadata.listPeople(t.ws), 'missing');
    });
    it('any member sees who can be mentioned', async () => {
      const t = await team(make);
      expect((await t.viewer.metadata.listPeople(t.ws)).map((p) => p.userId).sort()).toEqual(['owner', 'engineer', 'analyst', 'other', 'viewer'].map(t.userId).sort());
    });
    it('tells who may check of a draft, and everyone of a published version, but never who did it', async () => {
      const t = await team(make), at = await t.draft();
      expect(await notices(t.engineer, t.ws)).toEqual(['promoted']);
      expect(await notices(t.owner, t.ws)).toEqual(['promoted']);
      for (const who of [t.analyst, t.other, t.viewer]) expect(await notices(who, t.ws)).toEqual([]);
      await t.publish(at);
      expect(await notices(t.viewer, t.ws)).toEqual(['published']);
      expect((await notices(t.engineer, t.ws)).filter((k) => k === 'published')).toEqual([]);
    });
    it('marks as read only your own', async () => {
      const t = await published(), m = t.viewer.metadata;
      const { items, unread } = await m.listNotices(t.ws);
      expect(unread).toBe(1);
      await t.engineer.metadata.markRead(t.ws, [items[0].id]);
      expect((await m.listNotices(t.ws)).unread).toBe(1);
      await m.markRead(t.ws, [items[0].id]);
      expect((await m.listNotices(t.ws)).items[0].read).toBe(true);
      await t.analyst.metadata.markRead(t.ws);
      expect((await t.analyst.metadata.listNotices(t.ws)).unread).toBe(0);
    });
    it('keeps a card on its version, and says when that is withdrawn', async () => {
      const t = await published();
      await t.viewer.metadata.addComment(ask(), t.product, { version: 1, chart: 'c1' }, { text: 'As of now', card });
      const next = await t.draft(undefined, t.analyst, t.product);
      await t.publish(next);
      const cardNow = async (who: Stores) => (await who.metadata.listThreads(t.product))[0].comments[0].card;
      expect(await cardNow(t.viewer)).toMatchObject({ version: 1, state: 'published', content: card });
      await t.owner.metadata.withdraw(ask(), t.product, 1);
      expect(await cardNow(t.viewer)).toEqual({ version: 1, draft: false, state: 'withdrawn' });
      expect(await cardNow(t.engineer)).toMatchObject({ state: 'withdrawn', content: card });
    });
    it('a deleted draft takes its threads and cards with it', async () => {
      const t = await published();
      const { threadId } = await t.viewer.metadata.addComment(ask(), t.product, { version: 1 }, { text: 'A question' });
      const next = await t.draft(undefined, t.analyst, t.product);
      await t.engineer.metadata.addComment(ask(), t.product, { version: 2, thread: threadId }, { text: 'Draft says otherwise', card });
      await t.engineer.metadata.addComment(ask(), t.product, { version: 2 }, { text: 'Only on the draft' });
      await t.analyst.metadata.deleteDraft(ask(), next);
      const threads = await t.engineer.metadata.listThreads(t.product);
      expect(threads).toHaveLength(1);
      expect(threads[0].comments[1].card).toEqual({ version: 2, draft: true, state: 'deleted' });
    });
    it('refuses what isn\'t there or can\'t be stored', async () => {
      const t = await published(), m = t.viewer.metadata, say = (given: Parameters<typeof m.addComment>[3], at: Parameters<typeof m.addComment>[2] = { version: 1 }) => m.addComment(ask(), t.product, at, given);
      await fails(say({ text: '  ' }), 'invalid');
      await fails(say({ text: 'x'.repeat(4001) }), 'invalid');
      await fails(say({ text: 'x', mentions: [uuid('nobody')] }), 'invalid');
      await fails(say({ text: 'x', card: { ...card, rows: [[1]] } as never }), 'invalid');
      await fails(say({ text: 'x' }, { version: 1, chart: 'none' }), 'missing');
      await fails(say({ text: 'x' }, { version: 1, thread: uuid('none') }), 'missing');
      await fails(say({ text: 'x' }, { version: 9 }), 'missing');
      await fails(m.addComment(ask('agent'), t.product, { version: 1 }, { text: 'x' }), 'refused');
      expect(await m.listThreads(t.product)).toEqual([]);
    });
    it('writes down that someone commented, never what', async () => {
      const t = await published();
      await t.viewer.metadata.addComment(ask(), t.product, { version: 1 }, { text: 'Secret words', mentions: [t.userId('owner')] });
      const last = (await t.events()).at(-1)!;
      expect(last).toMatchObject({ action: 'comment.add', details: { chart: false, card: false, mentions: 1 } });
      expect(JSON.stringify(last)).not.toContain('Secret');
    });
  });

  describe(`${name}: files`, () => {
    it('are named by the SHA-256 of their bytes, once', async () => {
      const t = await team(make), a = await t.analyst.snapshots.save(t.ws, bytes('abc'));
      expect(a).toEqual({ sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', bytes: 3 });
      expect(await t.engineer.snapshots.save(t.ws, bytes('abc'))).toEqual(a);
    });
    it('are not opened when their bytes changed', async () => {
      const t = await team(make), given = await t.content(), file = given.snapshots[0].sha256;
      await t.publish(await t.draft(given));
      await t.cloud.damage(t.ws, file);
      await fails(t.viewer.snapshots.open(t.ws, file), 'damaged');
    });
    it('can be deleted only while nothing names them', async () => {
      const t = await team(make), given = await t.content(), at = await t.draft(given);
      await fails(t.owner.snapshots.delete(t.ws, given.snapshots[0].sha256), 'conflict');
      const loose = await t.analyst.snapshots.save(t.ws, bytes('given up'));
      await fails(t.viewer.snapshots.delete(t.ws, loose.sha256), 'refused');
      await t.analyst.snapshots.delete(t.ws, loose.sha256);
      await fails(t.analyst.metadata.saveDraft(ask(), at, { metadata: doc(), snapshots: [{ datasetId: 'main', ...loose }] }), 'missing');
    });
    it('go when a draft no longer names them, and stay when a version does', async () => {
      const t = await team(make), first = await t.content(), at = await t.draft(first);
      const now = await t.analyst.metadata.saveDraft(ask(), at, await t.content(doc(), 'region\nsouth'));
      await fails(t.draft(first), 'missing');
      await t.publish(now);
      const next = await t.draft(await t.content(doc(), 'region\nsouth'), t.analyst, at.productId);
      await t.analyst.metadata.deleteDraft(ask(), next);
      const v1 = await t.viewer.metadata.getPublished(at.productId);
      expect(await t.viewer.snapshots.open(t.ws, v1.snapshots[0].sha256)).toEqual(bytes('region\nsouth'));
    });
    it('in one workspace say nothing about another', async () => {
      const t = await team(make), given = await t.content();
      await t.draft(given);
      const mine = (await t.outsider.metadata.createWorkspace(ask(), 'Mine')).id;
      await fails(t.outsider.snapshots.open(mine, given.snapshots[0].sha256), 'missing');
      await fails(t.outsider.metadata.createDraft(ask(), mine, given), 'missing');
    });
  });
}
