-- Multiple independently teachable SGK activities may occur on one physical
-- page. Their reviewed source scopes may therefore be exactly identical; the
-- evidence remains immutable per lesson/run and partial overlap is rejected.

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
    if pg_catalog.pg_trigger_depth() = 1 then raise exception 'textbook_lesson_scope_review_immutable'; end if;
    return old;
  end if;
  if tg_op = 'UPDATE' then raise exception 'textbook_lesson_scope_review_immutable'; end if;

  select lesson.lesson_title, lesson.chapter_title, lesson.lesson_code,
         lesson.page_start as catalog_page_start, lesson.page_end as catalog_page_end, file.page_count
    into current_lesson
    from public.textbook_lessons lesson
    join public.textbook_editions edition on edition.id = lesson.edition_id
    join public.textbook_files file on file.id = new.file_id and file.edition_id = edition.id
    join public.textbook_ingestion_runs run on run.id = new.ingestion_run_id and run.file_id = file.id
   where lesson.id = new.lesson_id and lesson.edition_id = new.edition_id
     and file.current_ingestion_run_id = run.id and file.extraction_status = 'ready'
     and edition.rights_status = 'licensed'::public.textbook_rights_status
     and edition.content_status in ('processing'::public.textbook_content_status, 'review'::public.textbook_content_status)
     and run.status = 'review'::public.textbook_ingestion_status and run.stage = 'structure_review'
   for share of lesson, edition, file, run;
  if not found then raise exception 'textbook_lesson_scope_review_source_invalid'; end if;
  if (current_lesson.catalog_page_start, current_lesson.catalog_page_end) is distinct from (new.page_start, new.page_end) then raise exception 'textbook_lesson_scope_review_catalog_mismatch'; end if;
  if new.page_end > current_lesson.page_count then raise exception 'textbook_lesson_scope_review_page_range_invalid'; end if;
  if not exists (select 1 from public.platform_user_roles role where role.user_id = new.reviewed_by_user_id and role.role in ('content_admin', 'content_reviewer')) then raise exception 'textbook_lesson_scope_review_reviewer_invalid'; end if;
  select count(*)::integer into physical_page_count from public.textbook_pages page
   where page.edition_id = new.edition_id and page.file_id = new.file_id and page.ingestion_run_id = new.ingestion_run_id
     and page.pdf_page_number between new.page_start and new.page_end;
  if physical_page_count <> new.page_end - new.page_start + 1 then raise exception 'textbook_lesson_scope_review_pages_incomplete'; end if;
  if exists (
    select 1 from public.textbook_lesson_scope_reviews existing
     where existing.edition_id = new.edition_id and existing.ingestion_run_id = new.ingestion_run_id
       and existing.lesson_id <> new.lesson_id and existing.page_start <= new.page_end and existing.page_end >= new.page_start
       and (existing.page_start <> new.page_start or existing.page_end <> new.page_end)
  ) then raise exception 'textbook_lesson_scope_review_overlap'; end if;

  new.lesson_title := current_lesson.lesson_title;
  new.chapter_title := current_lesson.chapter_title;
  new.lesson_code := current_lesson.lesson_code;
  new.reviewed_at := pg_catalog.statement_timestamp();
  new.review_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(pg_catalog.jsonb_build_object(
    'version', 1, 'editionId', new.edition_id, 'lessonId', new.lesson_id, 'fileId', new.file_id,
    'ingestionRunId', new.ingestion_run_id, 'lessonTitle', new.lesson_title, 'chapterTitle', new.chapter_title,
    'lessonCode', new.lesson_code, 'pageStart', new.page_start, 'pageEnd', new.page_end
  )::text, 'utf8'), 'sha256'), 'hex');
  return new;
end;
$$;

notify pgrst, 'reload schema';
