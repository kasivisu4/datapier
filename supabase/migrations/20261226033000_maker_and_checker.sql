-- Maker and checker (ADR 0004, rules 22 to 28): what is put before the person who checks a draft, their way to send it back,
-- and the record of who signed off on each version. A draft has to be submitted before it can be published.

-- What was submitted last, and what a checker asked to change. Frozen with the version when it is published.
create table public.submissions (
  product_id uuid not null,
  version int not null,
  maker_id uuid not null,
  maker_name text not null,
  submitted_at timestamptz not null,
  release_note text check (char_length(release_note) between 1 and 2000),
  -- The Review Artifact: names, counts and titles. Null once the draft was changed or sent back.
  artifact jsonb,
  sql_sha256 text check (sql_sha256 ~ '^[0-9a-f]{64}$'),
  returned_by uuid,
  returner_name text,
  returned_at timestamptz,
  change_note text check (char_length(change_note) between 1 and 2000),
  primary key (product_id, version),
  foreign key (product_id, version) references public.versions (product_id, version) on delete cascade,
  check ((artifact is null) = (sql_sha256 is null)),
  check ((returned_by is null) = (returned_at is null) and (returned_by is null) = (change_note is null))
);

-- The compiled SQL of a version, as evidence. Nothing runs it. Apart from the metadata, because it goes with the data.
create table public.sql_evidence (
  product_id uuid not null,
  version int not null,
  sql text not null check (char_length(sql) <= 2000000),
  primary key (product_id, version),
  foreign key (product_id, version) references public.versions (product_id, version) on delete cascade
);

-- One for each publication.
create table public.sign_offs (
  product_id uuid not null,
  version int not null,
  maker_id uuid not null,
  maker_name text not null,
  checker_id uuid not null,
  checker_name text not null,
  at timestamptz not null,
  -- The checker had also submitted it, or written some of it.
  self_verified boolean not null,
  release_note text,
  snapshot_sha256 text not null check (snapshot_sha256 ~ '^[0-9a-f]{64}$'),
  sql_sha256 text not null check (sql_sha256 ~ '^[0-9a-f]{64}$'),
  primary key (product_id, version),
  foreign key (product_id, version) references public.versions (product_id, version) on delete cascade
);

-- The columns someone left out of the draft: a name, and whether it may say who someone is.
alter table public.origins add column left_out jsonb;

-- ---------- What can never change, whoever asks ----------

create trigger submissions_stay before insert or update or delete on public.submissions for each row execute function private.parts_stay();
create trigger sign_offs_stay before insert or update or delete on public.sign_offs for each row execute function private.parts_stay();

-- Like the other parts, but it goes when the version's data does.
create function private.sql_stays() returns trigger language plpgsql security definer set search_path = ''
as $$
declare r record; v public.versions;
begin
  r := case tg_op when 'INSERT' then new else old end;
  select * into v from public.versions where product_id = r.product_id and version = r.version;
  if v.state <> 'draft' and not (tg_op = 'DELETE' and v.state = 'purged') and not private.workspace_is_gone(v.workspace_id) then raise exception 'A published version never changes.' using errcode = 'PT403'; end if;
  return case tg_op when 'DELETE' then old else new end;
end $$;
create trigger sql_evidence_stays before insert or update or delete on public.sql_evidence for each row execute function private.sql_stays();

-- ---------- Reading ----------

-- Who may read a draft of it, before and after it is published, withdrawn or purged.
create function private.may_review(product uuid, v int) returns boolean language sql stable security definer set search_path = ''
as $$ select coalesce((select private.may(private.role_in(x.workspace_id), 'draft.read', x.author_id = private.me()) from public.versions x where x.product_id = product and x.version = v), false) $$;

alter table public.submissions enable row level security;
alter table public.sql_evidence enable row level security;
alter table public.sign_offs enable row level security;
revoke all on public.submissions, public.sql_evidence, public.sign_offs from public, anon, authenticated;
grant select on public.submissions, public.sql_evidence, public.sign_offs to authenticated;
create policy "Reviews are read by who may read a draft of it" on public.submissions for select to authenticated using (private.may_review(product_id, version));
create policy "SQL is read by who may read a draft of it" on public.sql_evidence for select to authenticated using (private.may_review(product_id, version));
create policy "Sign-offs are read by who may read a draft of it" on public.sign_offs for select to authenticated using (private.may_review(product_id, version));

