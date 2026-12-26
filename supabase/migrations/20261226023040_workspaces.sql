-- Workspaces: people and their roles, Data Products with their versions, what was checked, and who did what (ADR 0004).
--
-- Nobody writes to these tables. Each action is one function below: it locks the workspace, looks the person's role up in
-- the members, makes its change and writes one Audit event, all in one transaction. Reading follows row-level security.
-- src/core/stores.ts says what each action does, and src/core/stores.contract.ts tests it.

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 100 and name = btrim(name)),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  -- The number of its last Audit event.
  events bigint not null default 0,
  -- A deleted one stays as a name for its closed audit log. The person who deleted it may still remove its files.
  deleted_at timestamptz,
  deleted_by uuid
);

create table public.members (
  workspace_id uuid not null references public.workspaces (id),
  -- An account can't be deleted while it is a member, which could leave a workspace without an Owner.
  user_id uuid not null references auth.users (id) on delete restrict,
  name text not null check (char_length(name) between 1 and 200),
  role text not null check (role in ('viewer', 'analyst', 'engineer', 'owner')),
  primary key (workspace_id, user_id)
);
create index members_user_idx on public.members (user_id);

-- Someone asked to join, until they do. Only the person whose confirmed address it is can.
create table public.invites (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id),
  email text not null check (email = lower(btrim(email)) and char_length(email) <= 254),
  role text not null check (role in ('viewer', 'analyst', 'engineer', 'owner')),
  invited_by uuid not null,
  inviter_name text not null,
  created_at timestamptz not null default now(),
  unique (workspace_id, email)
);
create index invites_email_idx on public.invites (email);

-- What someone is working on in Explore, so that it comes back on another computer: one for each person in a workspace. Its
-- data stays in their browser. Only they can read it.
create table public.works (
  workspace_id uuid not null,
  user_id uuid not null,
  metadata jsonb not null,
  saved_at timestamptz not null default clock_timestamp(),
  primary key (workspace_id, user_id),
  foreign key (workspace_id, user_id) references public.members (workspace_id, user_id) on delete cascade
);

-- Servers an engineer lists: only where they are. The app asks each person to sign in to them.
create table public.connections (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id),
  name text not null check (name = btrim(name) and char_length(name) between 1 and 100),
  url text not null check (char_length(url) <= 300 and url ~ '^https?://[^[:space:]/?#@]+$'),
  created_at timestamptz not null default clock_timestamp(),
  unique (workspace_id, url)
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id),
  public boolean not null default false,
  created_at timestamptz not null default now()
);
create index products_workspace_idx on public.products (workspace_id, created_at);

create table public.versions (
  product_id uuid not null references public.products (id) on delete cascade,
  version int not null check (version > 0),
  workspace_id uuid not null references public.workspaces (id),
  state text not null default 'draft' check (state in ('draft', 'published', 'withdrawn', 'purged')),
  revision int not null default 1,
  submitted boolean not null default false,
  author_id uuid not null,
  author_name text not null,
  -- Everyone who changed what it holds.
  editors uuid[] not null,
  metadata jsonb not null,
  updated_at timestamptz not null default now(),
  published_by uuid,
  publisher_name text,
  published_at timestamptz,
  own_work boolean,
  primary key (product_id, version),
  check ((state = 'draft') = (published_at is null and published_by is null and own_work is null))
);
create unique index versions_one_draft on public.versions (product_id) where state = 'draft';
create index versions_workspace_idx on public.versions (workspace_id);

create table public.version_files (
  product_id uuid not null,
  version int not null,
  dataset_id text not null,
  workspace_id uuid not null,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  bytes bigint not null,
  primary key (product_id, version, dataset_id),
  foreign key (product_id, version) references public.versions (product_id, version) on delete cascade
);
create index version_files_sha_idx on public.version_files (workspace_id, sha256);

-- Where exactly a version's data came from. Apart, because only those who may read drafts see it.
create table public.origins (
  product_id uuid not null,
  version int not null,
  address text check (char_length(address) <= 2000 and address !~ '[?#]|//[^/]*@'),
  query text check (char_length(query) <= 100000),
  -- What the person who made the draft wrote for the engineers.
  notes text check (char_length(notes) <= 20000),
  primary key (product_id, version),
  foreign key (product_id, version) references public.versions (product_id, version) on delete cascade
);

create table public.reviews (
  product_id uuid not null,
  version int not null,
  kind text not null check (kind in ('definition', 'question', 'text')),
  item text not null,
  by_id uuid not null,
  by_name text not null,
  at timestamptz not null default now(),
  primary key (product_id, version, kind, item),
  foreign key (product_id, version) references public.versions (product_id, version) on delete cascade
);

create table public.audit_events (
  workspace_id uuid not null references public.workspaces (id),
  seq bigint not null check (seq > 0),
  at timestamptz not null default clock_timestamp(),
  request_id text not null check (request_id ~ '^[A-Za-z0-9_.:-]{1,100}$'),
  actor_kind text not null check (actor_kind in ('person', 'agent', 'system')),
  actor_id uuid,
  role_at_time text check (role_at_time in ('viewer', 'analyst', 'engineer', 'owner')),
  action text not null check (action ~ '^[a-z]+\.[a-z]+$'),
  target_kind text not null check (target_kind in ('workspace', 'member', 'invite', 'connection', 'product', 'version')),
  target_id uuid not null,
  target_version int,
  -- IDs, counts, hashes and fixed words. An ID has no spaces, so a sentence or a value from the data can't pass for one.
  details jsonb not null check (jsonb_typeof(details) = 'object' and char_length(details::text) < 4000
    and coalesce(details ->> 'item', 'x') ~ '^[A-Za-z0-9_.:-]{1,100}$'),
  primary key (workspace_id, seq),
  check ((actor_kind = 'system') = (actor_id is null))
);

-- ---------- What can never change, whoever asks ----------

create function private.never() returns trigger language plpgsql set search_path = ''
as $$ begin raise exception 'An audit event is never changed or deleted.' using errcode = 'PT403'; end $$;
create trigger audit_events_stay before update or delete on public.audit_events for each row execute function private.never();
create trigger audit_events_all_stay before truncate on public.audit_events for each statement execute function private.never();

create function private.workspace_is_gone(ws uuid) returns boolean language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.workspaces where id = ws and deleted_at is not null) $$;

create function private.published_stays() returns trigger language plpgsql set search_path = ''
as $$
begin
  if old.state = 'draft' then return case tg_op when 'DELETE' then old else new end; end if;
  if tg_op = 'DELETE' then
    if private.workspace_is_gone(old.workspace_id) then return old; end if;
  elsif to_jsonb(new) - 'state' = to_jsonb(old) - 'state'
    and (old.state, new.state) in (('published', 'withdrawn'), ('published', 'purged'), ('withdrawn', 'purged')) then return new;
  end if;
  raise exception 'A published version never changes.' using errcode = 'PT403';
end $$;
create trigger versions_stay before update or delete on public.versions for each row execute function private.published_stays();

create function private.parts_stay() returns trigger language plpgsql security definer set search_path = ''
as $$
declare r record; v public.versions;
begin
  r := case tg_op when 'INSERT' then new else old end;
  select * into v from public.versions where product_id = r.product_id and version = r.version;
  -- None: its version is being deleted, which has a check of its own.
  if v.state <> 'draft' and not private.workspace_is_gone(v.workspace_id) then raise exception 'A published version never changes.' using errcode = 'PT403'; end if;
  return case tg_op when 'DELETE' then old else new end;
end $$;
create trigger version_files_stay before insert or update or delete on public.version_files for each row execute function private.parts_stay();
create trigger origins_stay before insert or update or delete on public.origins for each row execute function private.parts_stay();
create trigger reviews_stay before insert or update or delete on public.reviews for each row execute function private.parts_stay();

-- ---------- Roles ----------

