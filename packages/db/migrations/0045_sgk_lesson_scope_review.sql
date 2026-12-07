-- Reviewer-confirmed SGK lesson boundaries. A scope review is independent of
-- OCR preparation and only records a human's exact source-page confirmation.

create table public.textbook_lesson_scope_reviews (
  id uuid primary key default extensions.gen_random_uuid(),
  edition_id uuid not null references public.textbook_editions(id) on delete cascade,
  lesson_id uuid not null references public.textbook_lessons(id) on delete cascade,
  file_id uuid not null references public.textbook_files(id) on delete restrict,
  ingestion_run_id uuid not null references public.textbook_ingestion_runs(id) on delete restrict,
  lesson_title text not null check (char_length(btrim(lesson_title)) between 1 and 500),
  chapter_title text check (chapter_title is null or char_length(chapter_title) <= 500),
  lesson_code text check (lesson_code is null or char_length(lesson_code) <= 40),
  page_start integer not null check (page_start >= 1),
  page_end integer not null check (page_end >= page_start),
  reviewed_by_user_id uuid not null references auth.users(id) on delete restrict,
  reviewed_at timestamptz not null,
  review_hash text not null check (review_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default clock_timestamp(),
  unique (lesson_id, ingestion_run_id)
);

create index textbook_lesson_scope_reviews_edition_run_idx
  on public.textbook_lesson_scope_reviews (edition_id, ingestion_run_id, page_start, page_end);

-- Existing historical lesson packages remain immutable. The new nullable
-- column intentionally makes them fail closed in retrieval until a new,
-- genuinely reviewed package is released; it is populated by the trigger
-- below and is mandatory for every package created from this migration on.
alter table public.textbook_lesson_publications
  add column lesson_scope_review_hash text
  check (lesson_scope_review_hash is null or lesson_scope_review_hash ~ '^[a-f0-9]{64}$');

alter table public.textbook_lesson_scope_reviews enable row level security;
revoke all on table public.textbook_lesson_scope_reviews
from public, anon, authenticated, service_role;

create or replace function private.enforce_textbook_lesson_scope_review()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  current_lesson record;
  physical_page_count integer;
begin
  if tg_op = 'DELETE' then
    if pg_catalog.pg_trigger_depth() = 1 then
      raise exception 'textbook_lesson_scope_review_immutable';
    end if;
    return old;
  end if;
  if tg_op = 'UPDATE' then
    raise exception 'textbook_lesson_scope_review_immutable';
  end if;

  select lesson.lesson_title, lesson.chapter_title, lesson.lesson_code,
         lesson.page_start as catalog_page_start, lesson.page_end as catalog_page_end,
         file.page_count
    into current_lesson
    from public.textbook_lessons lesson
    join public.textbook_editions edition on edition.id = lesson.edition_id
    join public.textbook_files file on file.id = new.file_id and file.edition_id = edition.id
    join public.textbook_ingestion_runs run on run.id = new.ingestion_run_id and run.file_id = file.id
   where lesson.id = new.lesson_id
     and lesson.edition_id = new.edition_id
     and file.current_ingestion_run_id = run.id
     and file.extraction_status = 'ready'
     and edition.rights_status = 'licensed'::public.textbook_rights_status
     and edition.content_status in ('processing'::public.textbook_content_status, 'review'::public.textbook_content_status)
     and run.status = 'review'::public.textbook_ingestion_status
     and run.stage = 'structure_review'
   for share of lesson, edition, file, run;
  if not found then
    raise exception 'textbook_lesson_scope_review_source_invalid';
  end if;

  if (current_lesson.catalog_page_start, current_lesson.catalog_page_end)
    is distinct from (new.page_start, new.page_end) then
    raise exception 'textbook_lesson_scope_review_catalog_mismatch';
  end if;
  if new.page_end > current_lesson.page_count then
    raise exception 'textbook_lesson_scope_review_page_range_invalid';
  end if;
  if not exists (
    select 1 from public.platform_user_roles role
     where role.user_id = new.reviewed_by_user_id
       and role.role in ('content_admin', 'content_reviewer')
  ) then
    raise exception 'textbook_lesson_scope_review_reviewer_invalid';
  end if;
  select count(*)::integer into physical_page_count
    from public.textbook_pages page
   where page.edition_id = new.edition_id
     and page.file_id = new.file_id
     and page.ingestion_run_id = new.ingestion_run_id
     and page.pdf_page_number between new.page_start and new.page_end;
  if physical_page_count <> new.page_end - new.page_start + 1 then
    raise exception 'textbook_lesson_scope_review_pages_incomplete';
  end if;
  if exists (
    select 1 from public.textbook_lesson_scope_reviews existing
     where existing.edition_id = new.edition_id
       and existing.ingestion_run_id = new.ingestion_run_id
       and existing.lesson_id <> new.lesson_id
       and existing.page_start <= new.page_end
       and existing.page_end >= new.page_start
  ) then
    raise exception 'textbook_lesson_scope_review_overlap';
  end if;

  new.lesson_title := current_lesson.lesson_title;
  new.chapter_title := current_lesson.chapter_title;
  new.lesson_code := current_lesson.lesson_code;
  new.reviewed_at := pg_catalog.statement_timestamp();
  new.review_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(pg_catalog.jsonb_build_object(
      'version', 1,
      'editionId', new.edition_id,
      'lessonId', new.lesson_id,
      'fileId', new.file_id,
      'ingestionRunId', new.ingestion_run_id,
      'lessonTitle', new.lesson_title,
      'chapterTitle', new.chapter_title,
      'lessonCode', new.lesson_code,
      'pageStart', new.page_start,
      'pageEnd', new.page_end
    )::text, 'utf8'), 'sha256'), 'hex');
  return new;
