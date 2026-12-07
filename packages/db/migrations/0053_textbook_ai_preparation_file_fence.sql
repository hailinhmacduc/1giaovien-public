-- Monotonic per-file source revisions fence AI-preparation output without
-- advisory, source-row, or table-wide finalization locks. This migration is
-- deliberately migration-first compatible with old sgk-ai-prep-v1 producers.

alter table public.textbook_files
  add column if not exists ai_source_revision bigint not null default 1
    check (ai_source_revision > 0);

-- Historical rows stay NULL. NULL is the explicit legacy identity; new code
-- supplies a bigint revision. Do not backfill legacy rows to a guessed value.
alter table public.textbook_ai_preparation_runs
  add column if not exists source_revision bigint;

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
     where conrelid = 'public.textbook_ai_preparation_runs'::regclass
       and contype = 'u'
       and pg_catalog.pg_get_constraintdef(oid)
         = 'UNIQUE (ingestion_run_id, normalization_version, source_fingerprint)'
  ) then
    raise exception 'textbook_ai_preparation_legacy_unique_constraint_missing';
  end if;
  if exists (
    select 1 from pg_catalog.pg_attribute
     where attrelid = 'public.textbook_ai_preparation_runs'::regclass
       and attname = 'source_revision' and attnotnull
  ) then
    raise exception 'textbook_ai_preparation_legacy_revision_must_be_nullable';
  end if;
end;
$$;

-- Preserve 0042's exact old ON CONFLICT target. New runs additionally have a
-- partial revision identity, while any number of historical NULL revisions do
-- not collide in the new index.
do $$
declare
  definition text;
begin
  select pg_catalog.pg_get_indexdef(indexrelid) into definition
    from pg_catalog.pg_index
   where indexrelid = pg_catalog.to_regclass(
     'public.textbook_ai_preparation_runs_source_revision_uidx'
   );
  if definition is not null and definition not like
      '%(ingestion_run_id, normalization_version, source_revision)%WHERE (source_revision IS NOT NULL)' then
    raise exception 'textbook_ai_preparation_source_revision_index_definition_invalid';
  end if;
  if definition is null then
    create unique index textbook_ai_preparation_runs_source_revision_uidx
      on public.textbook_ai_preparation_runs
        (ingestion_run_id, normalization_version, source_revision)
      where source_revision is not null;
  end if;
end;
$$;

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
     where conrelid = 'public.textbook_ai_preparation_runs'::regclass
       and conname = 'textbook_ai_preparation_runs_source_revision_positive'
  ) then
    alter table public.textbook_ai_preparation_runs
      add constraint textbook_ai_preparation_runs_source_revision_positive
        check (source_revision is null or source_revision > 0);
  end if;
end;
$$;

-- Page identity/offset validity is enforced by the existing chunk trigger.
-- A physical page FK creates a page-row -> file-row cycle when DELETE owns a
-- page and finalization owns the file, so source_page_id is historical here.
alter table public.textbook_ai_prepared_chunks
  drop constraint if exists textbook_ai_prepared_chunks_source_page_id_fkey;

create or replace function private.textbook_ai_preparation_source_snapshot(
  target_file_id uuid,
  target_ingestion_run_id uuid
) returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'version', 3,
    'fileSha256', file.sha256,
    'currentIngestionRunId', file.current_ingestion_run_id,
    'pages', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id', page.id,
          'editionId', page.edition_id,
          'fileId', page.file_id,
          'ingestionRunId', page.ingestion_run_id,
          'pdfPageNumber', page.pdf_page_number,
          'printedPageLabel', page.printed_page_label,
          'contentHash', page.content_hash,
          'rawTextSha256', pg_catalog.encode(extensions.digest(
            pg_catalog.convert_to(page.raw_text, 'utf8'), 'sha256'
          ), 'hex'),
          'normalizedTextSha256', pg_catalog.encode(extensions.digest(
            pg_catalog.convert_to(page.normalized_text, 'utf8'), 'sha256'
          ), 'hex'),
          'layoutSha256', pg_catalog.encode(extensions.digest(
            pg_catalog.convert_to(page.layout::text, 'utf8'), 'sha256'
          ), 'hex'),
          'ocrUsed', page.ocr_used,
          'ocrConfidence', page.ocr_confidence,
          'renderedImagePath', page.rendered_image_path,
          'renderedImageSizeBytes', page.rendered_image_size_bytes,
          'renderedImageSha256', page.rendered_image_sha256,
          'assets', coalesce((
            select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(asset) order by asset.id)
              from public.textbook_assets asset where asset.page_id = page.id
          ), '[]'::jsonb),
          'assetReview', (
            select pg_catalog.to_jsonb(review)
              from public.textbook_page_asset_reviews review where review.page_id = page.id
          )
        ) order by page.pdf_page_number, page.id
      )
        from public.textbook_pages page
       where page.file_id = target_file_id
         and page.ingestion_run_id = target_ingestion_run_id
    ), '[]'::jsonb)
  )
    from public.textbook_files file
   where file.id = target_file_id