-- The table in src/core/roles.ts. A test checks that the two say the same.
create table private.may (act text primary key, lowest text not null, own text, person_only boolean not null default false);
insert into private.may (act, lowest, own, person_only) values
  ('work.save', 'viewer', null, false),
  ('version.read', 'viewer', null, false),
  ('draft.read', 'engineer', 'analyst', false),
  ('draft.create', 'analyst', null, true),
  ('draft.save', 'engineer', 'analyst', false),
  ('draft.submit', 'engineer', 'analyst', true),
  ('draft.delete', 'owner', 'analyst', true),
  ('review.record', 'engineer', null, true),
  ('connection.list', 'engineer', null, true),
  ('version.publish', 'engineer', null, true),
  ('version.withdraw', 'owner', null, true),
  ('version.purge', 'owner', null, true),
  ('product.public', 'owner', null, true),
  ('error.override', 'owner', null, true),
  ('member.manage', 'owner', null, true),
  ('audit.read', 'owner', null, false),
  ('workspace.delete', 'owner', null, true);

create function private.at_least(role text, lowest text) returns boolean language sql immutable set search_path = ''
as $$ select coalesce(array_position(array['viewer', 'analyst', 'engineer', 'owner'], role) >= array_position(array['viewer', 'analyst', 'engineer', 'owner'], lowest), false) $$;

create function private.may(role text, what text, is_own boolean default false, acted_by text default 'person') returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((select (not m.person_only or acted_by = 'person') and (private.at_least(role, m.lowest) or (is_own and private.at_least(role, m.own)))
    from private.may m where m.act = what), false)
$$;

-- The person signed in, with an account of their own. Null for anyone else.
create function private.me() returns uuid language sql stable set search_path = ''
as $$ select case when coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then null else auth.uid() end $$;

create function private.role_in(ws uuid) returns text language sql stable security definer set search_path = ''
as $$
  select m.role from public.members m join public.workspaces w on w.id = m.workspace_id
  where m.workspace_id = ws and m.user_id = private.me() and w.deleted_at is null
$$;

-- ---------- Reading ----------

create function private.newest(product uuid) returns int language sql stable security definer set search_path = ''
as $$ select max(version) from public.versions where product_id = product and state = 'published' $$;

create function private.may_open(product uuid, v int) returns boolean language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select case x.state
      when 'draft' then private.may(private.role_in(x.workspace_id), 'draft.read', x.author_id = private.me())
      when 'published' then private.may(private.role_in(x.workspace_id), 'version.read')
        -- Public: anyone signed in, and only the newest.
        or (p.public and private.me() is not null and x.version = private.newest(product) and not private.workspace_is_gone(x.workspace_id))
      else false end
    from public.versions x join public.products p on p.id = x.product_id where x.product_id = product and x.version = v), false)
$$;

-- The tables show only what is in your own workspaces. Someone else's public product is read by its id, with
-- get_published, so that nobody can list what is public.
create function private.may_list(product uuid, v int) returns boolean language sql stable security definer set search_path = ''
as $$ select private.may_open(product, v) and private.role_in((select p.workspace_id from public.products p where p.id = product)) is not null $$;

alter table public.workspaces enable row level security;
alter table public.members enable row level security;
alter table public.invites enable row level security;
alter table public.works enable row level security;
alter table public.connections enable row level security;
alter table public.origins enable row level security;
alter table public.products enable row level security;
alter table public.versions enable row level security;
alter table public.version_files enable row level security;
alter table public.reviews enable row level security;
alter table public.audit_events enable row level security;
alter table private.may enable row level security;

revoke all on public.workspaces, public.members, public.invites, public.works, public.connections, public.products, public.versions, public.version_files, public.origins, public.reviews, public.audit_events from public, anon, authenticated;
grant select on public.workspaces, public.members, public.invites, public.works, public.connections, public.products, public.versions, public.version_files, public.origins, public.reviews, public.audit_events to authenticated;

create policy "Members see their workspace" on public.workspaces for select to authenticated using (private.role_in(id) is not null);
create policy "People see their own membership, and Owners everyone's" on public.members for select to authenticated
  using ((user_id = (select private.me()) and private.role_in(workspace_id) is not null) or private.may(private.role_in(workspace_id), 'member.manage'));
create policy "Owners see who is invited" on public.invites for select to authenticated using (private.may(private.role_in(workspace_id), 'member.manage'));
create policy "People see their own work" on public.works for select to authenticated using (user_id = private.me() and private.role_in(workspace_id) is not null);
create policy "Members see a product through a version they may open" on public.products for select to authenticated
  using (private.role_in(workspace_id) is not null and exists (select 1 from public.versions v where v.product_id = products.id));
create policy "Versions are read by role, and drafts by few" on public.versions for select to authenticated using (private.may_list(product_id, version));
create policy "Files are named to those who may open the version" on public.version_files for select to authenticated using (private.may_list(product_id, version));
create policy "Members see the servers listed for them" on public.connections for select to authenticated using (private.role_in(workspace_id) is not null);
create policy "Where data came from is read by who may read a draft of it" on public.origins for select to authenticated
  using (exists (select 1 from public.versions v where v.product_id = origins.product_id and v.version = origins.version and private.may(private.role_in(v.workspace_id), 'draft.read', v.author_id = private.me())));
create policy "Checks are read with their version" on public.reviews for select to authenticated using (private.may_list(product_id, version));
create policy "Owners read the audit log" on public.audit_events for select to authenticated using (private.may(private.role_in(workspace_id), 'audit.read'));

-- ---------- Checking what is stored ----------

-- What the metadata may hold, by its format: the schema in src/core/metadata.ts, as JSON. The next file fills it.
create table private.metadata_schemas (v int primary key, schema jsonb not null);
alter table private.metadata_schemas enable row level security;

