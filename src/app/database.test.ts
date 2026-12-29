// The database, asked directly by people who go around the app. The app's own checks are never in the way here.
import { beforeAll, describe, expect, it } from 'vitest';
import { readMetadata, type ProductMetadata } from '../core/metadata';
import { MAY } from '../core/roles';
import { review } from '../core/stores.contract';
import { localDatabase, type LocalDatabase, type SignedIn } from './__fixtures__/localDatabase';

let local: LocalDatabase;
beforeAll(async () => { local = await localDatabase(); }, 60_000);

const TABLES = ['workspaces', 'members', 'invites', 'works', 'connections', 'products', 'versions', 'version_files', 'origins', 'reviews', 'submissions', 'sql_evidence', 'sign_offs', 'flags', 'visits', 'measures', 'contracts', 'datasets', 'source_files', 'dataset_pipelines', 'audit_events', 'threads', 'comments', 'comment_cards', 'notifications'];
const HASH = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', OTHER = 'a'.repeat(64);
const doc = (): ProductMetadata => ({
  v: 1, made: { format: 1, compiler: 1, pack: { id: 'generic', version: 1 } }, datasets: [{ id: 'main', name: 'orders.csv', columns: [{ name: 'region', type: 'VARCHAR' }] }],
  brief: [{ id: 'category', value: 'region', confirmed: true, by: 'user' }],
  layout: { tiles: [{ id: 'c1', source: { kind: 'chart' }, patch: { mark: 'bar', x: { field: 'region' }, y: { measure: 'rows' } }, takeaway: { text: 'Words.' }, datasetId: 'main' }] },
  questions: [{ id: 'q1', datasetId: 'main', question: 'How many?', title: 'Rows', explanation: '', chart: { mark: 'number', y: { measure: 'rows' } } }],
});

/** Runs one statement as someone, and gives its rows or its error's code. */
const sql = (who: SignedIn | null, text: string, values: unknown[] = [], operation = '') =>
  local.as(who, (tx) => tx.query<Record<string, any>>(text, values), operation).then((r) => ({ rows: r.rows, count: r.affectedRows ?? r.rows.length, code: '' }), (e: { code: string; message: string }) => ({ rows: [], count: 0, code: e.code, message: e.message }));
const call = async (who: SignedIn | null, name: string, args: Record<string, unknown> = {}) => local.client(who).rpc(name, args) as unknown as Promise<{ data: any; error: { code: string; message: string } | null }>;
const act = (who: SignedIn, name: string, args: Record<string, unknown> = {}, by = 'person') => call(who, name, { request_id: 'r1', acted_by: by, ...args });
const upload = (who: SignedIn | null, path: string, bucket = 'snapshots') => sql(who, `insert into storage.objects (bucket_id, name, metadata) values ($1, $2, '{"size": 3}')`, [bucket, path], 'storage.object.upload');

async function team() {
  const someone = async (name: string, more: Partial<SignedIn> = {}): Promise<SignedIn> => { const p = { userId: crypto.randomUUID(), name, email: `${name}-${crypto.randomUUID()}@example.com`, ...more }; await local.signUp(p); return p; };
  const owner = await someone('Olive'), engineer = await someone('Eve'), analyst = await someone('Ana'), viewer = await someone('Vic'), outsider = await someone('Otto'), guest = await someone('Guest', { anonymous: true });
  const ws: string = (await act(owner, 'create_workspace', { name: 'Team' })).data.id;
  for (const [p, role] of [[engineer, 'engineer'], [analyst, 'analyst'], [viewer, 'viewer']] as const) await act(p, 'join_workspace', { invitation: (await act(owner, 'invite', { workspace: ws, address: p.email, new_role: role })).data.id });
  const files = [{ datasetId: 'main', sha256: HASH, bytes: 3 }];
  await upload(analyst, `${ws}/${HASH}`);
  const made = await act(analyst, 'create_draft', { workspace: ws, metadata: doc(), files });
  expect(made.error).toBeNull();
  const product: string = made.data.productId, at = { product, revision: 1 };
  const submit = async (who = analyst) => { const { sql, ...rest } = review({ metadata: doc(), snapshots: files }); expect((await act(who, 'submit_draft', { ...at, ...rest, evidence: sql, note: 'What is new' })).error).toBeNull(); };
  const publish = async () => { if (!(await call(engineer, 'get_draft', { product })).data.submitted) await submit(); await act(engineer, 'record_review', { ...at, kind: 'question', item: 'q1', ok: true }); expect((await act(engineer, 'publish_draft', at)).error).toBeNull(); };
  return { owner, engineer, analyst, viewer, outsider, guest, ws, product, at, files, submit, publish };
}