-- ---------- Checking what is stored ----------

-- The schemas in src/core/reviewArtifact.ts and src/core/metadata.ts. Written by src/app/reviewSchema.test.ts.
create table private.review_schemas (name text primary key, schema jsonb not null);
alter table private.review_schemas enable row level security;
revoke all on private.review_schemas from public, anon, authenticated;
-- schemas: start
insert into private.review_schemas (name, schema) values
  ('artifact', $schema${"type":"object","additionalProperties":false,"required":["v","data","columns","specs","preflight"],"properties":{"v":{"type":"integer","minimum":1,"maximum":1},"data":{"type":"object","additionalProperties":false,"required":["name","rows","sha256"],"properties":{"name":{"type":"string","maxLength":200},"rows":{"type":"integer","minimum":0},"totalRows":{"type":"integer","minimum":0},"sha256":{"type":"string","pattern":"^[0-9a-f]{64}$"},"from":{"type":"string","enum":["file","link","clickhouse","share","product"]},"at":{"type":"string","pattern":"^\\d{4}-\\d\\d-\\d\\dT[\\d:.]+Z$"}}},"columns":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["name","missing"],"properties":{"name":{"type":"string","maxLength":1000},"personal":{"const":true},"missing":{"type":"string","enum":["pass","warn","fail"]}}},"maxItems":5000},"leftOut":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["name"],"properties":{"name":{"type":"string","maxLength":1000},"personal":{"const":true}}},"maxItems":5000},"since":{"type":"object","additionalProperties":false,"required":["version","newData","filters","columns","definitions","charts","words","questions"],"properties":{"version":{"type":"integer","minimum":1},"newData":{"type":"boolean"},"filters":{"type":"boolean"},"columns":{"type":"object","additionalProperties":false,"required":["added","removed"],"properties":{"added":{"type":"array","items":{"type":"string","maxLength":1000},"maxItems":5000},"removed":{"type":"array","items":{"type":"string","maxLength":1000},"maxItems":5000}}},"definitions":{"type":"array","items":{"type":"string","maxLength":200},"maxItems":5000},"charts":{"type":"object","additionalProperties":false,"required":["added","removed","changed"],"properties":{"added":{"type":"array","items":{"type":"string","maxLength":200},"maxItems":5000},"removed":{"type":"array","items":{"type":"string","maxLength":200},"maxItems":5000},"changed":{"type":"array","items":{"type":"string","maxLength":200},"maxItems":5000}}},"words":{"type":"object","additionalProperties":false,"required":["added","removed","changed"],"properties":{"added":{"type":"array","items":{"type":"string","maxLength":200},"maxItems":5000},"removed":{"type":"array","items":{"type":"string","maxLength":200},"maxItems":5000},"changed":{"type":"array","items":{"type":"string","maxLength":200},"maxItems":5000}}},"questions":{"type":"object","additionalProperties":false,"required":["added","removed","changed"],"properties":{"added":{"type":"array","items":{"type":"string","maxLength":200},"maxItems":5000},"removed":{"type":"array","items":{"type":"string","maxLength":200},"maxItems":5000},"changed":{"type":"array","items":{"type":"string","maxLength":200},"maxItems":5000}}}}},"specs":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["kind","id","title"],"properties":{"kind":{"type":"string","enum":["chart","question"]},"id":{"type":"string","maxLength":200},"title":{"type":"string","maxLength":200}}},"maxItems":5000},"preflight":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["id","result","count","items"],"properties":{"id":{"type":"string","enum":["definitions","missing","charts","checks","takeaways"]},"result":{"type":"string","enum":["pass","warn","fail"]},"count":{"type":"integer","minimum":0},"items":{"type":"array","items":{"type":"string","maxLength":1000},"maxItems":100}}},"maxItems":5}}}$schema$),
  ('sql', $schema${"type":"array","items":{"type":"object","additionalProperties":false,"required":["kind","id","sql"],"properties":{"kind":{"type":"string","enum":["view","chart","question"]},"id":{"type":"string","maxLength":200},"sql":{"type":"string","minLength":1,"maxLength":200000}}},"maxItems":5000}$schema$),
  ('leftOut', $schema${"type":"array","items":{"type":"object","additionalProperties":false,"required":["name"],"properties":{"name":{"type":"string","maxLength":1000},"personal":{"const":true}}},"maxItems":5000}$schema$);