-- What is wrong with a value, by the part of JSON Schema that src/core/schema.ts writes. Null when nothing is.
create function private.wrong(schema jsonb, val jsonb, path text default '') returns text language plpgsql immutable set search_path = ''
as $$
declare kind text := jsonb_typeof(val); want text := schema ->> 'type'; k text; x jsonb; i int; said text;
begin
  if val is null then return path || ' is required.'; end if;
  if schema ? 'const' then return case when val = schema -> 'const' then null else path || ' isn''t allowed.' end; end if;
  if schema ? 'anyOf' then
    for x in select e from jsonb_array_elements(schema -> 'anyOf') e loop
      if private.wrong(x, val, path) is null then return null; end if;
    end loop;
    return path || ' isn''t one of the kinds allowed.';
  end if;
  if want = 'integer' then
    if kind <> 'number' or (val #>> '{}')::numeric % 1 <> 0 then return path || ' must be a whole number.'; end if;
  elsif want is not null and want <> kind then return path || ' must be ' || want || '.';
  end if;
  if schema ? 'enum' and not (schema -> 'enum') @> jsonb_build_array(val) then return path || ' isn''t on the list.'; end if;
  if kind = 'string' then
    if char_length(val #>> '{}') > (schema ->> 'maxLength')::int then return path || ' is too long.'; end if;
    if char_length(val #>> '{}') < (schema ->> 'minLength')::int then return path || ' is too short.'; end if;
    if schema ? 'pattern' and (val #>> '{}') !~ (schema ->> 'pattern') then return path || ' has the wrong form.'; end if;
  elsif kind = 'number' then
    if (val #>> '{}')::numeric < (schema ->> 'minimum')::numeric or (val #>> '{}')::numeric > (schema ->> 'maximum')::numeric then return path || ' is out of range.'; end if;
  elsif kind = 'array' then
    if jsonb_array_length(val) > (schema ->> 'maxItems')::int then return path || ' has too many items.'; end if;
    for x, i in select e, n from jsonb_array_elements(val) with ordinality as t (e, n) loop
      said := private.wrong(schema -> 'items', x, path || '[' || i - 1 || ']');
      if said is not null then return said; end if;
    end loop;
  elsif kind = 'object' then
    select o into k from jsonb_object_keys(val) o where not coalesce(schema -> 'properties', '{}') ? o limit 1;
    if k is not null then return path || ' has an unknown field "' || left(k, 100) || '".'; end if;
    for k in select r from jsonb_array_elements_text(coalesce(schema -> 'required', '[]')) r loop
      if not val ? k then return path || '.' || k || ' is required.'; end if;
    end loop;
    for k, x in select e.key, e.value from jsonb_each(val) e loop
      said := private.wrong(schema -> 'properties' -> k, x, path || '.' || k);
      if said is not null then return said; end if;
    end loop;
  elsif want is null and kind <> 'null' then return path || ' isn''t allowed.';
  end if;
  return null;
end $$;

create function private.fail(problem text, said text) returns void language plpgsql set search_path = ''
as $$
begin
  -- PT and an HTTP status: the Data API answers with it.
  raise exception '%', said using errcode = case problem when 'missing' then 'PT404' when 'refused' then 'PT403' when 'conflict' then 'PT409' else 'PT422' end;
end $$;

create function private.not_allowed() returns void language sql set search_path = ''
as $$ select private.fail('refused', 'Your role in this workspace doesn''t allow that. Ask an Owner.') $$;
create function private.not_here(what text) returns void language sql set search_path = ''
as $$ select private.fail('missing', what || ' isn''t here, or you can''t open it.') $$;

-- Everything in a version that can be checked, and what someone looks at to check it (`seen` in src/core/stores.ts).
create function private.check_items(m jsonb, files jsonb) returns table (kind text, item text, seen jsonb) language sql immutable set search_path = ''
as $$
  with data as (select jsonb_build_array(m -> 'made', m -> 'datasets', m -> 'groupings', files) as d)
  select 'definition', f ->> 'id', jsonb_build_array(f, d) from data, jsonb_array_elements(m -> 'brief') f
  union all select 'question', q ->> 'id', jsonb_build_array(q, d, m -> 'brief') from data, jsonb_array_elements(m -> 'questions') q
  union all select 'text', 'header', jsonb_build_array(m #> '{layout,header}', d, m -> 'brief', m #> '{layout,filters}') from data where m #> '{layout,header}' ? 'takeaway'
  union all select 'text', t ->> 'id', jsonb_build_array(t, d, m -> 'brief', m #> '{layout,filters}') from data, jsonb_array_elements(m #> '{layout,tiles}') t
    where t ? 'takeaway' or t #>> '{source,kind}' in ('text', 'heading')
$$;

create function private.files_of(product uuid, v int) returns jsonb language sql stable security definer set search_path = ''
as $$ select coalesce(jsonb_agg(jsonb_build_object('datasetId', dataset_id, 'sha256', sha256, 'bytes', bytes) order by dataset_id), '[]') from public.version_files where product_id = product and version = v $$;

create function private.counts(m jsonb, files jsonb) returns jsonb language sql immutable set search_path = ''
as $$
  select jsonb_build_object(
    'charts', (select count(*) from jsonb_array_elements(m #> '{layout,tiles}') t where t ? 'datasetId'),
    'questions', jsonb_array_length(m -> 'questions'),
    'columns', (select coalesce(sum(jsonb_array_length(d -> 'columns')), 0) from jsonb_array_elements(m -> 'datasets') d),
    'personal', (select count(*) from jsonb_array_elements(m -> 'datasets') d, jsonb_array_elements(d -> 'columns') c where c ? 'personal'),
    'bytes', (select coalesce(sum((f ->> 'bytes')::bigint), 0) from jsonb_array_elements(files) f),
    'snapshots', (select coalesce(jsonb_agg(f -> 'sha256'), '[]') from jsonb_array_elements(files) f))
$$;

-- The files of a draft, each already uploaded, with the size it really has. Refuses metadata the schema doesn't allow.
create function private.check_metadata(m jsonb) returns void language plpgsql stable security definer set search_path = ''
as $$
declare said text; s jsonb;
begin
  select schema into s from private.metadata_schemas where v = case when jsonb_typeof(m -> 'v') = 'number' then (m ->> 'v')::numeric end;
  said := case when s is null then 'Its format isn''t known.' when octet_length(m::text) > 4000000 then 'It is too large.' else private.wrong(s, m, 'metadata') end;
  if said is null and jsonb_array_length(m -> 'datasets') = 0 then said := 'It names no dataset.'; end if;
  if said is null and exists (select 1 from (select t ->> 'id' as id, 1 as k from jsonb_array_elements(m #> '{layout,tiles}') t union all select q ->> 'id', 2 from jsonb_array_elements(m -> 'questions') q union all select b ->> 'id', 3 from jsonb_array_elements(m -> 'brief') b) x group by k, id having count(*) > 1) then said := 'Two of its parts have the same id.'; end if;
  if said is null and exists (select 1 from (select t ->> 'datasetId' as d from jsonb_array_elements(m #> '{layout,tiles}') t union all select q ->> 'datasetId' from jsonb_array_elements(m -> 'questions') q) x
    where d is not null and not exists (select 1 from jsonb_array_elements(m -> 'datasets') e where e ->> 'id' = d)) then said := 'It reads a dataset that isn''t in its list.'; end if;
  if said is not null then perform private.fail('invalid', 'This can''t be stored: ' || said); end if;
end $$;

create function private.checked_content(ws uuid, m jsonb, files jsonb) returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare out jsonb := '[]'; f record; size bigint;
begin
  perform private.check_metadata(m);
  if jsonb_typeof(files) is distinct from 'array'
    or (select jsonb_agg(d -> 'id' order by d ->> 'id') from jsonb_array_elements(m -> 'datasets') d) is distinct from (select jsonb_agg(x -> 'datasetId' order by x ->> 'datasetId') from jsonb_array_elements(files) x) then perform private.fail('invalid', 'This can''t be stored: each dataset needs one file.'); end if;
  for f in select x ->> 'datasetId' as id, x ->> 'sha256' as sha from jsonb_array_elements(files) x order by 1 loop
    select (o.metadata ->> 'size')::bigint into size from storage.objects o where o.bucket_id = 'snapshots' and o.name = ws::text || '/' || f.sha;
    if not found then perform private.fail('missing', 'The data wasn''t uploaded, or was cleaned up. Upload it again.'); end if;
    out := out || jsonb_build_object('datasetId', f.id, 'sha256', f.sha, 'bytes', coalesce(size, 0));
  end loop;
  return out;
end $$;

create function private.store_files(ws uuid, product uuid, v int, files jsonb) returns void language sql security definer set search_path = ''
as $$
  delete from public.version_files where product_id = product and version = v;
  insert into public.version_files (product_id, version, workspace_id, dataset_id, sha256, bytes)
    select product, v, ws, f ->> 'datasetId', f ->> 'sha256', (f ->> 'bytes')::bigint from jsonb_array_elements(files) f;
$$;

create function private.store_origin(product uuid, v int, origin jsonb) returns void language plpgsql security definer set search_path = ''
as $$
begin
  if jsonb_typeof(origin) is distinct from 'object' or origin - 'address' - 'query' - 'notes' <> '{}' or exists (select 1 from jsonb_each(origin) e where jsonb_typeof(e.value) <> 'string') then perform private.fail('invalid', 'Where the data came from can''t be stored.'); end if;
  delete from public.origins o where o.product_id = product and o.version = v;
  insert into public.origins (product_id, version, address, query, notes) values (product, v, origin ->> 'address', origin ->> 'query', origin ->> 'notes');
exception when check_violation then
  perform private.fail('invalid', 'Where the data came from can''t be stored: the address may hold a password or a key, or it is too long.');
end $$;

-- Whether a draft or a version that still has its data names this file.
create function private.is_named(ws uuid, sha text) returns boolean language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.version_files f join public.versions v using (product_id, version) where f.workspace_id = ws and f.sha256 = sha and v.state <> 'purged') $$;

-- Which of these files nothing names any more. The app then deletes them; until it does, nobody can open them.
create function private.now_loose(ws uuid, files jsonb) returns jsonb language sql stable security definer set search_path = ''
as $$ select coalesce(jsonb_agg(distinct f -> 'sha256'), '[]') from jsonb_array_elements(files) f where not private.is_named(ws, f ->> 'sha256') $$;

-- ---------- Actions ----------

-- Your role in a workspace, which nobody else changes until this is done. To anyone who isn't in it, it isn't there.
create function private.enter(ws uuid) returns text language plpgsql security definer set search_path = ''
as $$
declare role text;
begin
  perform 1 from public.workspaces where id = ws for update;
  role := private.role_in(ws);
  if role is null then perform private.not_here('This workspace'); end if;
  return role;
end $$;

create function private.allow(role text, what text, acted_by text, own boolean default false) returns void language plpgsql set search_path = ''
as $$
begin
  if acted_by is null or acted_by not in ('person', 'agent') then perform private.fail('invalid', 'Say whether a person or an agent does this.'); end if;
  if not private.may(role, what, own, acted_by) then perform private.not_allowed(); end if;
end $$;

create function private.my_name(ws uuid) returns text language sql stable security definer set search_path = ''
as $$ select name from public.members where workspace_id = ws and user_id = private.me() $$;

create function private.record(ws uuid, request_id text, acted_by text, role text, act text, target text, target_id uuid, target_version int, details jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare n bigint;
begin
  update public.workspaces set events = events + 1 where id = ws returning events into n;
  insert into public.audit_events (workspace_id, seq, request_id, actor_kind, actor_id, role_at_time, action, target_kind, target_id, target_version, details)
    values (ws, n, request_id, acted_by, private.me(), role, act, target, target_id, target_version, details);
exception when check_violation or not_null_violation then
  perform private.fail('invalid', 'This can''t be recorded, so it wasn''t done.');
end $$;

-- A draft you may read, as you last saw it.
create function private.draft_at(product uuid, seen int, what text, acted_by text, out d public.versions, out role text) language plpgsql security definer set search_path = ''
as $$
declare ws uuid;
begin
  select workspace_id into ws from public.products where id = product;
  if ws is null or private.role_in(ws) is null then perform private.not_here('This Data Product'); end if;
  role := private.enter(ws);
  select * into d from public.versions where product_id = product and state = 'draft';
  if not found or not private.may(role, 'draft.read', d.author_id = private.me()) then perform private.not_here('This draft'); end if;
  perform private.allow(role, what, acted_by, d.author_id = private.me());
  if d.revision is distinct from seen then perform private.fail('conflict', 'Someone changed this draft after you opened it. Open it again to see the change.'); end if;
end $$;

-- The name on someone's account, which is the one that will sign what they verify.
create function private.own_name() returns text language sql stable set search_path = ''
as $$ select left(coalesce(nullif(btrim(auth.jwt() #>> '{user_metadata,full_name}'), ''), nullif(btrim(auth.jwt() #>> '{user_metadata,user_name}'), ''), nullif(auth.jwt() ->> 'email', ''), 'No name'), 200) $$;

create function public.create_workspace(request_id text, acted_by text, name text) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare ws uuid;
begin
  if private.me() is null then perform private.fail('refused', 'Sign in first.'); end if;
  if acted_by is distinct from 'person' then perform private.not_allowed(); end if;
  if name is null or char_length(btrim(name)) not between 1 and 100 then perform private.fail('invalid', 'Give the workspace a name of up to 100 characters.'); end if;
  perform pg_advisory_xact_lock(hashtextextended(private.me()::text, 54));
  if (select count(*) from public.workspaces w where w.created_by = private.me() and w.deleted_at is null) >= 10 then perform private.fail('refused', 'You have made 10 workspaces, the most an account can have. Delete one to make another.'); end if;
  insert into public.workspaces (name, created_by) values (btrim(create_workspace.name), private.me()) returning id into ws;
  insert into public.members (workspace_id, user_id, name, role)
    values (ws, private.me(), private.own_name(), 'owner');
  perform private.record(ws, request_id, acted_by, 'owner', 'workspace.create', 'workspace', ws, null, '{}');
  return jsonb_build_object('id', ws);
end $$;

create function public.list_workspaces() returns jsonb language sql stable set search_path = ''
as $$ select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'name', w.name, 'role', private.role_in(w.id)) order by w.created_at), '[]') from public.workspaces w $$;

create function public.delete_workspace(request_id text, acted_by text, workspace uuid) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare role text := private.enter(workspace); details jsonb; loose jsonb;
begin
  perform private.allow(role, 'workspace.delete', acted_by);
  select coalesce(jsonb_agg(split_part(o.name, '/', 2)), '[]') into loose from storage.objects o where o.bucket_id = 'snapshots' and o.name like workspace::text || '/%';
  details := jsonb_build_object('members', (select count(*) from public.members where workspace_id = workspace), 'products', (select count(*) from public.products where workspace_id = workspace), 'files', jsonb_array_length(loose));
  perform private.record(workspace, request_id, acted_by, role, 'workspace.delete', 'workspace', workspace, null, details);
  update public.workspaces set deleted_at = now(), deleted_by = private.me() where id = workspace;
  delete from public.products where workspace_id = workspace;
  delete from public.invites where workspace_id = workspace;
  delete from public.connections where workspace_id = workspace;
  delete from public.members where workspace_id = workspace;
  return jsonb_build_object('loose', loose);
end $$;

create function public.list_members(workspace uuid) returns jsonb language plpgsql stable set search_path = ''
as $$
declare role text := private.role_in(workspace);
begin
  if role is null then perform private.not_here('This workspace'); end if;
  if not private.may(role, 'member.manage') then perform private.not_allowed(); end if;
  return (select jsonb_agg(jsonb_build_object('userId', m.user_id, 'name', m.name, 'role', m.role) order by m.name, m.user_id) from public.members m where m.workspace_id = workspace);
end $$;

create function private.keep_an_owner(ws uuid, person uuid, new_role text) returns void language plpgsql security definer set search_path = ''
as $$
begin
  if new_role is distinct from 'owner' and not exists (select 1 from public.members where workspace_id = ws and role = 'owner' and user_id <> person) then
    perform private.fail('refused', 'A workspace always has an Owner. Make someone else an Owner first.');
  end if;
end $$;

-- The confirmed address of the person signed in: an invitation is for whoever can prove it is theirs.
create function private.my_email() returns text language sql stable security definer set search_path = ''
as $$ select lower(u.email) from auth.users u where u.id = private.me() and u.email_confirmed_at is not null $$;

create function public.invite(request_id text, acted_by text, workspace uuid, address text, new_role text) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare role text := private.enter(workspace); sent uuid; mail text := lower(btrim(address));
begin
  perform private.allow(role, 'member.manage', acted_by);
  if new_role is null or new_role not in ('viewer', 'analyst', 'engineer', 'owner') then perform private.fail('invalid', 'This role isn''t one of the four.'); end if;
  if mail is null or char_length(mail) > 254 or mail !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then perform private.fail('invalid', 'This isn''t an email address.'); end if;
  if exists (select 1 from public.members m join auth.users u on u.id = m.user_id where m.workspace_id = workspace and lower(u.email) = mail) then perform private.fail('conflict', 'They are in this workspace already. Change their role instead.'); end if;
  if exists (select 1 from public.invites i where i.workspace_id = workspace and i.email = mail) then perform private.fail('conflict', 'They are invited already. Cancel that invitation to change it.'); end if;
  if (select count(*) from public.invites i where i.workspace_id = workspace) >= 100 then perform private.fail('refused', 'There are 100 open invitations, the most a workspace can have. Cancel one first.'); end if;
  insert into public.invites (workspace_id, email, role, invited_by, inviter_name) values (workspace, mail, new_role, private.me(), private.my_name(workspace)) returning id into sent;
  perform private.record(workspace, request_id, acted_by, role, 'member.invite', 'invite', sent, null, jsonb_build_object('role', new_role));
  return jsonb_build_object('id', sent);
end $$;

create function public.list_invites(workspace uuid) returns jsonb language plpgsql stable set search_path = ''
as $$
declare role text := private.role_in(workspace);
begin
  if role is null then perform private.not_here('This workspace'); end if;
  if not private.may(role, 'member.manage') then perform private.not_allowed(); end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'email', i.email, 'role', i.role) order by i.created_at, i.id), '[]') from public.invites i where i.workspace_id = workspace);
end $$;

create function public.cancel_invite(request_id text, acted_by text, workspace uuid, invitation uuid) returns void language plpgsql security definer set search_path = ''
as $$
declare role text := private.enter(workspace);
begin
  perform private.allow(role, 'member.manage', acted_by);
  delete from public.invites i where i.workspace_id = workspace and i.id = invitation;
  if not found then perform private.not_here('This invitation'); end if;
  perform private.record(workspace, request_id, acted_by, role, 'member.uninvite', 'invite', invitation, null, '{}');
end $$;

-- The invitations waiting for the person signed in.
create function public.my_invites() returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'workspace', w.name, 'role', i.role, 'from', i.inviter_name) order by i.created_at, i.id), '[]')
  from public.invites i join public.workspaces w on w.id = i.workspace_id
  where i.email = private.my_email() and w.deleted_at is null and private.role_in(w.id) is null
$$;

create function public.join_workspace(request_id text, acted_by text, invitation uuid) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare i public.invites; ws uuid;
begin
  if acted_by is distinct from 'person' then perform private.not_allowed(); end if;
  select workspace_id into ws from public.invites where id = invitation and email = private.my_email();
  perform 1 from public.workspaces w where w.id = ws and w.deleted_at is null for update;
  if not found then perform private.not_here('This invitation'); end if;
  if private.role_in(ws) is not null then perform private.fail('conflict', 'You are in this workspace already.'); end if;
  -- It may have been cancelled while this waited.
  delete from public.invites where id = invitation returning * into i;
  if not found then perform private.not_here('This invitation'); end if;
  insert into public.members (workspace_id, user_id, name, role) values (ws, private.me(), private.own_name(), i.role);
  perform private.record(ws, request_id, acted_by, null, 'member.add', 'member', private.me(), null, jsonb_build_object('role', i.role, 'invite', i.id));
  return jsonb_build_object('id', ws);
end $$;

create function public.set_role(request_id text, acted_by text, workspace uuid, person uuid, new_role text) returns void language plpgsql security definer set search_path = ''
as $$
declare role text := private.enter(workspace); was text;
begin
  perform private.allow(role, 'member.manage', acted_by);
  if new_role is null or new_role not in ('viewer', 'analyst', 'engineer', 'owner') then perform private.fail('invalid', 'This role isn''t one of the four.'); end if;
  select m.role into was from public.members m where m.workspace_id = workspace and m.user_id = person;
  if not found then perform private.not_here('This member'); end if;
  perform private.keep_an_owner(workspace, person, new_role);
  update public.members m set role = new_role where m.workspace_id = workspace and m.user_id = person;
  perform private.record(workspace, request_id, acted_by, role, 'member.role', 'member', person, null, jsonb_build_object('from', was, 'to', new_role));
end $$;

create function public.remove_member(request_id text, acted_by text, workspace uuid, person uuid) returns void language plpgsql security definer set search_path = ''
as $$
declare role text := private.enter(workspace); was text; leaving boolean := person = private.me();
begin
  if leaving then
    if acted_by is distinct from 'person' then perform private.not_allowed(); end if;
  else perform private.allow(role, 'member.manage', acted_by);
  end if;
  select m.role into was from public.members m where m.workspace_id = workspace and m.user_id = person;
  if not found then perform private.not_here('This member'); end if;
  perform private.keep_an_owner(workspace, person, null);
  delete from public.members m where m.workspace_id = workspace and m.user_id = person;
  perform private.record(workspace, request_id, acted_by, role, 'member.remove', 'member', person, null, jsonb_build_object('role', was, 'left', leaving));
end $$;

create function public.save_work(request_id text, acted_by text, workspace uuid, metadata jsonb) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare role text := private.enter(workspace); at timestamptz := clock_timestamp();
begin
  perform private.allow(role, 'work.save', acted_by);
  perform private.check_metadata(save_work.metadata);
  insert into public.works (workspace_id, user_id, metadata, saved_at) values (workspace, private.me(), save_work.metadata, at)
    on conflict (workspace_id, user_id) do update set metadata = excluded.metadata, saved_at = excluded.saved_at;
  perform private.record(workspace, request_id, acted_by, role, 'work.save', 'member', private.me(), null, private.counts(save_work.metadata, '[]') - 'bytes' - 'snapshots' - 'personal');
  return jsonb_build_object('savedAt', at);
end $$;

create function public.get_work(workspace uuid) returns jsonb language plpgsql stable set search_path = ''
as $$
begin
  if private.role_in(workspace) is null then perform private.not_here('This workspace'); end if;
  return (select jsonb_build_object('metadata', w.metadata, 'savedAt', w.saved_at) from public.works w where w.workspace_id = workspace and w.user_id = private.me());
end $$;

create function public.delete_work(request_id text, acted_by text, workspace uuid) returns void language plpgsql security definer set search_path = ''
as $$
declare role text := private.enter(workspace);
begin
  perform private.allow(role, 'work.save', acted_by);
  delete from public.works w where w.workspace_id = workspace and w.user_id = private.me();
  if found then perform private.record(workspace, request_id, acted_by, role, 'work.delete', 'member', private.me(), null, '{}'); end if;
end $$;

create function public.list_connections(workspace uuid) returns jsonb language plpgsql stable set search_path = ''
as $$
begin
  if private.role_in(workspace) is null then perform private.not_here('This workspace'); end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'url', c.url) order by c.created_at, c.id), '[]') from public.connections c where c.workspace_id = workspace);
end $$;

create function public.add_connection(request_id text, acted_by text, workspace uuid, name text, url text) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare role text := private.enter(workspace); id uuid;
begin
  perform private.allow(role, 'connection.list', acted_by);
  if coalesce(char_length(btrim(add_connection.name)), 0) not between 1 and 100 then perform private.fail('invalid', 'Give the connection a name of up to 100 characters.'); end if;
  if exists (select 1 from public.connections c where c.workspace_id = workspace and c.url = add_connection.url) then perform private.fail('conflict', 'This server is listed already.'); end if;
  if (select count(*) from public.connections c where c.workspace_id = workspace) >= 50 then perform private.fail('conflict', 'A workspace lists up to 50 connections. Remove one first.'); end if;
  insert into public.connections (workspace_id, name, url) values (workspace, btrim(add_connection.name), add_connection.url) returning connections.id into id;
  perform private.record(workspace, request_id, acted_by, role, 'connection.add', 'connection', id, null, '{}');
  return jsonb_build_object('id', id);
exception when check_violation or not_null_violation then
  perform private.fail('invalid', 'Give only the address of the server, such as https://clickhouse.example.com:8443.');
end $$;

create function public.remove_connection(request_id text, acted_by text, workspace uuid, connection uuid) returns void language plpgsql security definer set search_path = ''
as $$
declare role text := private.enter(workspace);
begin
  perform private.allow(role, 'connection.list', acted_by);
  delete from public.connections c where c.id = connection and c.workspace_id = workspace;
  if not found then perform private.not_here('This connection'); end if;
  perform private.record(workspace, request_id, acted_by, role, 'connection.remove', 'connection', connection, null, '{}');
end $$;

create function public.list_products(workspace uuid) returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare role text := private.role_in(workspace); every boolean;
begin
  if role is null then perform private.not_here('This workspace'); end if;
  -- That a version was withdrawn is said from Engineer up. What it held is not.
  every := private.may(role, 'draft.read');
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'public', p.public, 'versions', coalesce(l.versions, '[]'), 'title', coalesce(nullif(t.m #>> '{layout,header,title}', ''), t.m #>> '{datasets,0,name}'))
      || case when d.version is null then '{}' else jsonb_build_object('draft', jsonb_build_object('version', d.version, 'revision', d.revision, 'submitted', d.submitted, 'author', jsonb_build_object('userId', d.author_id, 'name', d.author_name))) end order by p.created_at, p.id), '[]')
    from public.products p
    left join lateral (select jsonb_agg(jsonb_build_object('version', v.version, 'publishedAt', v.published_at, 'publishedBy', jsonb_build_object('userId', v.published_by, 'name', v.publisher_name), 'state', v.state) order by v.version desc) as versions
      from public.versions v where v.product_id = p.id and (v.state = 'published' or (every and v.state <> 'draft'))) l on true
    left join public.versions d on d.product_id = p.id and d.state = 'draft' and private.may(role, 'draft.read', d.author_id = private.me())
    left join lateral (select v.metadata as m from public.versions v where v.product_id = p.id and (v.state <> 'draft' or v.version = d.version)
      order by v.state = 'published' desc, v.state = 'draft' desc, v.version desc limit 1) t on true
    where p.workspace_id = workspace and (l.versions is not null or d.version is not null));
end $$;

create function public.create_draft(request_id text, acted_by text, workspace uuid, metadata jsonb, files jsonb, product uuid default null, origin jsonb default null) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare role text := private.enter(workspace); kept jsonb; v int; id uuid := product; mine boolean;
begin
  perform private.allow(role, 'draft.create', acted_by);
  kept := private.checked_content(workspace, metadata, files);
  if product is not null then
    select x.author_id = private.me() into mine from public.versions x where x.product_id = product and x.state = 'draft';
    -- A withdrawn version can be followed by a better one. A product that is only someone else's draft isn't yours to see.
    if not exists (select 1 from public.products p where p.id = product and p.workspace_id = workspace)
      or not (exists (select 1 from public.versions x where x.product_id = product and x.state <> 'draft') or private.may(role, 'draft.read', coalesce(mine, false))) then perform private.not_here('This Data Product'); end if;
    if exists (select 1 from public.versions x where x.product_id = product and x.state = 'draft') then perform private.fail('conflict', 'The next version of this Data Product is already a draft. Change that one, or delete it first.'); end if;
  else insert into public.products (workspace_id) values (workspace) returning products.id into id;
  end if;
  select coalesce(max(x.version), 0) + 1 into v from public.versions x where x.product_id = id;
  insert into public.versions (product_id, version, workspace_id, author_id, author_name, editors, metadata) values (id, v, workspace, private.me(), private.my_name(workspace), array[private.me()], create_draft.metadata);
  perform private.store_files(workspace, id, v, kept);
  if origin is not null then perform private.store_origin(id, v, origin); end if;
  perform private.record(workspace, request_id, acted_by, role, 'draft.create', 'version', id, v, jsonb_build_object('revision', 1) || private.counts(metadata, kept));
  return jsonb_build_object('productId', id, 'version', v, 'revision', 1);
end $$;

-- Reads as the person asking, so row-level security decides.
create function public.get_draft(product uuid) returns jsonb language plpgsql stable set search_path = ''
as $$
declare v public.versions;
begin
  select * into v from public.versions x where x.product_id = product and x.state = 'draft';
  if not found then perform private.not_here('This draft'); end if;
  return jsonb_build_object('productId', v.product_id, 'version', v.version, 'revision', v.revision, 'submitted', v.submitted, 'updatedAt', v.updated_at,
    'author', jsonb_build_object('userId', v.author_id, 'name', v.author_name), 'metadata', v.metadata, 'snapshots', public.version_files_json(v.product_id, v.version), 'reviews', public.reviews_json(v.product_id, v.version)) || public.origin_json(v.product_id, v.version);
end $$;

create function public.version_files_json(product uuid, v int) returns jsonb language sql stable set search_path = ''
as $$ select coalesce(jsonb_agg(jsonb_build_object('datasetId', dataset_id, 'sha256', sha256, 'bytes', bytes) order by dataset_id), '[]') from public.version_files where product_id = product and version = v $$;
create function public.reviews_json(product uuid, v int) returns jsonb language sql stable set search_path = ''
as $$ select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'item', item, 'by', jsonb_build_object('userId', by_id, 'name', by_name), 'at', at) order by at, kind, item), '[]') from public.reviews where product_id = product and version = v $$;

