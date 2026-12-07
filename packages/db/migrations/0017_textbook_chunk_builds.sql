-- Preserve completed chunk versions while allowing an approved completed run
-- to materialize a newer deterministic chunk version as separate durable work.

create table public.textbook_chunk_builds (
  ingestion_run_id uuid not null references public.textbook_ingestion_runs(id),
  chunking_version text not null check (chunking_version ~ '^textbook-chunk-v[1-9][0-9]*$'),
  status text not null check (status in ('queued', 'processing', 'completed', 'failed', 'cancelled')),
  attempt_count int not null default 0 check (attempt_count between 0 and 3),
  lease_token uuid,
  lease_expires_at timestamptz,
  heartbeat_at timestamptz,
  error_code text,
  chunk_count int,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (ingestion_run_id, chunking_version),
  check ((status = 'processing' and lease_token is not null and lease_expires_at is not null
          and error_code is null and completed_at is null)
      or (status <> 'processing' and lease_token is null and lease_expires_at is null)),
  check ((status = 'completed' and completed_at is not null and chunk_count >= 0 and error_code is null)
      or (status <> 'completed' and completed_at is null and chunk_count is null)),
  check ((status = 'failed' and error_code is not null) or status <> 'failed')
);
create index textbook_chunk_builds_due_idx on public.textbook_chunk_builds(status, lease_expires_at)
  where status in ('queued', 'processing', 'failed');
alter table public.textbook_chunk_builds enable row level security;
revoke all on public.textbook_chunk_builds from public, anon, authenticated;

insert into public.textbook_chunk_builds
  (ingestion_run_id, chunking_version, status, attempt_count, chunk_count, completed_at)
select chunk.ingestion_run_id, chunk.chunking_version, 'completed', 1, count(*)::int,
       coalesce(run.completed_at, now())
  from public.textbook_chunks chunk
  join public.textbook_ingestion_runs run on run.id = chunk.ingestion_run_id
 group by chunk.ingestion_run_id, chunk.chunking_version, run.completed_at;

alter table public.textbook_job_outbox add column work_key text;
update public.textbook_job_outbox
   set work_key = case when job_kind = 'ingest' then payload ->> 'pipelineVersion'
                       else payload ->> 'chunkingVersion' end;
alter table public.textbook_job_outbox alter column work_key set not null;
drop index public.textbook_job_outbox_run_kind_idx;
create unique index textbook_job_outbox_run_kind_work_idx
  on public.textbook_job_outbox(ingestion_run_id, job_kind, work_key);

create or replace function private.set_textbook_outbox_work_key()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.work_key := case when new.job_kind = 'ingest' then new.payload ->> 'pipelineVersion'
                       else new.payload ->> 'chunkingVersion' end;
  if new.work_key is null or new.work_key = '' then raise exception 'textbook_outbox_payload_invalid'; end if;
  return new;
end;
$$;
revoke all on function private.set_textbook_outbox_work_key() from public, anon, authenticated, service_role;
create trigger r_textbook_job_outbox_work_key before insert or update of payload, job_kind
  on public.textbook_job_outbox for each row execute function private.set_textbook_outbox_work_key();

insert into public.textbook_chunk_builds (ingestion_run_id, chunking_version, status)
select run.id, 'textbook-chunk-v2', 'queued'
  from public.textbook_ingestion_runs run
 where run.status = 'completed' and run.approved_at is not null
   and exists (select 1 from public.textbook_chunks chunk
                where chunk.ingestion_run_id = run.id and chunk.chunking_version <> 'textbook-chunk-v2')
   and not exists (select 1 from public.textbook_chunks chunk
                    where chunk.ingestion_run_id = run.id and chunk.chunking_version = 'textbook-chunk-v2')
on conflict do nothing;

insert into public.textbook_job_outbox
  (ingestion_run_id, job_kind, job_id, payload, work_key)
select run.id, 'chunk', 'chunk:' || run.id::text || ':textbook-chunk-v2',
       jsonb_build_object(
         'editionId', file.edition_id, 'ingestionRunId', run.id,
         'structureRevision', run.approved_structure_revision,
         'structureHash', run.approved_structure_hash,
         'sourceHash', run.approved_source_hash,
         'chunkingVersion', 'textbook-chunk-v2'
       ), 'textbook-chunk-v2'
  from public.textbook_chunk_builds build
  join public.textbook_ingestion_runs run on run.id = build.ingestion_run_id
  join public.textbook_files file on file.id = run.file_id
 where build.chunking_version = 'textbook-chunk-v2' and build.status = 'queued'
on conflict do nothing;

create or replace function private.enforce_textbook_chunk_locator_order()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  locator jsonb;
  locator_page int;
  locator_block int;
  previous_page int := 0;
  previous_block int := -1;
  section_id uuid;
  section_page int;
  section_block int;
  next_page int;
  next_block int;
begin
  if new.chunking_version <> 'textbook-chunk-v2' then return new; end if;
  for locator in select value from jsonb_array_elements(new.source_provenance)
  loop
    locator_page := (locator ->> 'pdfPageNumber')::int;
    locator_block := coalesce((locator ->> 'blockIndex')::int, -1);
    if (locator_page, locator_block) < (previous_page, previous_block) then
      raise exception 'textbook_chunk_locator_order_invalid';
    end if;
    previous_page := locator_page;
    previous_block := locator_block;
    if jsonb_typeof(locator -> 'sectionId') = 'string' then
      section_id := (locator ->> 'sectionId')::uuid;
      select section.page_start, coalesce((section.provenance ->> 'blockIndex')::int, -1)
        into section_page, section_block from public.textbook_units section where section.id = section_id;
      if not found or (locator_page, locator_block) < (section_page, section_block) then
        raise exception 'textbook_chunk_section_locator_position_invalid';
      end if;
      select next_section.page_start, coalesce((next_section.provenance ->> 'blockIndex')::int, -1)
        into next_page, next_block
        from public.textbook_units current_section
        join public.textbook_units next_section on next_section.parent_id = current_section.parent_id
          and next_section.unit_type = 'section' and next_section.review_status = 'reviewed'
          and (next_section.sort_order, next_section.path) > (current_section.sort_order, current_section.path)
       where current_section.id = section_id
       order by next_section.sort_order, next_section.path limit 1;
      if found and (locator_page, locator_block) >= (next_page, next_block) then
        raise exception 'textbook_chunk_section_locator_position_invalid';
      end if;
    end if;
  end loop;
  return new;
end;
$$;
revoke all on function private.enforce_textbook_chunk_locator_order() from public, anon, authenticated, service_role;
create trigger s_textbook_chunk_locator_order before insert on public.textbook_chunks
  for each row execute function private.enforce_textbook_chunk_locator_order();