-- schemas: end

create or replace function private.store_origin(product uuid, v int, origin jsonb) returns void language plpgsql security definer set search_path = ''
as $$
begin
  if jsonb_typeof(origin) is distinct from 'object' or origin - 'address' - 'query' - 'notes' - 'leftOut' <> '{}' or exists (select 1 from jsonb_each(origin - 'leftOut') e where jsonb_typeof(e.value) <> 'string')
    or (origin ? 'leftOut' and private.wrong((select schema from private.review_schemas where name = 'leftOut'), origin -> 'leftOut') is not null) then perform private.fail('invalid', 'Where the data came from can''t be stored.'); end if;
  delete from public.origins o where o.product_id = product and o.version = v;
  insert into public.origins (product_id, version, address, query, notes, left_out) values (product, v, origin ->> 'address', origin ->> 'query', origin ->> 'notes', origin -> 'leftOut');
exception when check_violation then
  perform private.fail('invalid', 'Where the data came from can''t be stored: the address may hold a password or a key, or it is too long.');
end $$;

create or replace function public.origin_json(product uuid, v int) returns jsonb language sql stable set search_path = ''
as $$ select coalesce((select jsonb_build_object('origin', jsonb_strip_nulls(jsonb_build_object('address', o.address, 'query', o.query, 'notes', o.notes, 'leftOut', o.left_out))) from public.origins o where o.product_id = product and o.version = v), '{}') $$;

-- Refuses a review that is of something else than the draft holds (readSubmission in src/core/reviewArtifact.ts).
create function private.check_submission(a jsonb, evidence text, m jsonb, files jsonb) returns void language plpgsql stable security definer set search_path = ''
as $$
declare said text; list jsonb;
begin
  said := private.wrong((select schema from private.review_schemas where name = 'artifact'), a, 'artifact');
  if said is null then
    begin list := evidence::jsonb; exception when others then said := 'the SQL isn''t a list.'; end;
  end if;
  if said is null then said := private.wrong((select schema from private.review_schemas where name = 'sql'), list, 'sql'); end if;
  if said is null and char_length(evidence) > 2000000 then said := 'its SQL is too long.'; end if;
  if said is null and (a #>> '{data,sha256}' is distinct from files #>> '{0,sha256}'
    or (select jsonb_agg(jsonb_build_array(c -> 'name', c ? 'personal') order by n) from jsonb_array_elements(a -> 'columns') with ordinality x (c, n))
      is distinct from (select jsonb_agg(jsonb_build_array(c -> 'name', c ? 'personal') order by k, n) from jsonb_array_elements(m -> 'datasets') with ordinality d (d, k), jsonb_array_elements(d -> 'columns') with ordinality x (c, n))
    or (select jsonb_agg(jsonb_build_array(p -> 'kind', p -> 'id') order by p ->> 'kind', p ->> 'id') from jsonb_array_elements(a -> 'specs') p)
      is distinct from (select jsonb_agg(jsonb_build_array(kind, id) order by kind, id) from private.specs_in(m))) then said := 'the review isn''t of what is in the draft. Open it again.'; end if;
  if said is null and exists (select 1 from jsonb_array_elements(list) e where e ->> 'kind' <> 'view' and not exists (select 1 from private.specs_in(m) p where p.kind = e ->> 'kind' and p.id = e ->> 'id')) then said := 'its SQL is of something that isn''t in the draft.'; end if;
  if said is not null then perform private.fail('invalid', 'This can''t be submitted: ' || said); end if;
end $$;