-- Nothing where there is none, or it isn't yours to see.
create function public.origin_json(product uuid, v int) returns jsonb language sql stable set search_path = ''
as $$ select coalesce((select jsonb_build_object('origin', jsonb_strip_nulls(jsonb_build_object('address', o.address, 'query', o.query, 'notes', o.notes))) from public.origins o where o.product_id = product and o.version = v), '{}') $$;

create function public.save_draft(request_id text, acted_by text, product uuid, revision int, metadata jsonb, files jsonb, origin jsonb default null) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare got record; d public.versions; role text; before jsonb; kept jsonb; dropped int;
begin
  select * into got from private.draft_at(product, revision, 'draft.save', acted_by); d := got.d; role := got.role;
  kept := private.checked_content(d.workspace_id, metadata, files);
  before := private.files_of(product, d.version);
  -- A check goes when what it was of isn't the same any more.
  delete from public.reviews r where r.product_id = product and r.version = d.version and not exists (
    select 1 from private.check_items(d.metadata, before) a join private.check_items(save_draft.metadata, kept) b using (kind, item, seen) where a.kind = r.kind and a.item = r.item);
  get diagnostics dropped = row_count;
  update public.versions v set metadata = save_draft.metadata, revision = d.revision + 1, updated_at = now(), editors = case when private.me() = any (v.editors) then v.editors else v.editors || private.me() end where v.product_id = product and v.version = d.version;
  perform private.store_files(d.workspace_id, product, d.version, kept);
  if origin is not null then perform private.store_origin(product, d.version, origin); end if;
  perform private.record(d.workspace_id, request_id, acted_by, role, 'draft.save', 'version', product, d.version, jsonb_build_object('revision', d.revision + 1, 'checksDropped', dropped) || private.counts(metadata, kept));
  return jsonb_build_object('productId', product, 'revision', d.revision + 1, 'workspaceId', d.workspace_id, 'loose', private.now_loose(d.workspace_id, before));
