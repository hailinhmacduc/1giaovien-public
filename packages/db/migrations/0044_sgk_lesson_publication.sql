-- A reviewed SGK lesson can be released independently of its edition.  The
-- released package is a page/chunk snapshot, never an inferred page range.

create table public.textbook_lesson_publications (
  id uuid primary key default extensions.gen_random_uuid(),
  edition_id uuid not null references public.textbook_editions(id) on delete restrict,
  lesson_id uuid not null references public.textbook_lessons(id) on delete restrict,
  file_id uuid not null references public.textbook_files(id) on delete restrict,
  ingestion_run_id uuid not null references public.textbook_ingestion_runs(id) on delete restrict,
  publisher_user_id uuid not null references auth.users(id) on delete restrict,
  lesson_title text not null check (char_length(pg_catalog.btrim(lesson_title)) between 1 and 500),
  page_start integer not null check (page_start >= 1),
  page_end integer not null check (page_end >= page_start),
  source_fingerprint text not null check (source_fingerprint ~ '^[a-f0-9]{64}$'),
  status text not null default 'draft' check (status in ('draft', 'published')),
  publication_hash text check (publication_hash is null or publication_hash ~ '^[a-f0-9]{64}$'),
  published_at timestamptz,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  unique (lesson_id, ingestion_run_id),
  check (
    (status = 'draft' and publication_hash is null and published_at is null)
    or (status = 'published' and publication_hash is not null and published_at is not null)
  )
);

create table public.textbook_lesson_publication_pages (
  publication_id uuid not null references public.textbook_lesson_publications(id) on delete restrict,
  page_id uuid not null references public.textbook_pages(id) on delete restrict,
  page_content_hash text not null check (page_content_hash ~ '^[a-f0-9]{64}$'),
  rendered_image_sha256 text check (rendered_image_sha256 is null or rendered_image_sha256 ~ '^[a-f0-9]{64}$'),
  page_review_hash text not null check (page_review_hash ~ '^[a-f0-9]{64}$'),
  primary key (publication_id, page_id)
);

create table public.textbook_lesson_publication_chunks (
  publication_id uuid not null references public.textbook_lesson_publications(id) on delete restrict,
  chunk_id uuid not null references public.textbook_chunks(id) on delete restrict,
  source_page_id uuid not null references public.textbook_pages(id) on delete restrict,
  chunk_content_hash text not null check (chunk_content_hash ~ '^[a-f0-9]{64}$'),
  primary key (publication_id, chunk_id)
);

create unique index textbook_lesson_publications_active_scope_idx
  on public.textbook_lesson_publications (edition_id, ingestion_run_id, lesson_id)
  where status = 'published';
create index textbook_lesson_publication_pages_page_idx
  on public.textbook_lesson_publication_pages (page_id, publication_id);
create index textbook_lesson_publication_chunks_chunk_idx
  on public.textbook_lesson_publication_chunks (chunk_id, publication_id);

alter table public.textbook_lesson_publications enable row level security;
alter table public.textbook_lesson_publication_pages enable row level security;
alter table public.textbook_lesson_publication_chunks enable row level security;
revoke all on table public.textbook_lesson_publications,
  public.textbook_lesson_publication_pages,
  public.textbook_lesson_publication_chunks
from public, anon, authenticated, service_role;

create or replace function private.enforce_textbook_lesson_publication()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  lesson_title text;
  lesson_page_start integer;
  lesson_page_end integer;
  file_page_count integer;
  file_sha256 text;
  approved_source_hash text;
  page_snapshot jsonb;
  chunk_snapshot jsonb;