create function private.specs_in(m jsonb) returns table (kind text, id text) language sql immutable set search_path = ''
as $$
  select 'chart', t ->> 'id' from jsonb_array_elements(m #> '{layout,tiles}') t where t ? 'datasetId'
  union all select 'question', q ->> 'id' from jsonb_array_elements(m -> 'questions') q
$$;

-- A note someone wrote, or null for none.
create function private.note_of(given text) returns text language plpgsql stable set search_path = ''
as $$
declare note text := nullif(btrim(given, E' \t\r\n'), '');
begin
  if char_length(note) > 2000 then perform private.fail('invalid', 'A note can be 2,000 characters long.'); end if;
  return note;
end $$;

-- ---------- Actions ----------

-- A draft submitted before has no Review Artifact, so it is submitted again.
update public.versions set submitted = false where state = 'draft' and submitted;

drop function public.submit_draft(text, text, uuid, int);
create function public.submit_draft(request_id text, acted_by text, product uuid, revision int, artifact jsonb, evidence text, note text default null) returns void language plpgsql security definer set search_path = ''
as $$
declare got record; d public.versions; role text; said text := private.note_of(note); hash text := encode(sha256(convert_to(evidence, 'UTF8')), 'hex');
begin
  select * into got from private.draft_at(product, revision, 'draft.submit', acted_by); d := got.d; role := got.role;
  if d.submitted then perform private.fail('conflict', 'This draft is already waiting for review.'); end if;
  perform private.check_submission(artifact, evidence, d.metadata, private.files_of(product, d.version));
  update public.versions v set submitted = true where v.product_id = product and v.version = d.version;
  -- What a checker asked for stays, so that they can see whether it was done.
  insert into public.submissions as s (product_id, version, maker_id, maker_name, submitted_at, release_note, artifact, sql_sha256)
    values (product, d.version, private.me(), private.my_name(d.workspace_id), clock_timestamp(), said, submit_draft.artifact, hash)
    on conflict (product_id, version) do update set maker_id = excluded.maker_id, maker_name = excluded.maker_name, submitted_at = excluded.submitted_at, release_note = excluded.release_note, artifact = excluded.artifact, sql_sha256 = excluded.sql_sha256;
  delete from public.sql_evidence e where e.product_id = product and e.version = d.version;
  insert into public.sql_evidence (product_id, version, sql) values (product, d.version, evidence);
  perform private.record(d.workspace_id, request_id, acted_by, role, 'draft.submit', 'version', product, d.version, jsonb_build_object('revision', d.revision, 'releaseNote', said is not null));
end $$;

create function public.request_changes(request_id text, acted_by text, product uuid, revision int, note text) returns void language plpgsql security definer set search_path = ''
as $$
declare got record; d public.versions; role text; said text := private.note_of(note);
begin
  -- Whoever may check a draft may send it back.
  select * into got from private.draft_at(product, revision, 'review.record', acted_by); d := got.d; role := got.role;
  if not d.submitted then perform private.fail('conflict', 'This draft isn''t waiting for review.'); end if;
  if said is null then perform private.fail('invalid', 'Say what to change.'); end if;
  update public.versions v set submitted = false where v.product_id = product and v.version = d.version;
  update public.submissions s set artifact = null, sql_sha256 = null, returned_by = private.me(), returner_name = private.my_name(d.workspace_id), returned_at = clock_timestamp(), change_note = said where s.product_id = product and s.version = d.version;
  delete from public.sql_evidence e where e.product_id = product and e.version = d.version;
  perform private.record(d.workspace_id, request_id, acted_by, role, 'draft.return', 'version', product, d.version, jsonb_build_object('revision', d.revision));
end $$;

-- It runs with more rights, for versions that can't be opened any more, so it asks may_review itself.
create function public.get_review(product uuid, version int) returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.may_review(product, version) then perform private.not_here('This version'); end if;
  return jsonb_build_object(
    'artifact', (select s.artifact from public.submissions s where s.product_id = product and s.version = get_review.version),
    'sqlSha256', (select s.sql_sha256 from public.submissions s where s.product_id = product and s.version = get_review.version),
    'sql', (select e.sql from public.sql_evidence e where e.product_id = product and e.version = get_review.version),
    'signOff', (select jsonb_strip_nulls(jsonb_build_object('maker', jsonb_build_object('userId', o.maker_id, 'name', o.maker_name), 'checker', jsonb_build_object('userId', o.checker_id, 'name', o.checker_name), 'at', o.at,
      'selfVerified', o.self_verified, 'releaseNote', o.release_note, 'snapshotSha256', o.snapshot_sha256, 'sqlSha256', o.sql_sha256)) from public.sign_offs o where o.product_id = product and o.version = get_review.version));
end $$;

-- The same as before, but for the review: a save takes a submitted draft back.
create or replace function public.save_draft(request_id text, acted_by text, product uuid, revision int, metadata jsonb, files jsonb, origin jsonb default null) returns jsonb language plpgsql security definer set search_path = ''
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
  update public.versions v set metadata = save_draft.metadata, submitted = false, revision = d.revision + 1, updated_at = now(), editors = case when private.me() = any (v.editors) then v.editors else v.editors || private.me() end where v.product_id = product and v.version = d.version;
  perform private.store_files(d.workspace_id, product, d.version, kept);
  -- What was submitted isn't what is there now.
  update public.submissions s set artifact = null, sql_sha256 = null where s.product_id = product and s.version = d.version;
  delete from public.sql_evidence e where e.product_id = product and e.version = d.version;
  if origin is not null then perform private.store_origin(product, d.version, origin); end if;
  perform private.record(d.workspace_id, request_id, acted_by, role, 'draft.save', 'version', product, d.version, jsonb_build_object('revision', d.revision + 1, 'checksDropped', dropped) || private.counts(metadata, kept));
  return jsonb_build_object('productId', product, 'revision', d.revision + 1, 'workspaceId', d.workspace_id, 'loose', private.now_loose(d.workspace_id, before));
end $$;

create or replace function public.get_draft(product uuid) returns jsonb language plpgsql stable set search_path = ''
as $$
declare v public.versions;
begin
  select * into v from public.versions x where x.product_id = product and x.state = 'draft';
  if not found then perform private.not_here('This draft'); end if;
  return jsonb_build_object('productId', v.product_id, 'version', v.version, 'revision', v.revision, 'submitted', v.submitted, 'updatedAt', v.updated_at,
    'author', jsonb_build_object('userId', v.author_id, 'name', v.author_name), 'metadata', v.metadata, 'snapshots', public.version_files_json(v.product_id, v.version), 'reviews', public.reviews_json(v.product_id, v.version)) || public.origin_json(v.product_id, v.version)
    || coalesce((select jsonb_build_object('submission', jsonb_strip_nulls(jsonb_build_object('by', jsonb_build_object('userId', s.maker_id, 'name', s.maker_name), 'at', s.submitted_at, 'releaseNote', s.release_note)))
      || case when s.returned_by is null then '{}' else jsonb_build_object('changes', jsonb_build_object('by', jsonb_build_object('userId', s.returned_by, 'name', s.returner_name), 'at', s.returned_at, 'note', s.change_note)) end
      from public.submissions s where s.product_id = v.product_id and s.version = v.version), '{}');
end $$;

-- And says when changes were asked for.
create or replace function public.list_products(workspace uuid) returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare role text := private.role_in(workspace); every boolean;
begin
  if role is null then perform private.not_here('This workspace'); end if;
  -- That a version was withdrawn is said from Engineer up. What it held is not.
  every := private.may(role, 'draft.read');
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'public', p.public, 'versions', coalesce(l.versions, '[]'), 'title', coalesce(nullif(t.m #>> '{layout,header,title}', ''), t.m #>> '{datasets,0,name}'))
      || case when d.version is null then '{}' else jsonb_build_object('draft', jsonb_build_object('version', d.version, 'revision', d.revision, 'submitted', d.submitted, 'returned', not d.submitted and coalesce(s.returned_at >= s.submitted_at, false), 'author', jsonb_build_object('userId', d.author_id, 'name', d.author_name))) end order by p.created_at, p.id), '[]')
    from public.products p
    left join lateral (select jsonb_agg(jsonb_build_object('version', v.version, 'publishedAt', v.published_at, 'publishedBy', jsonb_build_object('userId', v.published_by, 'name', v.publisher_name), 'state', v.state) order by v.version desc) as versions
      from public.versions v where v.product_id = p.id and (v.state = 'published' or (every and v.state <> 'draft'))) l on true
    left join public.versions d on d.product_id = p.id and d.state = 'draft' and private.may(role, 'draft.read', d.author_id = private.me())
    left join public.submissions s on s.product_id = d.product_id and s.version = d.version
    left join lateral (select v.metadata as m from public.versions v where v.product_id = p.id and (v.state <> 'draft' or v.version = d.version)
      order by v.state = 'published' desc, v.state = 'draft' desc, v.version desc limit 1) t on true
    where p.workspace_id = workspace and (l.versions is not null or d.version is not null));