end $$;

create function public.submit_draft(request_id text, acted_by text, product uuid, revision int) returns void language plpgsql security definer set search_path = ''
as $$
declare got record; d public.versions; role text;
begin
  select * into got from private.draft_at(product, revision, 'draft.submit', acted_by); d := got.d; role := got.role;
  if d.submitted then perform private.fail('conflict', 'This draft is already waiting for review.'); end if;
  update public.versions v set submitted = true where v.product_id = product and v.version = d.version;
  perform private.record(d.workspace_id, request_id, acted_by, role, 'draft.submit', 'version', product, d.version, jsonb_build_object('revision', d.revision));
end $$;

create function public.record_review(request_id text, acted_by text, product uuid, revision int, kind text, item text, ok boolean) returns void language plpgsql security definer set search_path = ''
as $$
declare got record; d public.versions; role text;
begin
  select * into got from private.draft_at(product, revision, 'review.record', acted_by); d := got.d; role := got.role;
  if ok is null then perform private.fail('invalid', 'Say whether it is right.'); end if;
  if not exists (select 1 from private.check_items(d.metadata, '[]') i where i.kind = record_review.kind and i.item = record_review.item) then perform private.not_here('What you checked'); end if;
  delete from public.reviews r where r.product_id = product and r.version = d.version and r.kind = record_review.kind and r.item = record_review.item;
  if ok then insert into public.reviews (product_id, version, kind, item, by_id, by_name) values (product, d.version, record_review.kind, record_review.item, private.me(), private.my_name(d.workspace_id)); end if;
  perform private.record(d.workspace_id, request_id, acted_by, role, 'review.record', 'version', product, d.version, jsonb_build_object('revision', d.revision, 'kind', kind, 'item', item, 'ok', ok));