begin
  if tg_op = 'DELETE' then
    raise exception 'textbook_lesson_publication_immutable';
  end if;

  if tg_op = 'INSERT' then
    if new.status <> 'draft' then raise exception 'textbook_lesson_publication_transition_invalid'; end if;
    if not exists (
      select 1 from public.platform_user_roles role
       where role.user_id = new.publisher_user_id and role.role = 'content_admin'
    ) then
      raise exception 'textbook_lesson_publication_publisher_invalid';
    end if;
    select lesson.lesson_title, lesson.page_start, lesson.page_end, file.page_count,
           file.sha256, run.approved_source_hash
      into lesson_title, lesson_page_start, lesson_page_end, file_page_count,
           file_sha256, approved_source_hash
      from public.textbook_lessons lesson
      join public.textbook_editions edition on edition.id = lesson.edition_id
      join public.textbook_ingestion_runs run on run.id = new.ingestion_run_id
      join public.textbook_files file on file.id = new.file_id
     where lesson.id = new.lesson_id
       and lesson.edition_id = new.edition_id
       and file.edition_id = new.edition_id
       and run.file_id = new.file_id
       and edition.active_ingestion_run_id = new.ingestion_run_id
       and file.current_ingestion_run_id = new.ingestion_run_id
       and edition.content_status = 'review'::public.textbook_content_status
       and edition.rights_status = 'licensed'::public.textbook_rights_status
       and run.status = 'completed'::public.textbook_ingestion_status
       and run.approved_at is not null
     for share of lesson, edition, run, file;
    if not found
      or lesson_page_start is null or lesson_page_end is null
      or lesson_page_start < 1 or lesson_page_end < lesson_page_start
      or file_page_count is null or lesson_page_end > file_page_count then
      raise exception 'textbook_lesson_publication_scope_invalid';
    end if;
    new.lesson_title := lesson_title;
    new.page_start := lesson_page_start;
    new.page_end := lesson_page_end;
    new.source_fingerprint := pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(
        file_sha256 || '|' || approved_source_hash || '|' || new.lesson_id::text
          || '|' || lesson_page_start::text || '|' || lesson_page_end::text,
        'utf8'
      ),
      'sha256'
    ), 'hex');
    new.publication_hash := null;
    new.published_at := null;
    return new;
  end if;

  if old.status = 'published' then
    if new is distinct from old then raise exception 'textbook_lesson_publication_immutable'; end if;
    return new;
  end if;
  if (new.id, new.edition_id, new.lesson_id, new.file_id, new.ingestion_run_id,
      new.publisher_user_id, new.lesson_title, new.page_start, new.page_end,
      new.source_fingerprint, new.created_at)
    is distinct from
     (old.id, old.edition_id, old.lesson_id, old.file_id, old.ingestion_run_id,
      old.publisher_user_id, old.lesson_title, old.page_start, old.page_end,
      old.source_fingerprint, old.created_at) then
    raise exception 'textbook_lesson_publication_immutable';
  end if;
  if new.status <> 'published' then
    if new is distinct from old then raise exception 'textbook_lesson_publication_immutable'; end if;
    return new;
  end if;
  if old.status <> 'draft' then raise exception 'textbook_lesson_publication_transition_invalid'; end if;
  if not exists (
    select 1 from public.platform_user_roles role
     where role.user_id = new.publisher_user_id and role.role = 'content_admin'
  ) then
    raise exception 'textbook_lesson_publication_publisher_invalid';
  end if;
  if not exists (
    select 1
      from public.textbook_editions edition
      join public.textbook_files file on file.id = new.file_id and file.edition_id = edition.id
      join public.textbook_ingestion_runs run on run.id = new.ingestion_run_id and run.file_id = file.id
     where edition.id = new.edition_id
       and edition.active_ingestion_run_id = new.ingestion_run_id
       and file.current_ingestion_run_id = new.ingestion_run_id
       and edition.content_status = 'review'::public.textbook_content_status
       and edition.rights_status = 'licensed'::public.textbook_rights_status
       and run.status = 'completed'::public.textbook_ingestion_status
       and run.approved_at is not null
  ) then
    raise exception 'textbook_lesson_publication_scope_invalid';
  end if;

  if exists (
    select 1 from public.textbook_pages page
     where page.edition_id = new.edition_id
       and page.file_id = new.file_id
       and page.ingestion_run_id = new.ingestion_run_id
       and page.pdf_page_number between new.page_start and new.page_end
       and not exists (
         select 1 from public.textbook_lesson_publication_pages mapped
          join public.textbook_page_asset_reviews review on review.page_id = mapped.page_id
         where mapped.publication_id = new.id
           and mapped.page_id = page.id
           and mapped.page_content_hash = page.content_hash
           and mapped.rendered_image_sha256 is not distinct from page.rendered_image_sha256
           and mapped.page_review_hash = review.review_hash
           and review.reviewed_page_content_hash = page.content_hash
           and review.reviewed_rendered_image_sha256 is not distinct from page.rendered_image_sha256
       )
  ) or (
    select count(*) from public.textbook_lesson_publication_pages mapped
     where mapped.publication_id = new.id
  ) <> (new.page_end - new.page_start + 1)
    or (
    select count(*) from public.textbook_pages page
     where page.edition_id = new.edition_id
       and page.file_id = new.file_id
       and page.ingestion_run_id = new.ingestion_run_id
       and page.pdf_page_number between new.page_start and new.page_end
  ) <> (new.page_end - new.page_start + 1)
    or (
    select count(*) from public.textbook_lesson_publication_pages mapped
     where mapped.publication_id = new.id
  ) <> (
    select count(*) from public.textbook_pages page
     where page.edition_id = new.edition_id
       and page.file_id = new.file_id
       and page.ingestion_run_id = new.ingestion_run_id
       and page.pdf_page_number between new.page_start and new.page_end
  ) then
    raise exception 'textbook_lesson_publication_pages_incomplete';
  end if;

  if not exists (
    select 1 from public.textbook_lesson_publication_chunks mapped
     where mapped.publication_id = new.id
  ) then
    raise exception 'textbook_lesson_publication_chunks_missing';
  end if;
  if exists (
    select 1 from public.textbook_chunks chunk
     where chunk.edition_id = new.edition_id
       and chunk.ingestion_run_id = new.ingestion_run_id
       and chunk.page_start <= new.page_end and chunk.page_end >= new.page_start
       and (
         chunk.page_start < new.page_start or chunk.page_end > new.page_end
         or not exists (
           select 1 from public.textbook_lesson_publication_chunks mapped
            where mapped.publication_id = new.id
              and mapped.chunk_id = chunk.id
              and mapped.chunk_content_hash = chunk.content_hash
         )
       )
  ) then
    raise exception 'textbook_lesson_publication_chunks_incomplete';
  end if;
  if exists (
    select 1 from public.textbook_lesson_publication_chunks mapped
    join public.textbook_chunks chunk on chunk.id = mapped.chunk_id
    join public.textbook_lesson_publication_pages page on page.publication_id = mapped.publication_id
      and page.page_id = mapped.source_page_id
     where mapped.publication_id = new.id
       and (chunk.published = false or mapped.chunk_content_hash <> chunk.content_hash)
  ) then
    raise exception 'textbook_lesson_publication_chunks_unpublished';
  end if;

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
      'version', 1,
      'editionId', new.edition_id,
      'lessonId', new.lesson_id,
      'fileId', new.file_id,
      'ingestionRunId', new.ingestion_run_id,
      'lessonTitle', new.lesson_title,
      'pageStart', new.page_start,
      'pageEnd', new.page_end,
      'sourceFingerprint', new.source_fingerprint,
      'pages', page_snapshot,
      'chunks', chunk_snapshot
    )::text, 'utf8'), 'sha256'), 'hex');
  new.published_at := pg_catalog.statement_timestamp();
  return new;