describe('What the database lets anyone touch', () => {
  it('every table has row-level security, and none can be written to directly', async () => {
    const { rows } = await local.db.query<{ t: string; rls: boolean; role: string; can: string[] }>(`
      select c.relname as t, c.relrowsecurity as rls, r.role, array_agg(p.p order by p.p) filter (where has_table_privilege(r.role, c.oid, p.p)) as can
      from pg_class c, (values ('anon'), ('authenticated')) r(role), (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger')) p(p)
      where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm') and c.relname <> 'shares' group by 1, 2, 3`);
    expect(rows.map((r) => r.t).filter((t, i, all) => all.indexOf(t) === i).sort()).toEqual([...TABLES].sort());
    for (const r of rows) expect(r, `${r.t} for ${r.role}`).toMatchObject({ rls: true, can: r.role === 'anon' ? null : ['select'] });
    const secret = await local.db.query<{ n: string }>(`select c.relname as n from pg_class c where relnamespace = 'private'::regnamespace and relkind = 'r' and (has_table_privilege('authenticated', c.oid, 'select') or not relrowsecurity)`);
    expect(secret.rows).toEqual([]);
  });
  it('a guest may call nothing, and the inner functions can\'t be called', async () => {
    const { rows } = await local.db.query<{ s: string; n: string; anon: boolean; person: boolean }>(`select pronamespace::regnamespace::text as s, proname as n, has_function_privilege('anon', oid, 'execute') as anon, has_function_privilege('authenticated', oid, 'execute') as person from pg_proc where pronamespace in ('public'::regnamespace, 'private'::regnamespace)`);
    expect(rows.filter((r) => r.anon).map((r) => r.n).sort()).toEqual([]);
    expect(rows.filter((r) => r.person && r.s === 'private').map((r) => r.n).sort()).toEqual(['at_least', 'fail', 'is_shared', 'may', 'may_be_present', 'may_delete_file', 'may_list', 'may_open', 'may_open_file', 'may_review', 'may_see_card', 'may_see_comment', 'may_see_contract', 'may_see_flag', 'may_see_thread', 'may_upload', 'me', 'not_allowed', 'not_here', 'role_in', 'share_files_of_mine', 'share_space_left', 'shares_of_mine']);
  });
  it('every function that runs with more rights has a fixed search path', async () => {
    const { rows } = await local.db.query(`select proname from pg_proc where pronamespace in ('public'::regnamespace, 'private'::regnamespace) and prosecdef and not coalesce(proconfig @> array['search_path=""'], false)`);
    expect(rows).toEqual([]);
  });
  it('has the same roles as the app', async () => {
    const { rows } = await local.db.query<{ act: string; lowest: string; own: string | null; person_only: boolean }>('select * from private.may');
    expect(Object.fromEntries(rows.map(({ act: a, lowest, own, person_only }) => [a, { least: lowest, ...(own ? { own } : {}), ...(person_only ? { personOnly: true } : {}) }]))).toEqual(MAY);
  });
});