end $$;

create function public.delete_draft(request_id text, acted_by text, product uuid, revision int) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare got record; d public.versions; role text; before jsonb; loose jsonb;
begin
  select * into got from private.draft_at(product, revision, 'draft.delete', acted_by); d := got.d; role := got.role;
  before := private.files_of(product, d.version);
  delete from public.versions v where v.product_id = product and v.version = d.version;
  delete from public.products p where p.id = product and not exists (select 1 from public.versions v where v.product_id = product);
  loose := private.now_loose(d.workspace_id, before);
  perform private.record(d.workspace_id, request_id, acted_by, role, 'draft.delete', 'version', product, d.version, jsonb_build_object('revision', d.revision, 'files', jsonb_array_length(loose)));
  return jsonb_build_object('workspaceId', d.workspace_id, 'loose', loose);
end $$;

create function public.publish_draft(request_id text, acted_by text, product uuid, revision int) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare got record; d public.versions; role text; left_over text; checks int; own boolean;
begin
  select * into got from private.draft_at(product, revision, 'version.publish', acted_by); d := got.d; role := got.role;
  select string_agg('"' || (q ->> 'title') || '"', ', ') into left_over from (select q from jsonb_array_elements(d.metadata -> 'questions') q
    where not exists (select 1 from public.reviews r where r.product_id = product and r.version = d.version and r.kind = 'question' and r.item = q ->> 'id') limit 5) x;
  if left_over is not null then perform private.fail('invalid', 'Check every question before you publish. Still to check: ' || left_over || '.'); end if;
  select count(*) into checks from public.reviews r where r.product_id = product and r.version = d.version;
  own := private.me() = any (d.editors);
  update public.versions v set state = 'published', published_by = private.me(), publisher_name = private.my_name(d.workspace_id), published_at = now(), own_work = own where v.product_id = product and v.version = d.version;
  perform private.record(d.workspace_id, request_id, acted_by, role, 'version.publish', 'version', product, d.version, jsonb_build_object('revision', d.revision, 'checks', checks, 'ownWork', own) || private.counts(d.metadata, private.files_of(product, d.version)));
  return jsonb_build_object('version', d.version);