$$;

create or replace function private.textbook_ai_preparation_source_fingerprint(
  target_file_id uuid,
  target_ingestion_run_id uuid
) returns text
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(
      private.textbook_ai_preparation_source_snapshot(target_file_id, target_ingestion_run_id)::text,
      'utf8'
    ), 'sha256'
  ), 'hex')
$$;

create or replace function private.textbook_ai_preparation_revision_fingerprint(
  target_file_id uuid,
  target_ingestion_run_id uuid,
  target_source_revision bigint
) returns text
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(
      private.textbook_ai_preparation_source_fingerprint(target_file_id, target_ingestion_run_id)
        || '|revision:' || target_source_revision::text,
      'utf8'
    ), 'sha256'
  ), 'hex')
$$;

create or replace function private.textbook_ai_preparation_legacy_source_fingerprint(
  target_file_id uuid,
  target_ingestion_run_id uuid
) returns text
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(file.sha256 || '|' || coalesce((
      select pg_catalog.string_agg(
        page.pdf_page_number::text || ':' || page.content_hash,
        ',' order by page.pdf_page_number
      ) from public.textbook_pages page
       where page.file_id = target_file_id
         and page.ingestion_run_id = target_ingestion_run_id
    ), ''), 'utf8'), 'sha256'
  ), 'hex')
    from public.textbook_files file where file.id = target_file_id
$$;

-- Preserve the exact fingerprint emitted by migration 0052. A populated
-- database may contain queued work created after 0052 but before this expand
-- migration; it must remain recognizable during the compatibility window.
create or replace function private.textbook_ai_preparation_v2_source_fingerprint(
  target_file_id uuid,
  target_ingestion_run_id uuid
) returns text
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(pg_catalog.jsonb_build_object(
      'version', 2,
      'fileSha256', file.sha256,
      'pages', coalesce((
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'id', page.id,
            'pdfPageNumber', page.pdf_page_number,
            'contentHash', page.content_hash,
            'rawTextSha256', pg_catalog.encode(extensions.digest(
              pg_catalog.convert_to(page.raw_text, 'utf8'), 'sha256'
            ), 'hex'),
            'normalizedTextSha256', pg_catalog.encode(extensions.digest(
              pg_catalog.convert_to(page.normalized_text, 'utf8'), 'sha256'
            ), 'hex'),
            'layoutSha256', pg_catalog.encode(extensions.digest(
              pg_catalog.convert_to(page.layout::text, 'utf8'), 'sha256'
            ), 'hex'),
            'ocrUsed', page.ocr_used,
            'ocrConfidence', page.ocr_confidence,
            'renderedImageSha256', page.rendered_image_sha256,
            'assets', coalesce((
              select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                'id', asset.id,
                'assetType', asset.asset_type,
                'reviewStatus', asset.review_status
              ) order by asset.id)
              from public.textbook_assets asset
              where asset.page_id = page.id
            ), '[]'::jsonb),
            'assetReview', (
              select pg_catalog.jsonb_build_object(
                'reviewedPageContentHash', review.reviewed_page_content_hash,
                'reviewedRenderedImageSha256', review.reviewed_rendered_image_sha256,
                'reviewedAssetCount', review.reviewed_asset_count,
                'reviewHash', review.review_hash
              )
              from public.textbook_page_asset_reviews review
              where review.page_id = page.id
            )
          ) order by page.pdf_page_number, page.id
        )
        from public.textbook_pages page
        where page.file_id = target_file_id
          and page.ingestion_run_id = target_ingestion_run_id
      ), '[]'::jsonb)
    )::text, 'utf8'),
    'sha256'
  ), 'hex')
  from public.textbook_files file
  where file.id = target_file_id;
