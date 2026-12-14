-- The data is stored as gzipped CSV: DuckDB's threaded browser build can't load its Parquet extension.
update storage.buckets set allowed_mime_types = array['application/gzip'] where id = 'shares';

create or replace function private.is_shared(object_name text) returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.shares s where s.owner::text || '/' || s.id::text || '.csv.gz' = object_name) $$;

create or replace function public.open_share(share uuid)
returns table (title text, file_name text, doc jsonb, path text, created_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select s.title, s.file_name, s.doc, s.owner::text || '/' || s.id::text || '.csv.gz', s.created_at
  from public.shares s where s.id = share
$$;
