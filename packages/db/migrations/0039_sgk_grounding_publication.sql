-- Plan A intentionally prevented publication while the ingestion/review
-- workflow was incomplete. Strict SGK-grounded generation requires a real,
-- explicit publication state, so lift that temporary block only with durable
-- proof that the active reviewed run has complete, published chunk evidence.

alter table public.textbook_editions
  drop constraint textbook_plan_a_edition_unpublished;

alter table public.textbook_chunks
  drop constraint textbook_plan_a_chunk_unpublished;

create or replace function private.enforce_textbook_chunk_immutability()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  edition_status public.textbook_content_status;
  active_run_id uuid;
  completed boolean;
begin
  if tg_op = 'DELETE' then
    if pg_catalog.pg_trigger_depth() > 1 then
      return old;
    end if;
    raise exception 'textbook_chunk_immutable';
  end if;

  if old.published = false
    and new.published = true
    and (pg_catalog.to_jsonb(new) - 'published') = (pg_catalog.to_jsonb(old) - 'published') then
    select edition.content_status, edition.active_ingestion_run_id,
           run.status = 'completed' and run.approved_at is not null
      into edition_status, active_run_id, completed
      from public.textbook_editions edition
      join public.textbook_ingestion_runs run on run.id = old.ingestion_run_id
     where edition.id = old.edition_id;
    if edition_status <> 'review'::public.textbook_content_status
      or active_run_id is distinct from old.ingestion_run_id
      or coalesce(completed, false) = false then
      raise exception 'textbook_chunk_publish_scope_invalid';
    end if;
    return new;
  end if;

  if new is distinct from old then
    raise exception 'textbook_chunk_immutable';
  end if;
  return new;
end;
$$;

create or replace function private.enforce_textbook_edition_state()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  identity_started boolean;
  active_run_valid boolean;
  has_published_chunks boolean;
  all_chunks_published boolean;
  all_lessons_reviewed boolean;
begin
  if tg_op = 'INSERT' and (
    new.content_status = 'published'::public.textbook_content_status
    or new.published_at is not null
  ) then
    raise exception 'textbook_edition_publish_transition_invalid';
  end if;

  if tg_op = 'UPDATE' then
    select exists (select 1 from public.textbook_files file where file.edition_id = old.id)
      into identity_started;
    if identity_started and (
      new.textbook_id is distinct from old.textbook_id
      or new.edition_label is distinct from old.edition_label
      or new.publication_year is distinct from old.publication_year
      or new.school_year_from is distinct from old.school_year_from
      or new.school_year_to is distinct from old.school_year_to
      or new.isbn is distinct from old.isbn
      or new.publisher_name is distinct from old.publisher_name
    ) then
      raise exception 'textbook_edition_identity_locked';
    end if;

    if new.content_status is distinct from old.content_status and not (
      (old.content_status = 'draft' and new.content_status in ('processing', 'failed', 'retired'))
      or (old.content_status = 'processing' and new.content_status in ('review', 'failed', 'retired'))
      or (old.content_status = 'failed' and new.content_status in ('processing', 'retired'))
      or (old.content_status = 'review' and new.content_status in ('published', 'retired'))
      or (old.content_status = 'published' and new.content_status = 'retired')
    ) then
      raise exception 'textbook_edition_transition_invalid';
    end if;
  end if;

  if new.content_status = 'published'::public.textbook_content_status then
    if tg_op <> 'UPDATE' or old.content_status <> 'review'::public.textbook_content_status then
      raise exception 'textbook_edition_publish_transition_invalid';
    end if;
    if new.rights_status <> 'licensed'::public.textbook_rights_status then
      raise exception 'textbook_edition_publish_rights_required';
    end if;

    select run.status = 'completed' and run.approved_at is not null
      into active_run_valid
      from public.textbook_ingestion_runs run
     where run.id = new.active_ingestion_run_id;
    if coalesce(active_run_valid, false) = false then
      raise exception 'textbook_edition_publish_active_run_required';
    end if;

    select exists (
      select 1
        from public.textbook_chunks chunk
       where chunk.edition_id = new.id
         and chunk.ingestion_run_id = new.active_ingestion_run_id
    ), not exists (
      select 1
        from public.textbook_chunks chunk
       where chunk.edition_id = new.id
         and chunk.ingestion_run_id = new.active_ingestion_run_id
         and chunk.published = false
    ) into has_published_chunks, all_chunks_published;
    if has_published_chunks = false or all_chunks_published = false then
      raise exception 'textbook_edition_publish_chunks_required';
    end if;

    select not exists (
      select 1
        from public.textbook_units unit
       where unit.edition_id = new.id
         and unit.ingestion_run_id = new.active_ingestion_run_id
         and unit.unit_type = 'lesson'
         and unit.review_status <> 'reviewed'
    ) and exists (
      select 1
        from public.textbook_units unit
       where unit.edition_id = new.id
         and unit.ingestion_run_id = new.active_ingestion_run_id
         and unit.unit_type = 'lesson'
         and unit.review_status = 'reviewed'
    ) into all_lessons_reviewed;
    if all_lessons_reviewed = false then
      raise exception 'textbook_edition_publish_review_required';
    end if;

    new.published_at := statement_timestamp();
  elsif tg_op = 'UPDATE' and new.published_at is distinct from old.published_at then
    raise exception 'textbook_edition_published_at_immutable';
  end if;
  return new;
end;
$$;

create index textbook_chunks_published_grounding_scope_idx
  on public.textbook_chunks (edition_id, ingestion_run_id, page_start, page_end)
  where published;

-- The preceding migration adds textbook_lessons.page_end. Ask PostgREST to
-- reload once all grounding tables/indexes are present so REST retrieval does
-- not race an old schema cache after a local reset or a production migration.
notify pgrst, 'reload schema';