end;
$$;
revoke all on function private.enforce_textbook_lesson_publication()
from public, anon, authenticated, service_role;

create trigger z_textbook_lesson_publications_integrity
  before insert or update or delete on public.textbook_lesson_publications
  for each row execute function private.enforce_textbook_lesson_publication();

create or replace function private.enforce_textbook_lesson_publication_page()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  publication record;
  current_page record;
  current_review record;
begin
  if tg_op = 'DELETE' then raise exception 'textbook_lesson_publication_immutable'; end if;
  if tg_op = 'UPDATE' then raise exception 'textbook_lesson_publication_immutable'; end if;
  select * into publication from public.textbook_lesson_publications
   where id = new.publication_id for share;
  if not found or publication.status <> 'draft' then
    raise exception 'textbook_lesson_publication_mapping_locked';
  end if;
  select page.id, page.content_hash, page.rendered_image_sha256
    into current_page
    from public.textbook_pages page
   where page.id = new.page_id
     and page.edition_id = publication.edition_id
     and page.file_id = publication.file_id
     and page.ingestion_run_id = publication.ingestion_run_id
     and page.pdf_page_number between publication.page_start and publication.page_end
   for share;
  if not found then raise exception 'textbook_lesson_publication_page_scope_invalid'; end if;
  select review.review_hash, review.reviewed_page_content_hash,
         review.reviewed_rendered_image_sha256
    into current_review
    from public.textbook_page_asset_reviews review
   where review.page_id = new.page_id
   for share;
  if not found
    or current_review.reviewed_page_content_hash <> current_page.content_hash
    or current_review.reviewed_rendered_image_sha256 is distinct from current_page.rendered_image_sha256 then
    raise exception 'textbook_lesson_publication_page_review_invalid';
  end if;
  new.page_content_hash := current_page.content_hash;
  new.rendered_image_sha256 := current_page.rendered_image_sha256;
  new.page_review_hash := current_review.review_hash;
  return new;