end $$;

-- It runs with more rights, for what is public in other workspaces, so it asks may_open itself, and who may see the origin.
create function public.get_published(product uuid, wanted int default null) returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v public.versions; ours boolean;
begin
  select * into v from public.versions x where x.product_id = product and x.state = 'published' and (wanted is null or x.version = wanted) and private.may_open(x.product_id, x.version) order by x.version desc limit 1;
  if not found then perform private.not_here(case when wanted is null then 'This Data Product' else 'This version' end); end if;
  ours := private.may(private.role_in(v.workspace_id), 'draft.read', v.author_id = private.me());
  return jsonb_build_object('productId', v.product_id, 'workspaceId', v.workspace_id, 'version', v.version, 'metadata', v.metadata, 'snapshots', public.version_files_json(v.product_id, v.version), 'reviews', public.reviews_json(v.product_id, v.version),
    'author', jsonb_build_object('userId', v.author_id, 'name', v.author_name), 'publishedBy', jsonb_build_object('userId', v.published_by, 'name', v.publisher_name), 'publishedAt', v.published_at, 'ownWork', v.own_work) || case when ours then public.origin_json(v.product_id, v.version) else '{}' end;
end $$;

create function private.version_at(product uuid, wanted int, what text, acted_by text, out v public.versions, out role text) language plpgsql security definer set search_path = ''
as $$
declare ws uuid;
begin
  select workspace_id into ws from public.products where id = product;
  if ws is null or private.role_in(ws) is null then perform private.not_here('This Data Product'); end if;
  role := private.enter(ws);
  perform private.allow(role, what, acted_by);
  select * into v from public.versions x where x.product_id = product and x.version = wanted and x.state <> 'draft';
  if not found then perform private.not_here('This version'); end if;
end $$;

create function public.withdraw_version(request_id text, acted_by text, product uuid, version int) returns void language plpgsql security definer set search_path = ''
as $$
declare got record; v public.versions; role text;
begin
  select * into got from private.version_at(product, version, 'version.withdraw', acted_by); v := got.v; role := got.role;
  if v.state <> 'published' then perform private.fail('conflict', 'Readers can no longer open this version already.'); end if;
  update public.versions x set state = 'withdrawn' where x.product_id = product and x.version = v.version;
  perform private.record(v.workspace_id, request_id, acted_by, role, 'version.withdraw', 'version', product, v.version, '{}');
end $$;

create function public.purge_version(request_id text, acted_by text, product uuid, version int) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare got record; v public.versions; role text; files jsonb; loose jsonb; done jsonb;
begin
  select * into got from private.version_at(product, version, 'version.purge', acted_by); v := got.v; role := got.role;
  if v.state = 'purged' then perform private.fail('conflict', 'This version''s data is gone already.'); end if;
  update public.versions x set state = 'purged' where x.product_id = product and x.version = v.version;
  files := private.files_of(product, v.version);
  loose := private.now_loose(v.workspace_id, files);
  done := jsonb_build_object('files', jsonb_array_length(loose), 'filesKept', (select count(distinct f ->> 'sha256') from jsonb_array_elements(files) f) - jsonb_array_length(loose));
  perform private.record(v.workspace_id, request_id, acted_by, role, 'version.purge', 'version', product, v.version, done);
  return done || jsonb_build_object('workspaceId', v.workspace_id, 'loose', loose);
end $$;

create function public.set_public(request_id text, acted_by text, product uuid, is_public boolean) returns void language plpgsql security definer set search_path = ''
as $$
declare ws uuid; role text; was boolean;
begin
  select workspace_id into ws from public.products where id = product;
  if ws is null or private.role_in(ws) is null then perform private.not_here('This Data Product'); end if;
  role := private.enter(ws);
  perform private.allow(role, 'product.public', acted_by);
  select p.public into was from public.products p where p.id = product;
  if is_public is null then perform private.fail('invalid', 'Say whether it is public.'); end if;
  if is_public and private.newest(product) is null then perform private.fail('invalid', 'Publish a version first.'); end if;
  if was = is_public then perform private.fail('conflict', case when was then 'It is public already.' else 'It is private already.' end); end if;
  update public.products p set public = is_public where p.id = product;
  perform private.record(ws, request_id, acted_by, role, 'product.public', 'product', product, null, jsonb_build_object('public', is_public));
end $$;

-- Oldest first. With `before`, the last ones there were before that.
create function public.audit_log(workspace uuid, after bigint default 0, most int default 200, before bigint default null) returns jsonb language plpgsql stable set search_path = ''
as $$
declare role text := private.role_in(workspace);
begin
  if role is null then perform private.not_here('This workspace'); end if;
  if not private.may(role, 'audit.read') then perform private.not_allowed(); end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('seq', e.seq, 'at', e.at, 'workspaceId', e.workspace_id, 'requestId', e.request_id, 'actor', jsonb_build_object('kind', e.actor_kind, 'id', e.actor_id), 'roleAtTime', e.role_at_time, 'action', e.action,
      'target', jsonb_build_object('kind', e.target_kind, 'id', e.target_id) || case when e.target_version is null then '{}' else jsonb_build_object('version', e.target_version) end, 'details', e.details) order by e.seq), '[]')
    from (select * from public.audit_events a where a.workspace_id = workspace and a.seq > after and (audit_log.before is null or a.seq < audit_log.before) order by case when audit_log.before is null then a.seq else -a.seq end limit least(greatest(most, 0), 1000)) e);