describe('Going around the app', () => {
  it('an outsider, a guest and an account without a name read no row of any table', async () => {
    const t = await team();
    await t.publish();
    for (const table of TABLES) {
      expect((await sql(t.outsider, `select * from public.${table}`)).rows, table).toEqual([]);
      expect((await sql(t.guest, `select * from public.${table}`)).rows, table).toEqual([]);
      expect((await sql(null, `select * from public.${table}`)).code, table).toBe('42501');
    }
  });
  it('a viewer reads no draft, whichever table they ask', async () => {
    const t = await team();
    await t.submit();
    for (const table of ['products', 'versions', 'version_files', 'reviews', 'submissions', 'sql_evidence', 'sign_offs', 'audit_events']) expect((await sql(t.viewer, `select * from public.${table}`)).rows, table).toEqual([]);
    expect((await sql(t.viewer, 'select user_id from public.members')).rows).toEqual([{ user_id: t.viewer.userId }]);
    expect((await sql(t.analyst, 'select version from public.versions')).rows).toEqual([{ version: 1 }]);
    await t.publish();
    expect((await sql(t.viewer, 'select state from public.versions')).rows).toEqual([{ state: 'published' }]);
  });
  it('nobody reads what someone else is working on, not even an Owner', async () => {
    const t = await team();
    expect((await act(t.viewer, 'save_work', { workspace: t.ws, metadata: doc() })).error).toBeNull();
    expect((await sql(t.viewer, 'select 1 from public.works')).rows).toHaveLength(1);
    for (const who of [t.owner, t.engineer, t.outsider]) expect((await sql(who, 'select * from public.works')).rows).toEqual([]);
    expect((await act(t.viewer, 'save_work', { workspace: t.ws, metadata: { ...doc(), rows: [] } })).error!.code).toBe('PT422');
  });
  it('someone removed reads nothing from their next request on', async () => {
    const t = await team();
    await t.publish();
    expect((await sql(t.viewer, 'select 1 from public.versions')).rows).toHaveLength(1);
    await act(t.owner, 'remove_member', { workspace: t.ws, person: t.viewer.userId });
    for (const table of TABLES) expect((await sql(t.viewer, `select * from public.${table}`)).rows, table).toEqual([]);
  });
  it('nobody writes to a table, not even an Owner', async () => {
    const t = await team();
    for (const text of [
      `insert into public.members (workspace_id, user_id, name, role) values ('${t.ws}', '${t.outsider.userId}', 'x', 'owner')`,
      `update public.members set role = 'owner'`, `update public.versions set state = 'published'`, `delete from public.audit_events`, `update public.workspaces set events = 0`,
      `insert into public.audit_events (workspace_id, seq, request_id, actor_kind, action, target_kind, target_id, details) values ('${t.ws}', 99, 'r', 'system', 'a.b', 'workspace', '${t.ws}', '{}')`,
      'truncate public.audit_events', 'select * from private.metadata_schemas', `select private.record('${t.ws}', 'r', 'person', 'owner', 'a.b', 'workspace', '${t.ws}', null, '{}')`,
    ]) for (const who of [t.owner, t.outsider]) expect((await sql(who, text)).code, text).toBe('42501');
  });
  it('an audit event and a published version can\'t be changed by the server\'s own key or the table\'s owner', async () => {
    const t = await team();
    await t.publish();
    for (const role of ['service_role', 'postgres']) for (const text of [
      `update public.audit_events set action = 'x.y' where workspace_id = '${t.ws}'`, `delete from public.audit_events where workspace_id = '${t.ws}'`, 'truncate public.audit_events',
      `update public.versions set metadata = '{}' where product_id = '${t.product}'`, `update public.versions set state = 'draft', published_at = null, published_by = null, own_work = null where product_id = '${t.product}'`, `delete from public.versions where product_id = '${t.product}'`,
      `delete from public.reviews where product_id = '${t.product}'`, `update public.version_files set sha256 = '${OTHER}' where product_id = '${t.product}'`, `insert into public.reviews (product_id, version, kind, item, by_id, by_name) values ('${t.product}', 1, 'text', 'c1', gen_random_uuid(), 'x')`,
      `update public.submissions set release_note = 'x' where product_id = '${t.product}'`, `delete from public.submissions where product_id = '${t.product}'`, `update public.sql_evidence set sql = '[]' where product_id = '${t.product}'`, `delete from public.sql_evidence where product_id = '${t.product}'`,
      `update public.sign_offs set self_verified = true where product_id = '${t.product}'`, `delete from public.sign_offs where product_id = '${t.product}'`,
    ]) await expect(local.db.transaction(async (tx) => { await tx.exec(`set local role ${role}`); await tx.exec(text); }), `${role}: ${text}`).rejects.toThrow(/never changed|never changes|permission denied for schema private/);
  });
  it('a reader of a published version reads none of its review, notes or SQL, and a purge deletes only the SQL', async () => {
    const t = await team(), REVIEW = ['submissions', 'sql_evidence', 'sign_offs'], rows = async (who: SignedIn) => Promise.all(REVIEW.map(async (x) => (await sql(who, `select * from public.${x}`)).rows.length));
    await t.publish();
    await act(t.owner, 'set_public', { product: t.product, is_public: true });
    for (const who of [t.viewer, t.outsider, t.guest]) { expect(await rows(who)).toEqual([0, 0, 0]); expect((await call(who, 'get_review', { product: t.product, version: 1 })).error!.code).toBe('PT404'); }
    for (const who of [t.analyst, t.engineer, t.owner]) expect(await rows(who)).toEqual([1, 1, 1]);
    expect(JSON.stringify((await call(t.viewer, 'get_published', { product: t.product })).data)).not.toMatch(/What is new|SELECT/);
    await act(t.owner, 'purge_version', { product: t.product, version: 1 });
    expect(await rows(t.owner)).toEqual([1, 0, 1]);
    for (const text of [`delete from public.sign_offs where product_id = '${t.product}'`, `update public.submissions set artifact = null, sql_sha256 = null where product_id = '${t.product}'`, `insert into public.sql_evidence values ('${t.product}', 1, '[]')`]) await expect(local.db.exec(text)).rejects.toThrow(/never changes/);
    expect((await act(t.owner, 'delete_workspace', { workspace: t.ws })).error).toBeNull();
    for (const x of REVIEW) expect((await local.db.query(`select 1 from public.${x} where product_id = $1`, [t.product])).rows).toEqual([]);
  });
  it('nobody writes a flag or a visit directly, a reader reads only their own questions, and a published version\'s flags stay', async () => {
    const t = await team(), found = [{ kind: 'rows_dropped', item: 'silver', severity: 'warning', title: 'Left out 3 rows' }], { sql: evidence, flags: _, ...rest } = review({ metadata: doc(), snapshots: t.files });
    await act(t.analyst, 'submit_draft', { ...t.at, ...rest, evidence, flags: found });
    expect((await sql(t.viewer, 'select * from public.flags')).rows).toEqual([]);
    expect((await sql(t.analyst, 'select title from public.flags')).rows).toEqual([{ title: 'Left out 3 rows' }]);
    await t.publish();
    const asks = async (who: SignedIn, question: string) => (await act(who, 'send_question', { product: t.product, version: 1, question })).data.id as string;
    const mine = await asks(t.viewer, 'Who buys most?'), theirs = await asks(t.engineer, 'Why?');
    expect((await sql(t.viewer, 'select id, title from public.flags')).rows).toEqual([{ id: mine, title: 'Who buys most?' }]);
    await call(t.viewer, 'mark_seen', { product: t.product, version: 1 });
    expect((await sql(t.viewer, 'select version from public.visits')).rows).toEqual([{ version: 1 }]);
    for (const who of [t.owner, t.engineer, t.outsider, t.guest]) expect((await sql(who, 'select * from public.visits')).rows).toEqual([]);
    for (const text of [`update public.flags set status = 'resolved'`, 'delete from public.flags', `insert into public.visits values ('${t.product}', '${t.ws}', '${t.owner.userId}', 1)`, `select private.take_found('${t.product}', 1, '[]')`, `update public.workspaces set four_eyes = false`]) for (const who of [t.owner, t.viewer]) expect((await sql(who, text)).code, text).toBe('42501');
    for (const role of ['service_role', 'postgres']) for (const text of [`update public.flags set title = 'x' where product_id = '${t.product}' and source = 'check'`, `delete from public.flags where product_id = '${t.product}'`, `update public.flags set source = 'check', by_id = null where id = '${mine}'`,
      `insert into public.flags (product_id, version, source, kind, severity, title) values ('${t.product}', 1, 'check', 'fan_out', 'info', 'x')`]) await expect(local.db.transaction(async (tx) => { await tx.exec(`set local role ${role}`); await tx.exec(text); }), `${role}: ${text}`).rejects.toThrow(/never changes|permission denied/);
    // Someone removed reads not even their own.
    await act(t.owner, 'remove_member', { workspace: t.ws, person: t.viewer.userId });
    for (const table of ['flags', 'visits']) expect((await sql(t.viewer, `select * from public.${table}`)).rows).toEqual([]);
    expect(theirs).not.toBe(mine);
    expect((await act(t.owner, 'delete_workspace', { workspace: t.ws })).error).toBeNull();
    for (const table of ['flags', 'visits']) expect((await local.db.query(`select 1 from public.${table} where product_id = $1`, [t.product])).rows).toEqual([]);
  });
  it('an error blocks a version, and a different reviewer is required, whoever goes around the app', async () => {
    const t = await team(), { sql: evidence, flags: _, ...rest } = review({ metadata: doc(), snapshots: t.files }), found = [{ kind: 'fan_out', item: 'silver', severity: 'error', title: 'More rows' }];
    // An app from before there were checks can't leave them out.
    expect((await act(t.engineer, 'submit_draft', { ...t.at, ...rest, evidence })).error).toMatchObject({ code: 'PT422', message: expect.stringMatching(/Reload/) });
    expect((await act(t.engineer, 'submit_draft', { ...t.at, ...rest, evidence, flags: found })).error).toBeNull();
    await act(t.engineer, 'record_review', { ...t.at, kind: 'question', item: 'q1', ok: true });
    expect((await act(t.engineer, 'publish_draft', t.at)).error).toMatchObject({ code: 'PT422' });
    const [{ id }] = (await call(t.owner, 'list_flags', { product: t.product })).data;
    expect((await act(t.engineer, 'override_flag', { flag: id, note: 'x' })).error!.code).toBe('PT403');
    expect((await act(t.owner, 'override_flag', { flag: id, note: null })).error!.code).toBe('PT422');
    await act(t.owner, 'override_flag', { flag: id, note: 'Known' });
    await act(t.owner, 'set_four_eyes', { workspace: t.ws, different_reviewer: true });
    expect((await act(t.engineer, 'publish_draft', t.at)).error!.code).toBe('PT403');
    expect((await act(t.owner, 'publish_draft', t.at)).error).toBeNull();
    // A public version says why it was let through, to anyone who may read it.
    await act(t.owner, 'set_public', { product: t.product, is_public: true });
    expect((await call(t.outsider, 'get_published', { product: t.product })).data.overrides).toMatchObject([{ note: 'Known' }]);
    expect((await act(t.outsider, 'send_question', { product: t.product, version: 1, question: 'Why?' })).error!.code).toBe('PT404');
  });
  it('nobody can say they are the system, or an agent that publishes', async () => {
    const t = await team();
    expect((await act(t.analyst, 'save_draft', { ...t.at, metadata: doc(), files: t.files }, 'system')).error!.code).toBe('PT422');
    expect((await act(t.engineer, 'publish_draft', t.at, 'agent')).error!.code).toBe('PT403');
    expect((await call(t.engineer, 'publish_draft', { request_id: 'r', acted_by: null, ...t.at })).error).not.toBeNull();
  });
  it('a name someone gives themselves is not the one that signs a version', async () => {
    const t = await team();
    t.engineer.name = 'Olive';
    await t.publish();
    expect((await call(t.viewer, 'get_published', { product: t.product })).data.publishedBy.name).toBe('Eve');
  });
  it('an invitation is only for an address that was confirmed, whatever someone says theirs is', async () => {
    const t = await team(), { id } = (await act(t.owner, 'invite', { workspace: t.ws, address: 'New@Example.com', new_role: 'owner' })).data;
    // The claim in a request isn't the account's address, and an address nobody confirmed proves nothing.
    const liar = { ...t.outsider, email: 'new@example.com' };
    expect((await call(liar, 'my_invites')).data).toEqual([]);
    expect((await act(liar, 'join_workspace', { invitation: id })).error!.code).toBe('PT404');
    await local.db.query(`update auth.users set email = 'new@example.com', email_confirmed_at = null where id = $1`, [t.outsider.userId]);
    expect((await act(t.outsider, 'join_workspace', { invitation: id })).error!.code).toBe('PT404');
    expect((await sql(t.outsider, 'select * from public.invites')).rows).toEqual([]);
    expect((await sql(t.engineer, 'select * from public.invites')).rows).toEqual([]);
    await local.db.query(`update auth.users set email_confirmed_at = now() where id = $1`, [t.outsider.userId]);
    expect((await act(t.outsider, 'join_workspace', { invitation: id })).data.id).toBe(t.ws);
    await local.db.query('update auth.users set email = null where id = $1', [t.outsider.userId]);
  });
  it('a guest account can\'t make a workspace, or read what is public', async () => {
    const t = await team();
    await t.publish();
    await act(t.owner, 'set_public', { product: t.product, is_public: true });
    expect((await call(t.outsider, 'get_published', { product: t.product })).data.version).toBe(1);
    expect((await call(t.guest, 'get_published', { product: t.product })).error!.code).toBe('PT404');
    expect((await act(t.guest, 'create_workspace', { name: 'Mine' })).error!.code).toBe('PT403');
    const read = (await call(t.outsider, 'get_published', { product: t.product })).data;
    expect(read.reviews).toHaveLength(1);
    expect(read.snapshots).toHaveLength(1);
    // What is public is that version, to someone who has its link. Nobody can list what is public, in any workspace.
    for (const table of TABLES) expect((await sql(t.outsider, `select * from public.${table}`)).rows, table).toEqual([]);
  });
  it('an account makes 10 workspaces at most, and can\'t be deleted while it is in one', async () => {
    const t = await team();
    for (let i = 0; i < 9; i++) expect((await act(t.owner, 'create_workspace', { name: `W${i}` })).error).toBeNull();
    expect((await act(t.owner, 'create_workspace', { name: 'One more' })).error!.message).toMatch(/10 workspaces/);
    await expect(local.db.query('delete from auth.users where id = $1', [t.owner.userId])).rejects.toThrow(/foreign key/);
  });
});