end $$;

-- Only what was submitted, and with a sign-off.
create or replace function public.publish_draft(request_id text, acted_by text, product uuid, revision int) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare got record; d public.versions; role text; left_over text; checks int; own boolean; s public.submissions; self boolean;
begin
  select * into got from private.draft_at(product, revision, 'version.publish', acted_by); d := got.d; role := got.role;
  select * into s from public.submissions x where x.product_id = product and x.version = d.version;
  if not d.submitted or s.artifact is null then perform private.fail('invalid', 'Submit this draft for review before it is published.'); end if;
  select string_agg('"' || (q ->> 'title') || '"', ', ') into left_over from (select q from jsonb_array_elements(d.metadata -> 'questions') q
    where not exists (select 1 from public.reviews r where r.product_id = product and r.version = d.version and r.kind = 'question' and r.item = q ->> 'id') limit 5) x;
  if left_over is not null then perform private.fail('invalid', 'Check every question before you publish. Still to check: ' || left_over || '.'); end if;
  select count(*) into checks from public.reviews r where r.product_id = product and r.version = d.version;
  own := private.me() = any (d.editors);
  self := own or s.maker_id = private.me();
  -- Before the version is published: from then on nothing can be added to it.
  insert into public.sign_offs (product_id, version, maker_id, maker_name, checker_id, checker_name, at, self_verified, release_note, snapshot_sha256, sql_sha256)
    values (product, d.version, s.maker_id, s.maker_name, private.me(), private.my_name(d.workspace_id), now(), self, s.release_note, s.artifact #>> '{data,sha256}', s.sql_sha256);
  update public.versions v set state = 'published', published_by = private.me(), publisher_name = private.my_name(d.workspace_id), published_at = now(), own_work = own where v.product_id = product and v.version = d.version;
  perform private.record(d.workspace_id, request_id, acted_by, role, 'version.publish', 'version', product, d.version, jsonb_build_object('revision', d.revision, 'checks', checks, 'ownWork', own, 'selfVerified', self) || private.counts(d.metadata, private.files_of(product, d.version)));
  return jsonb_build_object('version', d.version);
end $$;

-- And the SQL goes with the data.
create or replace function public.purge_version(request_id text, acted_by text, product uuid, version int) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare got record; v public.versions; role text; files jsonb; loose jsonb; done jsonb;
begin
  select * into got from private.version_at(product, version, 'version.purge', acted_by); v := got.v; role := got.role;
  if v.state = 'purged' then perform private.fail('conflict', 'This version''s data is gone already.'); end if;
  update public.versions x set state = 'purged' where x.product_id = product and x.version = v.version;
  -- The SQL may name values from the data. Its hash stays, in the sign-off.
  delete from public.sql_evidence e where e.product_id = product and e.version = v.version;
  files := private.files_of(product, v.version);
  loose := private.now_loose(v.workspace_id, files);
  done := jsonb_build_object('files', jsonb_array_length(loose), 'filesKept', (select count(distinct f ->> 'sha256') from jsonb_array_elements(files) f) - jsonb_array_length(loose));
  perform private.record(v.workspace_id, request_id, acted_by, role, 'version.purge', 'version', product, v.version, done);
  return done || jsonb_build_object('workspaceId', v.workspace_id, 'loose', loose);
end $$;

-- ---------- Who may call what ----------

revoke all on function private.sql_stays(), private.may_review(uuid, int), private.check_submission(jsonb, text, jsonb, jsonb), private.specs_in(jsonb), private.note_of(text) from public, anon, authenticated;
grant execute on function private.may_review(uuid, int) to authenticated;
revoke all on function public.submit_draft(text, text, uuid, int, jsonb, text, text), public.request_changes(text, text, uuid, int, text), public.get_review(uuid, int) from public, anon;
grant execute on function public.submit_draft(text, text, uuid, int, jsonb, text, text), public.request_changes(text, text, uuid, int, text), public.get_review(uuid, int) to authenticated;
