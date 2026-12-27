// A Postgres in memory with what Supabase adds around it: guests and signed-in people as database roles, its grants to
// them, sign-in claims and the storage tables. Every file in supabase/migrations is run on it, in order. It is not
// Supabase: the storage service and the Data API are stood in for by `client` below.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite, type Transaction } from '@electric-sql/pglite';
import type { StoresClient } from '../cloudStores';

const MIGRATIONS = fileURLToPath(new URL('../../../supabase/migrations', import.meta.url));

const SUPABASE = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
create schema auth; grant usage on schema auth to anon, authenticated, service_role;
create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, raw_user_meta_data jsonb);
create function auth.jwt() returns jsonb language sql stable as $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt() ->> 'sub')::uuid $$;
create schema storage; grant usage on schema storage to anon, authenticated, service_role;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets, name text, owner_id text default auth.uid()::text, metadata jsonb, created_at timestamptz default now(), unique (bucket_id, name));
alter table storage.objects enable row level security; alter table storage.buckets enable row level security;
grant all on storage.objects, storage.buckets to anon, authenticated, service_role;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
create function storage.allow_any_operation(ops text[]) returns boolean language sql stable as $$ select replace(current_setting('storage.operation', true), 'storage.', '') = any (select replace(o, 'storage.', '') from unnest(ops) o) $$;
grant execute on all functions in schema auth, storage to anon, authenticated, service_role;
-- As much of Realtime as the migrations name: the publication, and the table whose rules say who may join a topic.
create publication supabase_realtime;
create schema realtime; grant usage on schema realtime to anon, authenticated, service_role;
create table realtime.messages (id bigserial primary key, topic text, extension text);
alter table realtime.messages enable row level security;
grant select, insert on realtime.messages to anon, authenticated; grant usage on sequence realtime.messages_id_seq to anon, authenticated;
create function realtime.topic() returns text language sql stable as $$ select current_setting('realtime.topic', true) $$;
grant execute on function realtime.topic() to anon, authenticated;
`;

export interface SignedIn { userId: string; name: string; email?: string; anonymous?: boolean }

export async function localDatabase() {
  const db = await PGlite.create();
  await db.exec(SUPABASE);
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()) await db.exec(readFileSync(join(MIGRATIONS, file), 'utf8')).catch((e: Error) => { throw new Error(`${file}: ${e.message}`); });
  /** What the storage service keeps, beside its table. */
  const files = new Map<string, Uint8Array>();

  /** Runs something as this person, or as a guest, in one transaction. */
  const as = <T>(who: SignedIn | null, run: (tx: Transaction) => Promise<T>, operation = ''): Promise<T> => db.transaction(async (tx) => {
    const claims = who ? { sub: who.userId, role: 'authenticated', email: who.email, is_anonymous: !!who.anonymous, user_metadata: { full_name: who.name } } : { role: 'anon' };
    await tx.query(`select set_config('request.jwt.claims', $1, true), set_config('storage.operation', $2, true)`, [JSON.stringify(claims), operation]);
    await tx.exec(`set local role ${who ? 'authenticated' : 'anon'}`);
    return run(tx);
  });
  const signUp = (p: SignedIn) => db.query(`insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values ($1, $2, now(), $3) on conflict do nothing`, [p.userId, p.email ?? null, JSON.stringify({ full_name: p.name })]);

  const failed = (e: unknown) => ({ data: null, error: { code: (e as { code?: string }).code, message: (e as Error).message } });
  /** As much of the Supabase library as the stores use. */
  const client = (who: SignedIn | null): StoresClient => ({
    async rpc(name: string, args: Record<string, unknown> = {}) {
      const keys = Object.keys(args), json = (v: unknown) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v);
      return as(who, (tx) => tx.query<{ r: unknown }>(`select public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, keys.map((k) => json(args[k])))).then(({ rows }) => ({ data: rows[0].r, error: null }), failed);
    },
    storage: {
      from: (bucket: string) => ({
        async upload(path: string, body: Blob) {
          const bytes = new Uint8Array(await body.arrayBuffer());
          return as(who, (tx) => tx.query(`insert into storage.objects (bucket_id, name, metadata) values ($1, $2, $3)`, [bucket, path, JSON.stringify({ size: bytes.length })]), 'storage.object.upload')
            .then(() => { files.set(`${bucket}/${path}`, bytes); return { data: { path }, error: null }; }, (e: Error) => ({ data: null, error: { message: /unique/.test(e.message) ? 'The resource already exists' : e.message } }));
        },
        async download(path: string) {
          const { rows } = await as(who, (tx) => tx.query(`select 1 from storage.objects where bucket_id = $1 and name = $2`, [bucket, path]), 'storage.object.get_authenticated');
          const bytes = files.get(`${bucket}/${path}`);
          return rows.length && bytes ? { data: new Blob([bytes as Uint8Array<ArrayBuffer>]), error: null } : { data: null, error: { message: 'Object not found' } };
        },
        async remove(paths: string[]) {
          const { rows } = await as(who, (tx) => tx.query<{ name: string }>(`delete from storage.objects where bucket_id = $1 and name = any ($2) returning name`, [bucket, paths]), 'storage.object.delete_many');
          for (const { name } of rows) files.delete(`${bucket}/${name}`);
          return { data: rows, error: null };
        },
      }),
    },
  }) as unknown as StoresClient;

  return { db, files, as, signUp, client };
}
export type LocalDatabase = Awaited<ReturnType<typeof localDatabase>>;