describe('Discussion, asked for directly', () => {
  const card = () => ({ title: 'Rows by region', spec: { mark: 'bar', x: { field: 'region' }, y: { measure: 'rows' } }, filters: [] as unknown[] });
  const comment = (t: { product: string }, who: SignedIn, more: Record<string, unknown> = {}) => act(who, 'add_comment', { product: t.product, version: 1, body: 'Look at this', ...more });
  const rows = async (who: SignedIn, table: string) => (await sql(who, `select * from public.${table}`)).rows;

  it('a viewer can\'t read a draft\'s thread, card or notification, by table or by function', async () => {
    const t = await team();
    const made = await comment(t, t.engineer, { card: card(), mentions: [t.viewer.userId, t.analyst.userId] });
    expect(made.error).toBeNull();
    for (const table of ['threads', 'comments', 'comment_cards', 'notifications']) expect(await rows(t.viewer, table), table).toEqual([]);
    expect((await call(t.viewer, 'list_threads', { product: t.product })).data).toEqual([]);
    expect((await call(t.viewer, 'list_notifications', { workspace: t.ws })).data).toEqual({ unread: 0, items: [] });
    expect((await comment(t, t.viewer)).error!.code).toBe('PT404');
    expect((await comment(t, t.viewer, { thread: made.data.threadId })).error!.code).toBe('PT404');
    expect(await rows(t.analyst, 'comment_cards')).toHaveLength(1);
  });
  it('a card attached from a later draft says only that there is one', async () => {
    const t = await team();
    await t.publish();
    const started = await comment(t, t.viewer);
    const next = await act(t.engineer, 'create_draft', { workspace: t.ws, product: t.product, metadata: doc(), files: t.files });
    expect(next.error).toBeNull();
    expect((await comment(t, t.engineer, { thread: started.data.threadId, version: 2, card: card() })).error).toBeNull();
    const seen = (await call(t.viewer, 'list_threads', { product: t.product })).data[0].comments[1];
    expect(seen.card).toEqual({ version: 2, draft: true, state: 'draft' });
    expect(await rows(t.viewer, 'comment_cards')).toEqual([]);
    expect((await call(t.engineer, 'list_threads', { product: t.product })).data[0].comments[1].card.content).toEqual(card());
  });
  it('a card holds settings and filters, and nothing that could carry rows', async () => {
    const t = await team();
    for (const bad of [{ ...card(), rows: [[1]] }, { ...card(), spec: { ...card().spec, data: [{ region: 'north' }] } }, { ...card(), filters: [{ field: 'region', values: ['x'] }] }, { title: 'x' }, []]) {
      expect((await comment(t, t.engineer, { card: bad })).error, JSON.stringify(bad)).toMatchObject({ code: 'PT422' });
    }
    expect((await sql(t.engineer, `insert into public.comments (thread_id, by_id, by_name, body) values (gen_random_uuid(), '${t.engineer.userId}', 'x', 'x')`)).code).toBe('42501');
    expect((await act(t.engineer, 'add_comment', { product: t.product, version: 1, body: 'x' }, 'agent')).error!.code).toBe('PT403');
  });
  it('who is online or viewing is for members, and Realtime sends comments and notifications', async () => {
    const t = await team(), join = (who: SignedIn, topic = `presence:${t.product}`) => local.as(who, async (tx) => {
      await tx.query(`select set_config('realtime.topic', $1, true)`, [topic]);
      await tx.query(`insert into realtime.messages (topic, extension) values ($1, 'presence')`, [topic]);
    }).then(() => true, () => false);
    expect([await join(t.viewer, `online:${t.ws}`), await join(t.outsider, `online:${t.ws}`), await join(t.guest, `online:${t.ws}`)]).toEqual([true, false, false]);
    expect(await join(t.viewer)).toBe(false);
    await t.publish();
    expect([await join(t.viewer), await join(t.engineer), await join(t.outsider), await join(t.guest)]).toEqual([true, true, false, false]);
    const { rows: sent } = await local.db.query<{ tablename: string }>(`select tablename from pg_publication_tables where pubname = 'supabase_realtime' order by 1`);
    expect(sent.map((r) => r.tablename)).toEqual(['comments', 'notifications']);
  });
});

