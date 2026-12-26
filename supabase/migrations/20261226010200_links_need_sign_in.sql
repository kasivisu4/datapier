-- Opening a share link needs an account, like everything else (ADR 0004). Before, a guest could.
create or replace function public.open_share(share uuid)
returns table (title text, file_name text, doc jsonb, path text, created_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select s.title, s.file_name, s.doc, s.owner::text || '/' || s.id::text || '.csv.gz', s.created_at
  from public.shares s where s.id = share and private.me() is not null
$$;
revoke all on function public.open_share(uuid) from public, anon;
grant execute on function public.open_share(uuid) to authenticated;

drop policy "Anyone with the link reads a shared file" on storage.objects;
create policy "Someone signed in who has the link reads a shared file" on storage.objects for select to authenticated
  using (
    bucket_id = 'shares'
    and storage.allow_any_operation(array['object.get_authenticated_info', 'object.get_authenticated'])
    and (select private.me()) is not null and private.is_shared(name)
  );
revoke all on function private.is_shared(text) from public, anon;
grant execute on function private.is_shared(text) to authenticated;
