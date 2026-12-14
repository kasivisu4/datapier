-- The free plan holds 1 GB of files. 10 links a person, 10 MB each, and no new uploads past 900 MB in all.
update storage.buckets set file_size_limit = 10485760 where id = 'shares';

-- Storage checks the rules before it knows the new file's size, so this looks at what is already there.
create function private.share_space_left() returns boolean
language sql stable security definer set search_path = ''
as $$ select coalesce(sum((metadata ->> 'size')::bigint), 0) < 900 * 1024 * 1024 from storage.objects where bucket_id = 'shares' $$;
revoke all on function private.share_space_left() from public;
grant execute on function private.share_space_left() to authenticated;

alter policy "Signed-in people share" on public.shares
  with check (
    owner = (select auth.uid())
    and coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    and private.shares_of_mine() < 10
  );
alter policy "Signed-in people upload their own files" on storage.objects
  with check (
    bucket_id = 'shares'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    and private.share_files_of_mine() < 10
    and private.share_space_left()
  );