describe('The datasets registry, asked for directly', () => {
  const AT = '2026-12-28T10:00:00.000Z', columns = [{ name: 'region', type: 'VARCHAR' }, { name: 'email', type: 'VARCHAR', personal: true }];
  const lineage = { sources: [{ name: 'orders.csv' }], steps: [] };
  /** Registers a file of its own as a raw source of the analyst. */
  const source = async (t: Awaited<ReturnType<typeof team>>) => {
    expect((await upload(t.analyst, `${t.ws}/${OTHER}`)).code).toBe('');
    const made = await act(t.analyst, 'register_dataset', { workspace: t.ws, dataset: { name: 'orders.csv', layer: 'raw', grain: [], lineage }, file: { sha256: OTHER, columns, pulled: { from: 'file', at: AT } } });
    expect(made.error).toBeNull();
    return made.data.id as string;
  };
  const files = async (ws: string, who: SignedIn | null) => (await sql(who, `select name from storage.objects where bucket_id = 'snapshots' and name like $1`, [`${ws}/%`], 'storage.object.get_authenticated')).rows.map((r) => r.name.split('/')[1]);

  it('a viewer sees verified Gold only, in every table, and can\'t open a raw source or a draft\'s file', async () => {
    const t = await team();
    await source(t);
    expect((await act(t.analyst, 'describe_gold', { ...t.at, gold: { grain: ['region'], lineage } , pipeline: null })).error).toBeNull();
    for (const table of ['datasets', 'source_files', 'dataset_pipelines']) expect((await sql(t.viewer, `select * from public.${table}`)).rows, table).toEqual([]);
    expect(await files(t.ws, t.viewer)).toEqual([]);
    await t.publish();
    expect((await sql(t.viewer, 'select layer, verified, sha256 from public.datasets')).rows).toEqual([{ layer: 'gold', verified: true, sha256: HASH }]);
    for (const table of ['source_files', 'dataset_pipelines']) expect((await sql(t.viewer, `select * from public.${table}`)).rows, table).toEqual([]);
    // Only the snapshot of the version, whatever name they ask for.
    expect(await files(t.ws, t.viewer)).toEqual([HASH]);
    for (const who of [t.outsider, t.guest, null]) expect(await files(t.ws, who)).toEqual([]);
    for (const who of [t.analyst, t.engineer, t.owner]) expect((await files(t.ws, who)).sort()).toEqual([OTHER, HASH].sort());
    await act(t.owner, 'set_role', { workspace: t.ws, person: t.analyst.userId, new_role: 'viewer' });
    expect(await files(t.ws, t.analyst)).toEqual([HASH]);
    expect((await sql(t.analyst, 'select * from public.source_files')).rows).toEqual([]);
  });
  it('a public product opens its version to others, and nothing of the registry', async () => {
    const t = await team();
    await source(t);
    await t.publish();
    await act(t.owner, 'set_public', { product: t.product, is_public: true });
    expect(await files(t.ws, t.outsider)).toEqual([HASH]);
    for (const table of ['datasets', 'source_files', 'dataset_pipelines']) expect((await sql(t.outsider, `select * from public.${table}`)).rows, table).toEqual([]);
  });
  it('verified can\'t be claimed, not even with the server\'s own key', async () => {
    const t = await team(), raw = await source(t);
    for (const who of [t.owner, t.analyst]) expect((await sql(who, 'update public.datasets set verified = true')).code).toBe('42501');
    await local.db.query('update public.datasets set verified = true where workspace_id = $1', [t.ws]);
    expect((await local.db.query('select 1 from public.datasets where workspace_id = $1 and verified', [t.ws])).rows).toEqual([]);
    expect((await act(t.analyst, 'register_dataset', { workspace: t.ws, dataset: { name: 'x', layer: 'gold', grain: [], lineage }, file: { sha256: OTHER, columns, pulled: { from: 'file', at: AT } } })).error!.code).toBe('PT422');
    expect((await act(t.analyst, 'remove_dataset', { dataset: raw })).data).toEqual({ workspaceId: t.ws, loose: [OTHER] });
  });
  it('keeps a pipeline with registry ids and steps after its join, and refuses a file hash as an id', async () => {
    const t = await team(), id = await source(t), by = { by: 'user', reason: '' };
    const pipeline = (datasetId: string) => ({
      v: 1, compiler: 1, request: '', silver: [],
      sources: [{ id: 'a', name: 'a.csv', columns, pulled: { from: 'file', at: AT }, datasetId }],
      gold: { grain: [], from: 'a', columns: [], steps: [{ ...by, id: 'k', op: 'keepRows', filter: { field: 'region', keep: ['North'] } }, { ...by, id: 't', op: 'trim', select: ['region'], trimSpaces: ['region'] }] },
    });
    const given = (datasetId: string) => act(t.analyst, 'register_dataset', { workspace: t.ws, dataset: { name: 'orders.csv', layer: 'raw', grain: [], lineage: { sources: [{ name: 'a.csv', dataset: id }], steps: ['keepRows', 'trim'] } }, file: { sha256: OTHER, columns, pulled: { from: 'file', at: AT } }, pipeline: pipeline(datasetId) });
    expect((await given(id)).error).toBeNull();
    expect((await given(HASH)).error!.code).toBe('PT422');
  });
  it('goes with the workspace, and leaves no file behind', async () => {
    const t = await team();
    await source(t);
    await t.publish();
    expect((await act(t.owner, 'delete_workspace', { workspace: t.ws })).data.loose.sort()).toEqual([OTHER, HASH].sort());
    for (const table of ['datasets', 'source_files']) expect((await local.db.query(`select 1 from public.${table} where workspace_id = $1`, [t.ws])).rows, table).toEqual([]);
    expect((await sql(t.owner, `delete from storage.objects where bucket_id = 'snapshots' and name like '${t.ws}/%'`, [], 'storage.object.delete_many')).count).toBe(2);
  });
});

