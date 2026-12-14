-- Shared dashboards: the Brief and Layout here, a copy of the data in Storage at <owner>/<id>.parquet.
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to anon, authenticated;

create table public.shares (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  file_name text not null check (char_length(file_name) between 1 and 300),
  doc jsonb not null check (jsonb_typeof(doc) = 'object' and pg_column_size(doc) < 1000000),
  created_at timestamptz not null default now()
);
create index shares_owner_idx on public.shares (owner, created_at desc);

alter table public.shares enable row level security;
revoke all on public.shares from anon, authenticated;
grant select, delete on public.shares to authenticated;
grant insert (id, title, file_name, doc) on public.shares to authenticated;

-- At most 20 links a person, and 20 files, so nobody can fill the project's storage.
create function private.shares_of_mine() returns bigint
language sql stable security definer set search_path = ''
as $$ select count(*) from public.shares where owner = (select auth.uid()) $$;

create function private.share_files_of_mine() returns bigint
language sql stable security definer set search_path = ''
as $$ select count(*) from storage.objects where bucket_id = 'shares' and owner_id = (select auth.uid())::text $$;

-- A file can be read only while its share exists: deleting the share cuts off the data at once.
create function private.is_shared(object_name text) returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.shares s where s.owner::text || '/' || s.id::text || '.parquet' = object_name) $$;

revoke all on all functions in schema private from public;
grant execute on function private.shares_of_mine(), private.share_files_of_mine() to authenticated;
grant execute on function private.is_shared(text) to anon, authenticated;

create policy "Owners see their shares" on public.shares for select to authenticated
  using (owner = (select auth.uid()));
create policy "Owners delete their shares" on public.shares for delete to authenticated
  using (owner = (select auth.uid()));
create policy "Signed-in people share" on public.shares for insert to authenticated
  with check (
    owner = (select auth.uid())
    and coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    and private.shares_of_mine() < 20
  );

-- Opening a link: one share, by its exact id. There is no way to list them.
create function public.open_share(share uuid)
returns table (title text, file_name text, doc jsonb, path text, created_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select s.title, s.file_name, s.doc, s.owner::text || '/' || s.id::text || '.parquet', s.created_at
  from public.shares s where s.id = share
$$;
revoke all on function public.open_share(uuid) from public;
grant execute on function public.open_share(uuid) to anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('shares', 'shares', false, 52428800, array['application/vnd.apache.parquet']);

create policy "Anyone with the link reads a shared file" on storage.objects for select to anon, authenticated
  using (
    bucket_id = 'shares'
    and storage.allow_any_operation(array['object.get_authenticated_info', 'object.get_authenticated'])
    and private.is_shared(name)
  );
create policy "Owners see their shared files" on storage.objects for select to authenticated
  using (bucket_id = 'shares' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Owners delete their shared files" on storage.objects for delete to authenticated
  using (bucket_id = 'shares' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Signed-in people upload their own files" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'shares'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    and private.share_files_of_mine() < 20
  );