$$;

create or replace function private.textbook_ai_preparation_source_fingerprint_matches(
  target_file_id uuid,
  target_ingestion_run_id uuid,
  preparation_version text,
  expected_fingerprint text
) returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    preparation_version = 'sgk-ai-prep-v1'
    and expected_fingerprint in (
      private.textbook_ai_preparation_legacy_source_fingerprint(target_file_id, target_ingestion_run_id),
      private.textbook_ai_preparation_v2_source_fingerprint(target_file_id, target_ingestion_run_id),
      private.textbook_ai_preparation_source_fingerprint(target_file_id, target_ingestion_run_id),
      private.textbook_ai_preparation_revision_fingerprint(
        target_file_id, target_ingestion_run_id, file.ai_source_revision
      )
    ), false
  ) from public.textbook_files file where file.id = target_file_id
$$;

revoke all on function private.textbook_ai_preparation_source_snapshot(uuid, uuid)
from public, anon, authenticated, service_role;
revoke all on function private.textbook_ai_preparation_source_fingerprint(uuid, uuid)
from public, anon, authenticated, service_role;
revoke all on function private.textbook_ai_preparation_revision_fingerprint(uuid, uuid, bigint)
from public, anon, authenticated, service_role;
revoke all on function private.textbook_ai_preparation_legacy_source_fingerprint(uuid, uuid)
from public, anon, authenticated, service_role;
revoke all on function private.textbook_ai_preparation_v2_source_fingerprint(uuid, uuid)
from public, anon, authenticated, service_role;
revoke all on function private.textbook_ai_preparation_source_fingerprint_matches(uuid, uuid, text, text)
from public, anon, authenticated, service_role;
grant execute on function private.textbook_ai_preparation_source_snapshot(uuid, uuid),
  private.textbook_ai_preparation_source_fingerprint(uuid, uuid),
  private.textbook_ai_preparation_revision_fingerprint(uuid, uuid, bigint),
  private.textbook_ai_preparation_v2_source_fingerprint(uuid, uuid),
  private.textbook_ai_preparation_source_fingerprint_matches(uuid, uuid, text, text)
to service_role;

create or replace function private.invalidate_textbook_ai_preparation(
  target_file_id uuid,
  current_revision bigint
) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.textbook_ai_prepared_chunks chunk
   using public.textbook_ai_preparation_runs run
   where chunk.preparation_run_id = run.id
     and run.file_id = target_file_id
     and (run.source_revision is null or run.source_revision < current_revision);

  update public.textbook_ai_preparation_runs run
     set status = 'failed', error_code = 'textbook_ai_preparation_source_changed',
         lease_token = null, lease_expires_at = null
   where run.file_id = target_file_id
     and (run.source_revision is null or run.source_revision < current_revision)
     and run.status in ('queued', 'processing');

  update public.textbook_ai_preparation_jobs job
     set status = 'failed', last_error_code = 'textbook_ai_preparation_source_changed',
         lock_token = null, locked_until = null
    from public.textbook_ai_preparation_runs run
   where run.id = job.preparation_run_id
     and run.file_id = target_file_id
     and (run.source_revision is null or run.source_revision < current_revision)
     and job.status in ('pending', 'dispatching', 'dispatched');
end
$$;