describe('Share links', () => {
  it('open for someone signed in who has the link, and for no guest', async () => {
    const t = await team(), id = crypto.randomUUID(), path = `${t.analyst.userId}/${id}.csv.gz`, get = 'storage.object.get_authenticated';
    expect((await upload(t.analyst, path, 'shares')).code).toBe('');
    expect((await sql(t.analyst, `insert into public.shares (id, title, file_name, doc) values ($1, 'Loans', 'loans.csv', '{"v": 1}')`, [id])).code).toBe('');
    const open = (who: SignedIn | null) => sql(who, 'select path from public.open_share($1)', [id]), file = (who: SignedIn | null, op = get) => sql(who, `select name from storage.objects where bucket_id = 'shares' and name = $1`, [path], op);
    expect((await open(t.outsider)).rows).toEqual([{ path }]);
    expect((await file(t.outsider)).rows).toHaveLength(1);
    expect((await file(t.outsider, 'storage.object.list')).rows).toEqual([]);
    expect((await sql(t.outsider, 'select * from public.shares')).rows).toEqual([]);
    expect((await open(t.guest)).rows).toEqual([]); expect((await file(t.guest)).rows).toEqual([]);
    expect((await open(null)).code).toBe('42501'); expect((await file(null)).rows).toEqual([]);
  });
});