end $$;

-- ---------- The data ----------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('snapshots', 'snapshots', false, 52428800, array['application/gzip']);

-- A file is at <workspace>/<SHA-256>. Null for any other name.
create function private.workspace_of(object_name text) returns uuid language sql immutable set search_path = ''
as $$ select case when object_name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{64}$' then split_part(object_name, '/', 1)::uuid end $$;

create function private.may_open_file(object_name text) returns boolean language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.version_files f where f.workspace_id = private.workspace_of(object_name) and f.sha256 = split_part(object_name, '/', 2) and private.may_open(f.product_id, f.version)) $$;

-- May be deleted: nothing names it, and you could have put it there, or you deleted its workspace.
create function private.may_delete_file(object_name text) returns boolean language sql stable security definer set search_path = ''
as $$
  select private.workspace_of(object_name) is not null and not private.is_named(private.workspace_of(object_name), split_part(object_name, '/', 2))
    and (private.may(private.role_in(private.workspace_of(object_name)), 'draft.create')
      or exists (select 1 from public.workspaces w where w.id = private.workspace_of(object_name) and w.deleted_at is not null and w.deleted_by = private.me()))
$$;

-- With the share links, under the 1 GB of the free plan. Storage checks the rules before it knows a new file's size.
create function private.snapshot_space_left() returns boolean language sql stable security definer set search_path = ''
as $$ select coalesce(sum((metadata ->> 'size')::bigint), 0) < 900 * 1024 * 1024 from storage.objects $$;

create function private.may_upload(object_name text) returns boolean language sql stable security definer set search_path = ''
as $$ select private.may(private.role_in(private.workspace_of(object_name)), 'draft.create') and private.snapshot_space_left() $$;

create policy "Analysts upload snapshots to their workspace" on storage.objects for insert to authenticated
  with check (bucket_id = 'snapshots' and storage.allow_any_operation(array['object.upload']) and private.may_upload(name));
create policy "A snapshot is read by who may open a version that names it" on storage.objects for select to authenticated
  using (bucket_id = 'snapshots' and storage.allow_any_operation(array['object.get_authenticated_info', 'object.get_authenticated']) and private.may_open_file(name));
create policy "Snapshots nothing names are found to be deleted" on storage.objects for select to authenticated
  using (bucket_id = 'snapshots' and storage.allow_any_operation(array['object.delete', 'object.delete_many']) and private.may_delete_file(name));
create policy "Snapshots nothing names are deleted" on storage.objects for delete to authenticated
  using (bucket_id = 'snapshots' and private.may_delete_file(name));

-- Storage gives one answer for every refusal, so the app asks these first, to say why.
create function public.check_upload(workspace uuid) returns void language plpgsql stable security definer set search_path = ''
as $$
declare role text := private.role_in(workspace);
begin
  if role is null then perform private.not_here('This workspace'); end if;
  if not private.may(role, 'draft.create') then perform private.not_allowed(); end if;
  if not private.snapshot_space_left() then perform private.fail('conflict', 'There is no room for more data right now. Nothing was uploaded.'); end if;
end $$;
create function public.check_delete(workspace uuid, sha text) returns void language plpgsql stable security definer set search_path = ''
as $$
declare role text := private.role_in(workspace);
begin
  if role is null then perform private.not_here('This workspace'); end if;
  if not private.may(role, 'draft.create') then perform private.not_allowed(); end if;
  if private.is_named(workspace, sha) then perform private.fail('conflict', 'A draft or a version uses this data.'); end if;
end $$;

-- Files left by an upload that was given up, or by a deletion that was cut short. A day old, so none is still on its way.
create function public.loose_files(workspace uuid) returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(split_part(x.name, '/', 2)), '[]') from (select o.name from storage.objects o
    where o.bucket_id = 'snapshots' and o.name like workspace::text || '/%' and o.created_at < now() - interval '1 day' and private.may_delete_file(o.name) limit 100) x
$$;

-- ---------- Who may call what ----------

-- Postgres lets everyone run a new function, and Supabase gives it to guests by name.
revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.shares_of_mine(), private.share_files_of_mine(), private.share_space_left() to authenticated;
grant execute on function private.is_shared(text) to anon, authenticated;
-- What the rules above and the functions that read as the person asking need.
grant execute on function private.me(), private.role_in(uuid), private.may(text, text, boolean, text), private.at_least(text, text), private.may_open(uuid, int), private.may_list(uuid, int), private.may_open_file(text), private.may_delete_file(text), private.may_upload(text),
  private.fail(text, text), private.not_allowed(), private.not_here(text) to authenticated;

revoke all on function
  public.create_workspace(text, text, text), public.list_workspaces(), public.delete_workspace(text, text, uuid), public.list_members(uuid), public.invite(text, text, uuid, text, text), public.list_invites(uuid), public.cancel_invite(text, text, uuid, uuid), public.my_invites(), public.join_workspace(text, text, uuid), public.save_work(text, text, uuid, jsonb), public.get_work(uuid), public.delete_work(text, text, uuid), public.set_role(text, text, uuid, uuid, text), public.remove_member(text, text, uuid, uuid),
  public.list_products(uuid), public.list_connections(uuid), public.add_connection(text, text, uuid, text, text), public.remove_connection(text, text, uuid, uuid), public.origin_json(uuid, int), public.create_draft(text, text, uuid, jsonb, jsonb, uuid, jsonb), public.get_draft(uuid), public.version_files_json(uuid, int), public.reviews_json(uuid, int), public.save_draft(text, text, uuid, int, jsonb, jsonb, jsonb), public.submit_draft(text, text, uuid, int), public.record_review(text, text, uuid, int, text, text, boolean), public.delete_draft(text, text, uuid, int),
  public.publish_draft(text, text, uuid, int), public.get_published(uuid, int), public.withdraw_version(text, text, uuid, int), public.purge_version(text, text, uuid, int), public.set_public(text, text, uuid, boolean), public.audit_log(uuid, bigint, int, bigint), public.check_upload(uuid), public.check_delete(uuid, text), public.loose_files(uuid)
  from public, anon;
grant execute on function
  public.create_workspace(text, text, text), public.list_workspaces(), public.delete_workspace(text, text, uuid), public.list_members(uuid), public.invite(text, text, uuid, text, text), public.list_invites(uuid), public.cancel_invite(text, text, uuid, uuid), public.my_invites(), public.join_workspace(text, text, uuid), public.save_work(text, text, uuid, jsonb), public.get_work(uuid), public.delete_work(text, text, uuid), public.set_role(text, text, uuid, uuid, text), public.remove_member(text, text, uuid, uuid),
  public.list_products(uuid), public.list_connections(uuid), public.add_connection(text, text, uuid, text, text), public.remove_connection(text, text, uuid, uuid), public.origin_json(uuid, int), public.create_draft(text, text, uuid, jsonb, jsonb, uuid, jsonb), public.get_draft(uuid), public.version_files_json(uuid, int), public.reviews_json(uuid, int), public.save_draft(text, text, uuid, int, jsonb, jsonb, jsonb), public.submit_draft(text, text, uuid, int), public.record_review(text, text, uuid, int, text, text, boolean), public.delete_draft(text, text, uuid, int),
  public.publish_draft(text, text, uuid, int), public.get_published(uuid, int), public.withdraw_version(text, text, uuid, int), public.purge_version(text, text, uuid, int), public.set_public(text, text, uuid, boolean), public.audit_log(uuid, bigint, int, bigint), public.check_upload(uuid), public.check_delete(uuid, text), public.loose_files(uuid)
  to authenticated;