end;
$$;
revoke all on function private.enforce_textbook_lesson_scope_review()
from public, anon, authenticated, service_role;

create trigger z_textbook_lesson_scope_reviews_integrity
  before insert or update or delete on public.textbook_lesson_scope_reviews
  for each row execute function private.enforce_textbook_lesson_scope_review();

grant select, insert, update, delete on table public.textbook_lesson_scope_reviews to service_role;

-- Runs after the existing `z_` publication trigger. It ties the immutable
-- page/chunk package to the reviewer-confirmed catalog snapshot and includes
-- that review hash in both the source fingerprint and release hash.
create or replace function private.enforce_textbook_lesson_publication_scope_review()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  current_scope record;
  page_snapshot jsonb;
  chunk_snapshot jsonb;
begin
  if tg_op = 'UPDATE' and old.status = 'published' then
    return new;
  end if;

  select review.review_hash, file.sha256 as file_sha256, run.approved_source_hash
    into current_scope
    from public.textbook_lesson_scope_reviews review
    join public.textbook_lessons lesson on lesson.id = review.lesson_id
    join public.textbook_files file on file.id = review.file_id
    join public.textbook_ingestion_runs run on run.id = review.ingestion_run_id
   where review.edition_id = new.edition_id
     and review.lesson_id = new.lesson_id
     and review.file_id = new.file_id
     and review.ingestion_run_id = new.ingestion_run_id
     and lesson.edition_id = new.edition_id
     and lesson.lesson_title = review.lesson_title
     and lesson.chapter_title is not distinct from review.chapter_title
     and lesson.lesson_code is not distinct from review.lesson_code
     and lesson.page_start = review.page_start
     and lesson.page_end = review.page_end
     and new.lesson_title = review.lesson_title
     and new.page_start = review.page_start
     and new.page_end = review.page_end
     and review.review_hash ~ '^[a-f0-9]{64}$'
   for share of review, lesson, file, run;
  if not found then
    raise exception 'textbook_lesson_publication_scope_review_invalid';
  end if;

  if tg_op = 'INSERT' then
    new.lesson_scope_review_hash := current_scope.review_hash;
    new.source_fingerprint := pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(
        current_scope.file_sha256 || '|' || current_scope.approved_source_hash || '|' || new.lesson_id::text
          || '|' || new.page_start::text || '|' || new.page_end::text || '|' || new.lesson_scope_review_hash,
        'utf8'
      ),
      'sha256'
    ), 'hex');
    return new;
  end if;

  if new.lesson_scope_review_hash is distinct from current_scope.review_hash then
    raise exception 'textbook_lesson_publication_scope_review_invalid';
  end if;
  if old.status <> 'draft' or new.status <> 'published' then
    return new;
  end if;

  new.source_fingerprint := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(
      current_scope.file_sha256 || '|' || current_scope.approved_source_hash || '|' || new.lesson_id::text
        || '|' || new.page_start::text || '|' || new.page_end::text || '|' || new.lesson_scope_review_hash,
      'utf8'
    ),
    'sha256'
  ), 'hex');
  select coalesce(jsonb_agg(jsonb_build_object(
    'pageId', mapped.page_id,
    'pageContentHash', mapped.page_content_hash,
    'renderedImageSha256', mapped.rendered_image_sha256,
    'pageReviewHash', mapped.page_review_hash
  ) order by page.pdf_page_number, mapped.page_id), '[]'::jsonb)
    into page_snapshot
    from public.textbook_lesson_publication_pages mapped
    join public.textbook_pages page on page.id = mapped.page_id
   where mapped.publication_id = new.id;
  select coalesce(jsonb_agg(jsonb_build_object(
    'chunkId', mapped.chunk_id,
    'sourcePageId', mapped.source_page_id,
    'chunkContentHash', mapped.chunk_content_hash
  ) order by chunk.chunk_index, mapped.chunk_id), '[]'::jsonb)
    into chunk_snapshot
    from public.textbook_lesson_publication_chunks mapped
    join public.textbook_chunks chunk on chunk.id = mapped.chunk_id
   where mapped.publication_id = new.id;
  new.publication_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(jsonb_build_object(
      'version', 2,
      'editionId', new.edition_id,
      'lessonId', new.lesson_id,
      'fileId', new.file_id,
      'ingestionRunId', new.ingestion_run_id,
      'lessonTitle', new.lesson_title,
      'pageStart', new.page_start,
      'pageEnd', new.page_end,
      'lessonScopeReviewHash', new.lesson_scope_review_hash,
      'sourceFingerprint', new.source_fingerprint,
      'pages', page_snapshot,
      'chunks', chunk_snapshot
    )::text, 'utf8'), 'sha256'), 'hex');
  return new;
end;
$$;
revoke all on function private.enforce_textbook_lesson_publication_scope_review()
from public, anon, authenticated, service_role;

create trigger zz_textbook_lesson_publications_scope_review_integrity
  before insert or update on public.textbook_lesson_publications
  for each row execute function private.enforce_textbook_lesson_publication_scope_review();

notify pgrst, 'reload schema';