describe('What the database stores', () => {
  const bad: [string, (m: any) => void][] = [
    ['rows', (m) => { m.rows = [[1]]; }], ['a result on a question', (m) => { m.questions[0].rows = [[1]]; }], ['SQL on a question', (m) => { m.questions[0].sql = 'SELECT 1'; }],
    ['statistics of a column', (m) => { m.datasets[0].columns[0].max = 'x'; }], ['data in a column\'s type', (m) => { m.datasets[0].columns[0].type = 'Jane, 42'; }], ['evidence', (m) => { m.brief[0].evidence = 'x'; }],
    ['a field inside a chart', (m) => { m.layout.tiles[0].patch.values = [1]; }], ['a SQL tile', (m) => { m.layout.tiles.push({ id: 's', source: { kind: 'sql', sql: 'SELECT 1' }, patch: {}, datasetId: 'main' }); }],
    ['a scratch note', (m) => { m.layout.tiles.push({ id: 's', source: { kind: 'text', text: 'x', style: 'note' }, patch: {} }); }], ['no dataset on a chart', (m) => { delete m.layout.tiles[0].datasetId; }],
    ['a dataset not in the list', (m) => { m.layout.tiles[0].datasetId = 'other'; }], ['no datasets', (m) => { m.datasets = []; }], ['two datasets', (m) => { m.datasets.push({ ...m.datasets[0], id: 'b' }); }],
    ['the same id twice', (m) => { m.questions.push(m.questions[0]); }], ['another format', (m) => { m.v = 2; }], ['a format in words', (m) => { m.v = '1'; }], ['a title that is too long', (m) => { m.layout.header = { title: 'x'.repeat(201) }; }],
    ['a number for a word', (m) => { m.questions[0].title = 4; }], ['half a version', (m) => { m.made.compiler = 1.5; }], ['a mark that isn\'t one', (m) => { m.questions[0].chart.mark = 'pie'; }], ['nothing for the layout', (m) => { m.layout = null; }],
  ];
  it.each(bad)('refuses %s, as the app does', async (_, change) => {
    const t = await team(), m = doc();
    change(m);
    expect(() => readMetadata(structuredClone(m))).toThrow();
    expect((await act(t.analyst, 'save_draft', { ...t.at, metadata: m, files: t.files })).error).toMatchObject({ code: 'PT422' });
    expect((await call(t.analyst, 'get_draft', { product: t.product })).data.metadata).toEqual(doc());
  });
  it('takes everything the app does', async () => {
    const t = await team(), m = doc() as any;
    m.groupings = [{ column: 'region', name: 'Coasts', groups: [{ name: 'East', values: ['NY'] }] }];
    m.layout.header = { title: 'Orders', takeaway: { text: 'Good.', suggested: true } };
    m.layout.filters = [{ field: 'price', min: 5, max: 9.5 }, { field: 'region', keep: ['NY', 3, true] }];
    m.layout.tiles.push({ id: 'h', source: { kind: 'heading', text: 'É “quoted” 😀' }, patch: {} });
    m.layout.tiles[0].patch = { ...m.layout.tiles[0].patch, color: null, notes: [{ kind: 'line', value: 'overall', label: 'Average' }, { kind: 'text', text: 'Here', x: 10, y: 90 }], drill: [{ at: 'x', channel: { field: 'day', time: 'month' }, min: '2024-01-01', max: '2025-01-01' }], scales: { value: { type: 'log', min: 0.5 } } };
    expect(readMetadata(structuredClone(m))).toEqual(m);
    expect((await act(t.analyst, 'save_draft', { ...t.at, metadata: m, files: t.files })).error).toBeNull();
    expect((await call(t.analyst, 'get_draft', { product: t.product })).data.metadata).toEqual(m);
  });
  it('refuses files it doesn\'t have, and lists that aren\'t one', async () => {
    const t = await team();
    for (const files of [[], {}, 'x', [{ datasetId: 'main' }], [{ datasetId: 'main', sha256: OTHER, bytes: 1 }], [...t.files, ...t.files], [{ datasetId: 'b', sha256: HASH, bytes: 1 }]]) expect((await act(t.analyst, 'save_draft', { ...t.at, metadata: doc(), files })).error, JSON.stringify(files)).not.toBeNull();
  });
});