end;
$$;
revoke all on function private.enforce_textbook_lesson_publication_page()
from public, anon, authenticated, service_role;

create trigger z_textbook_lesson_publication_pages_integrity
  before insert or update or delete on public.textbook_lesson_publication_pages
  for each row execute function private.enforce_textbook_lesson_publication_page();

create or replace function private.enforce_textbook_lesson_publication_chunk()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  publication record;
  current_chunk record;
  source_page uuid;
begin
  if tg_op = 'DELETE' then raise exception 'textbook_lesson_publication_immutable'; end if;
  if tg_op = 'UPDATE' then raise exception 'textbook_lesson_publication_immutable'; end if;
  select * into publication from public.textbook_lesson_publications
   where id = new.publication_id for share;
  if not found or publication.status <> 'draft' then
    raise exception 'textbook_lesson_publication_mapping_locked';
  end if;
  select chunk.id, chunk.content_hash, chunk.source_provenance
    into current_chunk
    from public.textbook_chunks chunk
   where chunk.id = new.chunk_id
     and chunk.edition_id = publication.edition_id
     and chunk.ingestion_run_id = publication.ingestion_run_id
     and chunk.page_start >= publication.page_start
     and chunk.page_end <= publication.page_end
   for share;
  if not found then raise exception 'textbook_lesson_publication_chunk_scope_invalid'; end if;
  if jsonb_typeof(current_chunk.source_provenance) <> 'array'
    or jsonb_array_length(current_chunk.source_provenance) <> 1
    or jsonb_typeof(current_chunk.source_provenance -> 0 -> 'pageId') <> 'string' then
    raise exception 'textbook_lesson_publication_chunk_provenance_invalid';
  end if;
  begin
    source_page := (current_chunk.source_provenance -> 0 ->> 'pageId')::uuid;
  exception when others then
    raise exception 'textbook_lesson_publication_chunk_provenance_invalid';
  end;
  if not exists (
    select 1 from public.textbook_lesson_publication_pages page
     where page.publication_id = new.publication_id and page.page_id = source_page
  ) then
    raise exception 'textbook_lesson_publication_chunk_page_unmapped';
  end if;
  new.source_page_id := source_page;
  new.chunk_content_hash := current_chunk.content_hash;
  return new;
end;
$$;
revoke all on function private.enforce_textbook_lesson_publication_chunk()
from public, anon, authenticated, service_role;

create trigger z_textbook_lesson_publication_chunks_integrity
  before insert or update or delete on public.textbook_lesson_publication_chunks
  for each row execute function private.enforce_textbook_lesson_publication_chunk();

grant select, insert, update, delete on table public.textbook_lesson_publications,
  public.textbook_lesson_publication_pages,
  public.textbook_lesson_publication_chunks
to service_role;

notify pgrst, 'reload schema';