create or replace function private.bump_textbook_ai_source_revision(target_file_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare next_revision bigint;
begin
  update public.textbook_files file
     set ai_source_revision = file.ai_source_revision + 1
   where file.id = target_file_id
   returning file.ai_source_revision into next_revision;
  if next_revision is null then
    raise exception 'textbook_ai_preparation_file_scope_invalid';
  end if;
  perform private.invalidate_textbook_ai_preparation(target_file_id, next_revision);
  return next_revision;
end
$$;

create or replace function private.bump_textbook_ai_source_revisions(target_file_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare target_file_id uuid;
begin
  for target_file_id in
    select distinct value from pg_catalog.unnest(target_file_ids) value
     where value is not null order by value
  loop
    perform private.bump_textbook_ai_source_revision(target_file_id);
  end loop;
end
$$;

revoke all on function private.invalidate_textbook_ai_preparation(uuid, bigint),
  private.bump_textbook_ai_source_revision(uuid),
  private.bump_textbook_ai_source_revisions(uuid[])
from public, anon, authenticated, service_role;

create or replace function private.revise_textbook_file_ai_source()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (new.sha256, new.current_ingestion_run_id)
      is distinct from (old.sha256, old.current_ingestion_run_id) then
    new.ai_source_revision := old.ai_source_revision + 1;
    perform private.invalidate_textbook_ai_preparation(new.id, new.ai_source_revision);
  elsif new.ai_source_revision is distinct from old.ai_source_revision then
    if pg_catalog.pg_trigger_depth() <= 1
      or new.ai_source_revision <> old.ai_source_revision + 1 then
      raise exception 'textbook_ai_source_revision_managed';
    end if;
  end if;
  return new;
end
$$;

create or replace function private.enforce_textbook_page_ai_source_identity()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id then raise exception 'textbook_page_id_immutable'; end if;
  if new.file_id is distinct from old.file_id then raise exception 'textbook_page_file_immutable'; end if;
  if new.ingestion_run_id is distinct from old.ingestion_run_id then
    raise exception 'textbook_page_ingestion_run_immutable';
  end if;
  return new;
end
$$;

create or replace function private.enforce_textbook_asset_ai_source_identity()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id then raise exception 'textbook_asset_id_immutable'; end if;
  if new.page_id is distinct from old.page_id then raise exception 'textbook_asset_page_immutable'; end if;
  return new;
end
$$;

create or replace function private.revise_inserted_textbook_pages()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.bump_textbook_ai_source_revisions(array(
    select distinct file_id from new_pages order by file_id
  ));
  return null;
end
$$;
create or replace function private.revise_deleted_textbook_pages()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.bump_textbook_ai_source_revisions(array(
    select distinct file_id from old_pages order by file_id
  ));
  return null;
end
$$;
create or replace function private.revise_updated_textbook_pages()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.bump_textbook_ai_source_revisions(array(
    select distinct new_row.file_id
      from new_pages new_row join old_pages old_row using (id)
     where new_row is distinct from old_row order by new_row.file_id
  ));
  return null;
end
$$;

create or replace function private.revise_inserted_textbook_assets()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.bump_textbook_ai_source_revisions(array(
    select distinct page.file_id from new_assets source
      join public.textbook_pages page on page.id = source.page_id order by page.file_id
  ));
  return null;
end
$$;
create or replace function private.revise_deleted_textbook_assets()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.bump_textbook_ai_source_revisions(array(
    select distinct page.file_id from old_assets source
      join public.textbook_pages page on page.id = source.page_id order by page.file_id
  ));
  return null;
end
$$;
create or replace function private.revise_updated_textbook_assets()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.bump_textbook_ai_source_revisions(array(
    select distinct page.file_id
      from new_assets new_row join old_assets old_row using (id)
      join public.textbook_pages page on page.id = new_row.page_id
     where new_row is distinct from old_row order by page.file_id
  ));
  return null;
end
$$;

create or replace function private.revise_inserted_textbook_page_asset_reviews()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.bump_textbook_ai_source_revisions(array(
    select distinct page.file_id from new_reviews source
      join public.textbook_pages page on page.id = source.page_id order by page.file_id
  ));
  return null;
end
$$;
create or replace function private.revise_deleted_textbook_page_asset_reviews()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.bump_textbook_ai_source_revisions(array(
    select distinct page.file_id from old_reviews source
      join public.textbook_pages page on page.id = source.page_id order by page.file_id
  ));
  return null;
end
$$;
create or replace function private.revise_updated_textbook_page_asset_reviews()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.bump_textbook_ai_source_revisions(array(
    select distinct page.file_id
      from new_reviews new_row join old_reviews old_row using (page_id)
      join public.textbook_pages page on page.id = new_row.page_id
     where new_row is distinct from old_row order by page.file_id
  ));
  return null;
end
$$;

revoke all on function private.revise_textbook_file_ai_source(),
  private.enforce_textbook_page_ai_source_identity(),
  private.enforce_textbook_asset_ai_source_identity(),
  private.revise_inserted_textbook_pages(), private.revise_deleted_textbook_pages(),
  private.revise_updated_textbook_pages(), private.revise_inserted_textbook_assets(),
  private.revise_deleted_textbook_assets(), private.revise_updated_textbook_assets(),
  private.revise_inserted_textbook_page_asset_reviews(),
  private.revise_deleted_textbook_page_asset_reviews(),
  private.revise_updated_textbook_page_asset_reviews()
from public, anon, authenticated, service_role;

drop trigger if exists a_textbook_files_ai_preparation_fence on public.textbook_files;
drop trigger if exists a_textbook_pages_ai_preparation_fence on public.textbook_pages;
drop trigger if exists a_textbook_assets_ai_preparation_fence on public.textbook_assets;
drop trigger if exists a_textbook_page_asset_reviews_ai_preparation_fence on public.textbook_page_asset_reviews;
drop trigger if exists a_textbook_files_ai_source_revision on public.textbook_files;
drop trigger if exists a_textbook_pages_ai_source_revision on public.textbook_pages;
drop trigger if exists a_textbook_assets_ai_source_revision on public.textbook_assets;
drop trigger if exists a_textbook_page_asset_reviews_ai_source_revision on public.textbook_page_asset_reviews;
drop trigger if exists a_textbook_pages_ai_source_identity on public.textbook_pages;
drop trigger if exists a_textbook_assets_ai_source_identity on public.textbook_assets;
drop trigger if exists a_textbook_pages_ai_source_insert on public.textbook_pages;
drop trigger if exists a_textbook_pages_ai_source_update on public.textbook_pages;
drop trigger if exists a_textbook_pages_ai_source_delete on public.textbook_pages;
drop trigger if exists a_textbook_assets_ai_source_insert on public.textbook_assets;
drop trigger if exists a_textbook_assets_ai_source_update on public.textbook_assets;
drop trigger if exists a_textbook_assets_ai_source_delete on public.textbook_assets;
drop trigger if exists a_textbook_reviews_ai_source_insert on public.textbook_page_asset_reviews;
drop trigger if exists a_textbook_reviews_ai_source_update on public.textbook_page_asset_reviews;
drop trigger if exists a_textbook_reviews_ai_source_delete on public.textbook_page_asset_reviews;

create trigger a_textbook_files_ai_source_revision
  before update of sha256, current_ingestion_run_id, ai_source_revision on public.textbook_files
  for each row execute function private.revise_textbook_file_ai_source();
create trigger a_textbook_pages_ai_source_identity
  before update of id, file_id, ingestion_run_id on public.textbook_pages
  for each row execute function private.enforce_textbook_page_ai_source_identity();
create trigger a_textbook_assets_ai_source_identity
  before update of id, page_id on public.textbook_assets
  for each row execute function private.enforce_textbook_asset_ai_source_identity();
create trigger a_textbook_pages_ai_source_insert after insert on public.textbook_pages
  referencing new table as new_pages for each statement
  execute function private.revise_inserted_textbook_pages();
create trigger a_textbook_pages_ai_source_update after update on public.textbook_pages
  referencing old table as old_pages new table as new_pages for each statement
  execute function private.revise_updated_textbook_pages();
create trigger a_textbook_pages_ai_source_delete after delete on public.textbook_pages
  referencing old table as old_pages for each statement
  execute function private.revise_deleted_textbook_pages();
create trigger a_textbook_assets_ai_source_insert after insert on public.textbook_assets
  referencing new table as new_assets for each statement execute function private.revise_inserted_textbook_assets();
create trigger a_textbook_assets_ai_source_update after update on public.textbook_assets
  referencing old table as old_assets new table as new_assets for each statement execute function private.revise_updated_textbook_assets();
create trigger a_textbook_assets_ai_source_delete after delete on public.textbook_assets
  referencing old table as old_assets for each statement execute function private.revise_deleted_textbook_assets();
create trigger a_textbook_reviews_ai_source_insert after insert on public.textbook_page_asset_reviews
  referencing new table as new_reviews for each statement execute function private.revise_inserted_textbook_page_asset_reviews();
create trigger a_textbook_reviews_ai_source_update after update on public.textbook_page_asset_reviews
  referencing old table as old_reviews new table as new_reviews for each statement execute function private.revise_updated_textbook_page_asset_reviews();
create trigger a_textbook_reviews_ai_source_delete after delete on public.textbook_page_asset_reviews
  referencing old table as old_reviews for each statement execute function private.revise_deleted_textbook_page_asset_reviews();

-- Old inserts omit source_revision and remain NULL. Both old and new inserts
-- lock the file so an uncommitted source mutation cannot escape invalidation.
create or replace function private.guard_textbook_ai_preparation_source_revision()
returns trigger
language plpgsql
set search_path = ''
as $$
declare current_revision bigint;
begin
  if tg_op = 'INSERT' then
    select file.ai_source_revision into current_revision
      from public.textbook_files file where file.id = new.file_id for update;
    if current_revision is null then raise exception 'textbook_ai_preparation_file_scope_invalid'; end if;
    if new.source_revision is not null and new.source_revision <> current_revision then
      raise exception 'textbook_ai_preparation_source_revision_invalid';
    end if;
  else
    if new.source_revision is distinct from old.source_revision then
      raise exception 'textbook_ai_preparation_identity_immutable';
    end if;
    if new.status = 'completed' and old.status is distinct from 'completed'
      and new.source_revision is not null then
      select file.ai_source_revision into current_revision
        from public.textbook_files file where file.id = new.file_id;
      if current_revision is distinct from new.source_revision then
        raise exception 'textbook_ai_preparation_source_changed';
      end if;
    end if;
  end if;
  return new;
end
$$;
revoke all on function private.guard_textbook_ai_preparation_source_revision()
from public, anon, authenticated, service_role;
drop trigger if exists a_textbook_ai_preparation_runs_source_revision on public.textbook_ai_preparation_runs;
create trigger a_textbook_ai_preparation_runs_source_revision
  before insert or update on public.textbook_ai_preparation_runs
  for each row execute function private.guard_textbook_ai_preparation_source_revision();

-- Rewrite 0042's fingerprint checks once; the matcher accepts historical and
-- revision-bound v1 fingerprints while the revision trigger handles fencing.
do $$
declare definition text; rewritten text;
begin
  definition := pg_catalog.pg_get_functiondef('private.enforce_textbook_ai_preparation_run()'::regprocedure);
  if pg_catalog.strpos(definition, 'textbook_ai_preparation_source_fingerprint_matches') = 0 then
    rewritten := pg_catalog.replace(
      definition,
      'expected_fingerprint := private.textbook_ai_preparation_source_fingerprint(new.file_id, new.ingestion_run_id);' || E'\n' ||
      '    if new.source_fingerprint is distinct from expected_fingerprint then',
      'if not private.textbook_ai_preparation_source_fingerprint_matches(' || E'\n' ||
      '      new.file_id, new.ingestion_run_id, new.normalization_version, new.source_fingerprint' || E'\n' ||
      '    ) then'
    );
    rewritten := pg_catalog.replace(
      rewritten,
      'expected_fingerprint := private.textbook_ai_preparation_source_fingerprint(new.file_id, new.ingestion_run_id);' || E'\n' ||
      '        if new.source_fingerprint is distinct from expected_fingerprint then',
      'if not private.textbook_ai_preparation_source_fingerprint_matches(' || E'\n' ||
      '          new.file_id, new.ingestion_run_id, new.normalization_version, new.source_fingerprint' || E'\n' ||
      '        ) then'
    );
    if rewritten = definition then raise exception 'textbook_ai_preparation_run_fingerprint_rewrite_failed'; end if;
    execute rewritten;
  end if;
end
$$;

-- Completed legacy work is never dispatchable. Preserve its audit row/chunks
-- until source mutation, but cancel any obsolete pending delivery record.
update public.textbook_ai_preparation_jobs job
   set status = 'cancelled', last_error_code = 'preparation_run_completed',
       lock_token = null, locked_until = null
  from public.textbook_ai_preparation_runs run
 where run.id = job.preparation_run_id and run.status = 'completed'
   and job.status in ('pending', 'dispatching', 'dispatched');

-- Expand phase: retain the pre-0053 service-role chunk grants so an already
-- running old worker remains functional between migration and worker rollout.
-- New workers use the fenced functions below. Revoke the legacy grants only
-- in a later contract migration after runtime telemetry proves every worker is
-- on the fenced path; combining that revocation with this migration is not
-- rolling-deploy safe.
grant insert, update, delete on public.textbook_ai_prepared_chunks to service_role;

create or replace function private.clear_textbook_ai_prepared_chunks(
  target_run_id uuid, target_file_id uuid, expected_revision bigint, expected_lease_token uuid
) returns void
language plpgsql security definer set search_path = '' as $$
declare current_revision bigint;
begin
  select file.ai_source_revision into current_revision from public.textbook_files file
   where file.id = target_file_id for update;
  if current_revision is distinct from expected_revision then raise exception 'textbook_ai_preparation_source_changed'; end if;
  if not exists (
    select 1 from public.textbook_ai_preparation_runs run
     where run.id = target_run_id and run.file_id = target_file_id
       and run.source_revision = expected_revision and run.status = 'processing'
       and run.lease_token = expected_lease_token for update
  ) then raise exception 'textbook_ai_preparation_lease_lost'; end if;
  delete from public.textbook_ai_prepared_chunks where preparation_run_id = target_run_id;
end
$$;

create or replace function private.insert_textbook_ai_prepared_chunks(
  target_run_id uuid, target_file_id uuid, expected_revision bigint,
  expected_lease_token uuid, chunk_rows jsonb
) returns integer
language plpgsql security definer set search_path = '' as $$
declare current_revision bigint; inserted_count integer;
begin
  select file.ai_source_revision into current_revision from public.textbook_files file
   where file.id = target_file_id for update;
  if current_revision is distinct from expected_revision then raise exception 'textbook_ai_preparation_source_changed'; end if;
  if not exists (
    select 1 from public.textbook_ai_preparation_runs run
     where run.id = target_run_id and run.file_id = target_file_id
       and run.source_revision = expected_revision and run.status = 'processing'
       and run.lease_token = expected_lease_token for update
  ) then raise exception 'textbook_ai_preparation_lease_lost'; end if;
  insert into public.textbook_ai_prepared_chunks (
    preparation_run_id, chunk_index, source_page_id, source_page_content_hash, pdf_page_number,
    source_block_index, source_char_start, source_char_end, source_text, content, normalized_content,
    content_hash, token_count, quality_status, quality_reasons, retrieval_eligible, duplicate_of_chunk_index
  )
  select target_run_id, value.chunk_index, value.source_page_id, value.source_page_content_hash,
         value.pdf_page_number, value.source_block_index, value.source_char_start, value.source_char_end,
         value.source_text, value.content, value.normalized_content, value.content_hash, value.token_count,
         value.quality_status, value.quality_reasons, value.retrieval_eligible, value.duplicate_of_chunk_index
    from pg_catalog.jsonb_to_recordset(chunk_rows) as value(
      chunk_index integer, source_page_id uuid, source_page_content_hash text, pdf_page_number integer,
      source_block_index integer, source_char_start integer, source_char_end integer, source_text text,
      content text, normalized_content text, content_hash text, token_count integer, quality_status text,
      quality_reasons text[], retrieval_eligible boolean, duplicate_of_chunk_index integer
    );
  get diagnostics inserted_count = row_count;
  return inserted_count;
end
$$;

revoke all on function private.clear_textbook_ai_prepared_chunks(uuid, uuid, bigint, uuid),
  private.insert_textbook_ai_prepared_chunks(uuid, uuid, bigint, uuid, jsonb)
from public, anon, authenticated, service_role;
grant execute on function private.clear_textbook_ai_prepared_chunks(uuid, uuid, bigint, uuid),
  private.insert_textbook_ai_prepared_chunks(uuid, uuid, bigint, uuid, jsonb)
to service_role;

notify pgrst, 'reload schema';