describe('The files, asked for directly', () => {
  const seen = async (ws: string, who: SignedIn | null, op: string) => (await sql(who, `select name from storage.objects where bucket_id = 'snapshots' and name like $1`, [`${ws}/%`], op)).rows.map((r) => r.name);
  it('are uploaded by an analyst to their workspace, under a name that is a hash, and nowhere else', async () => {
    const t = await team();
    for (const who of [t.viewer, t.outsider, t.guest, null]) expect((await upload(who, `${t.ws}/${OTHER}`)).code).toBe('42501');
    for (const path of [`${t.ws}/notes.csv`, `${t.ws}/${OTHER}/x`, OTHER, `${crypto.randomUUID()}/${OTHER}`, `../${t.ws}/${OTHER}`]) expect((await upload(t.analyst, path)).code, path).toBe('42501');
    expect((await sql(t.analyst, `insert into storage.objects (bucket_id, name) values ('snapshots', '${t.ws}/${OTHER}')`, [], 'storage.object.sign_upload_url')).code).toBe('42501');
    expect((await upload(t.analyst, `${t.ws}/${OTHER}`)).code).toBe('');
  });
  it('can\'t be listed, signed, moved or written over', async () => {
    const t = await team();
    await t.publish();
    const path = `${t.ws}/${HASH}`;
    for (const op of ['storage.object.list', 'storage.object.list_v2', 'storage.object.sign', 'storage.object.sign_many', 'storage.object.copy', 'storage.object.move', '']) for (const who of [t.owner, t.viewer, t.outsider]) expect(await seen(t.ws, who, op), op).toEqual([]);
    expect(await seen(t.ws, t.viewer, 'storage.object.get_authenticated')).toEqual([path]);
    for (const op of ['storage.object.upload', 'storage.object.upload_update', 'storage.object.move']) expect((await sql(t.owner, `update storage.objects set metadata = '{}' where name = $1`, [path], op)).count).toBe(0);
  });
  it('of a draft are read by who may read the draft', async () => {
    const t = await team(), get = 'storage.object.get_authenticated', path = `${t.ws}/${HASH}`;
    expect(await seen(t.ws, t.analyst, get)).toContain(path); expect(await seen(t.ws, t.engineer, get)).toContain(path);
    for (const who of [t.viewer, t.outsider, t.guest, null]) expect(await seen(t.ws, who, get)).toEqual([]);
  });
  it('are deleted only when nothing names them, or with the workspace by who deleted it', async () => {
    const t = await team(), path = `${t.ws}/${HASH}`, remove = (who: SignedIn) => sql(who, `delete from storage.objects where bucket_id = 'snapshots' and name = $1`, [path], 'storage.object.delete_many');
    for (const who of [t.owner, t.analyst, t.viewer, t.outsider]) expect((await remove(who)).count).toBe(0);
    expect((await act(t.owner, 'delete_workspace', { workspace: t.ws })).data.loose).toEqual([HASH]);
    for (const who of [t.analyst, t.outsider]) expect((await remove(who)).count).toBe(0);
    expect((await remove(t.owner)).count).toBe(1);
    // The record outlives it, closed.
    expect((await local.db.query<{ n: number }>('select count(*)::int as n from public.audit_events where workspace_id = $1', [t.ws])).rows[0].n).toBeGreaterThan(4);
    expect((await sql(t.owner, 'select * from public.audit_events where workspace_id = $1', [t.ws])).rows).toEqual([]);
  });
  it('left by an upload that was given up are found a day later', async () => {
    const t = await team();
    await upload(t.analyst, `${t.ws}/${OTHER}`);
    expect((await call(t.analyst, 'loose_files', { workspace: t.ws })).data).toEqual([]);
    await local.db.query(`update storage.objects set created_at = now() - interval '2 days' where name like $1`, [`${t.ws}/%`]);
    expect((await call(t.analyst, 'loose_files', { workspace: t.ws })).data).toEqual([OTHER]);
    expect((await call(t.viewer, 'loose_files', { workspace: t.ws })).data).toEqual([]);
  });
});
