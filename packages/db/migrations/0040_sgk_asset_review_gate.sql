-- Formulae and visual assets become trusted SGK evidence only after a
-- page-bound reviewer attestation. These rows deliberately do not attempt to
-- infer mathematics from OCR: a reviewer must transcribe and approve it.

create table public.textbook_page_asset_reviews (
  page_id uuid primary key references public.textbook_pages(id) on delete cascade,
  reviewed_page_content_hash text not null check (reviewed_page_content_hash ~ '^[a-f0-9]{64}$'),
  reviewed_rendered_image_sha256 text check (reviewed_rendered_image_sha256 is null or reviewed_rendered_image_sha256 ~ '^[a-f0-9]{64}$'),
  reviewed_asset_count integer not null check (reviewed_asset_count between 0 and 40),
  reviewed_by_user_id uuid not null references auth.users(id),
  reviewed_at timestamptz not null,
  review_hash text not null check (review_hash ~ '^[a-f0-9]{64}$')
);

alter table public.textbook_page_asset_reviews enable row level security;
revoke all on public.textbook_page_asset_reviews from public, anon, authenticated, service_role;
create index textbook_page_asset_reviews_reviewer_idx
  on public.textbook_page_asset_reviews (reviewed_by_user_id);

alter table public.textbook_assets
  add column reviewed_page_content_hash text,
  add column reviewed_by_user_id uuid references auth.users(id),
  add column reviewed_at timestamptz,
  add column review_hash text,
  add constraint textbook_assets_review_provenance_shape check (
    review_status <> 'reviewed'
    or (
      reviewed_page_content_hash is not null and reviewed_page_content_hash ~ '^[a-f0-9]{64}$'
      and reviewed_by_user_id is not null
      and reviewed_at is not null
      and review_hash is not null and review_hash ~ '^[a-f0-9]{64}$'
    )
  ) not valid;
create index textbook_assets_reviewer_idx
  on public.textbook_assets (reviewed_by_user_id)
  where reviewed_by_user_id is not null;

create or replace function private.enforce_textbook_asset_review_integrity()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  page_edition_id uuid;
  page_run_id uuid;
  page_content_hash text;
  page_rendered_image_sha256 text;
  page_layout jsonb;
  page_width numeric;
  page_height numeric;
  x numeric;
  y numeric;
  width numeric;
  height numeric;
  active_approved boolean;
  has_reviewer_role boolean;
  expected_review_hash text;
begin
  if tg_op = 'DELETE' then
    if old.review_status = 'reviewed' and pg_catalog.pg_trigger_depth() = 1 then
      raise exception 'textbook_asset_review_immutable';
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' and old.page_id is distinct from new.page_id then
    raise exception 'textbook_asset_page_immutable';
  end if;
  if tg_op = 'UPDATE' and old.review_status = 'reviewed' and new is distinct from old then
    raise exception 'textbook_asset_review_immutable';
  end if;

  select page.edition_id, page.ingestion_run_id, page.content_hash,
         page.rendered_image_sha256, page.layout
    into page_edition_id, page_run_id, page_content_hash,
         page_rendered_image_sha256, page_layout
    from public.textbook_pages page
   where page.id = new.page_id
   for share;
  if not found then raise exception 'textbook_asset_page_invalid'; end if;

  if jsonb_typeof(new.bbox) <> 'object'
    or new.bbox - array['x', 'y', 'width', 'height']::text[] <> '{}'::jsonb
    or jsonb_typeof(new.bbox -> 'x') <> 'number'
    or jsonb_typeof(new.bbox -> 'y') <> 'number'
    or jsonb_typeof(new.bbox -> 'width') <> 'number'
    or jsonb_typeof(new.bbox -> 'height') <> 'number' then
    raise exception 'textbook_asset_bbox_invalid';
  end if;
  x := (new.bbox ->> 'x')::numeric;
  y := (new.bbox ->> 'y')::numeric;
  width := (new.bbox ->> 'width')::numeric;
  height := (new.bbox ->> 'height')::numeric;
  if x < 0 or y < 0 or width <= 0 or height <= 0 then
    raise exception 'textbook_asset_bbox_invalid';
  end if;
  if jsonb_typeof(page_layout -> 'coordinateSpace') <> 'object'
    or jsonb_typeof(page_layout -> 'coordinateSpace' -> 'width') <> 'number'
    or jsonb_typeof(page_layout -> 'coordinateSpace' -> 'height') <> 'number' then
    raise exception 'textbook_asset_page_layout_invalid';
  end if;
  page_width := (page_layout -> 'coordinateSpace' ->> 'width')::numeric;
  page_height := (page_layout -> 'coordinateSpace' ->> 'height')::numeric;
  if page_width <= 0 or page_height <= 0 or x + width > page_width or y + height > page_height then
    raise exception 'textbook_asset_bbox_outside_page';
  end if;

  if exists (select 1 from public.textbook_page_asset_reviews review where review.page_id = new.page_id) then
    raise exception 'textbook_asset_page_review_locked';
  end if;

  if new.review_status = 'reviewed' then
    if new.asset_type = 'formula' and coalesce(nullif(pg_catalog.btrim(new.extracted_text), ''), '') = '' then
      raise exception 'textbook_asset_formula_transcription_required';
    end if;
    if new.asset_type <> 'formula'
      and coalesce(nullif(pg_catalog.btrim(new.label), ''), nullif(pg_catalog.btrim(new.caption_text), ''), nullif(pg_catalog.btrim(new.extracted_text), '')) is null then
      raise exception 'textbook_asset_description_required';
    end if;
    select edition.active_ingestion_run_id = page_run_id
             and edition.content_status = 'review'::public.textbook_content_status
             and run.approved_at is not null
      into active_approved
      from public.textbook_editions edition
      join public.textbook_ingestion_runs run on run.id = page_run_id
     where edition.id = page_edition_id;
    if coalesce(active_approved, false) = false then
      raise exception 'textbook_asset_review_scope_invalid';
    end if;
    if new.reviewed_by_user_id is null or not exists (
      select 1 from public.platform_user_roles role
       where role.user_id = new.reviewed_by_user_id
         and role.role in ('content_admin', 'content_reviewer')
    ) then
      raise exception 'textbook_asset_reviewer_invalid';
    end if;
    has_reviewer_role := true;
    expected_review_hash := pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(pg_catalog.jsonb_build_object(
        'version', 1,
        'pageId', new.page_id,
        'pageContentHash', page_content_hash,
        'pageRenderedImageSha256', page_rendered_image_sha256,
        'assetType', new.asset_type,
        'bbox', new.bbox,
        'label', nullif(pg_catalog.btrim(new.label), ''),
        'captionText', nullif(pg_catalog.btrim(new.caption_text), ''),
        'extractedText', nullif(pg_catalog.btrim(new.extracted_text), '')
      )::text, 'utf8'), 'sha256'), 'hex');
    new.reviewed_page_content_hash := page_content_hash;
    new.reviewed_at := pg_catalog.statement_timestamp();
    new.review_hash := expected_review_hash;
    if new.storage_path is null then new.content_hash := expected_review_hash; end if;
  else
    new.reviewed_page_content_hash := null;
    new.reviewed_by_user_id := null;
    new.reviewed_at := null;
    new.review_hash := null;
  end if;
  return new;
end;
$$;
revoke all on function private.enforce_textbook_asset_review_integrity() from public, anon, authenticated, service_role;

create trigger z_textbook_assets_review_integrity
  before insert or update or delete on public.textbook_assets
  for each row execute function private.enforce_textbook_asset_review_integrity();

create or replace function private.enforce_textbook_page_asset_review_integrity()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  page_edition_id uuid;
  page_run_id uuid;
  page_content_hash text;
  page_rendered_image_sha256 text;
  active_approved boolean;
  actual_asset_count integer;
begin
  if tg_op = 'DELETE' then
    if pg_catalog.pg_trigger_depth() = 1 then raise exception 'textbook_page_asset_review_immutable'; end if;
    return old;
  end if;
  if tg_op = 'UPDATE' then raise exception 'textbook_page_asset_review_immutable'; end if;

  select page.edition_id, page.ingestion_run_id, page.content_hash, page.rendered_image_sha256
    into page_edition_id, page_run_id, page_content_hash, page_rendered_image_sha256
    from public.textbook_pages page
   where page.id = new.page_id
   for share;
  if not found then raise exception 'textbook_page_asset_review_page_invalid'; end if;
  select edition.active_ingestion_run_id = page_run_id
           and edition.content_status = 'review'::public.textbook_content_status
           and run.approved_at is not null
    into active_approved
    from public.textbook_editions edition
    join public.textbook_ingestion_runs run on run.id = page_run_id
   where edition.id = page_edition_id;
  if coalesce(active_approved, false) = false then
    raise exception 'textbook_page_asset_review_scope_invalid';
  end if;
  if new.reviewed_by_user_id is null or not exists (
    select 1 from public.platform_user_roles role
     where role.user_id = new.reviewed_by_user_id
       and role.role in ('content_admin', 'content_reviewer')
  ) then
    raise exception 'textbook_page_asset_reviewer_invalid';
  end if;
  select count(*)::int into actual_asset_count
    from public.textbook_assets asset
   where asset.page_id = new.page_id and asset.review_status = 'reviewed';
  if new.reviewed_asset_count <> actual_asset_count then
    raise exception 'textbook_page_asset_review_count_mismatch';
  end if;
  if exists (
    select 1 from public.textbook_assets asset
     where asset.page_id = new.page_id and asset.review_status = 'reviewed'
       and (asset.reviewed_page_content_hash is distinct from page_content_hash
         or asset.review_hash is null or asset.reviewed_by_user_id is null)
  ) then
    raise exception 'textbook_page_asset_review_evidence_invalid';
  end if;
  new.reviewed_page_content_hash := page_content_hash;
  new.reviewed_rendered_image_sha256 := page_rendered_image_sha256;
  new.reviewed_at := pg_catalog.statement_timestamp();
  new.review_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(pg_catalog.jsonb_build_object(
      'version', 1,
      'pageId', new.page_id,
      'pageContentHash', page_content_hash,
      'pageRenderedImageSha256', page_rendered_image_sha256,
      'assetCount', actual_asset_count
    )::text, 'utf8'), 'sha256'), 'hex');
  return new;
end;
$$;
revoke all on function private.enforce_textbook_page_asset_review_integrity() from public, anon, authenticated, service_role;

create trigger z_textbook_page_asset_reviews_integrity
  before insert or update or delete on public.textbook_page_asset_reviews
  for each row execute function private.enforce_textbook_page_asset_review_integrity();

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
  bounded_lesson_ranges boolean;
  asset_reviews_current boolean;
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
      into active_run_valid from public.textbook_ingestion_runs run where run.id = new.active_ingestion_run_id;
    if coalesce(active_run_valid, false) = false then raise exception 'textbook_edition_publish_active_run_required'; end if;
    select exists (select 1 from public.textbook_chunks chunk where chunk.edition_id = new.id and chunk.ingestion_run_id = new.active_ingestion_run_id),
           not exists (select 1 from public.textbook_chunks chunk where chunk.edition_id = new.id and chunk.ingestion_run_id = new.active_ingestion_run_id and chunk.published = false)
      into has_published_chunks, all_chunks_published;
    if has_published_chunks = false or all_chunks_published = false then raise exception 'textbook_edition_publish_chunks_required'; end if;
    select not exists (select 1 from public.textbook_units unit where unit.edition_id = new.id and unit.ingestion_run_id = new.active_ingestion_run_id and unit.unit_type = 'lesson' and unit.review_status <> 'reviewed')
           and exists (select 1 from public.textbook_units unit where unit.edition_id = new.id and unit.ingestion_run_id = new.active_ingestion_run_id and unit.unit_type = 'lesson' and unit.review_status = 'reviewed')
      into all_lessons_reviewed;
    if all_lessons_reviewed = false then raise exception 'textbook_edition_publish_review_required'; end if;

    select exists (select 1 from public.textbook_lessons lesson where lesson.edition_id = new.id)
           and not exists (
             select 1 from public.textbook_lessons lesson
             join public.textbook_ingestion_runs run on run.id = new.active_ingestion_run_id
             join public.textbook_files file on file.id = run.file_id
              where lesson.edition_id = new.id
                and (lesson.page_start is null or lesson.page_end is null
                  or lesson.page_end < lesson.page_start or lesson.page_end > file.page_count)
           ) into bounded_lesson_ranges;
    if bounded_lesson_ranges = false then raise exception 'textbook_edition_publish_lesson_ranges_required'; end if;

    select not exists (
      select 1 from public.textbook_pages page
       where page.edition_id = new.id and page.ingestion_run_id = new.active_ingestion_run_id
         and exists (
           select 1 from public.textbook_lessons lesson
            where lesson.edition_id = new.id
              and page.pdf_page_number between lesson.page_start and lesson.page_end
         )
         and not exists (
           select 1 from public.textbook_page_asset_reviews review
            where review.page_id = page.id
              and review.reviewed_page_content_hash = page.content_hash
              and review.reviewed_rendered_image_sha256 is not distinct from page.rendered_image_sha256
         )
    ) into asset_reviews_current;
    if asset_reviews_current = false then raise exception 'textbook_edition_publish_asset_review_required'; end if;
    new.published_at := pg_catalog.statement_timestamp();
  elsif tg_op = 'UPDATE' and new.published_at is distinct from old.published_at then
    raise exception 'textbook_edition_published_at_immutable';
  end if;
  return new;
end;
$$;

create index textbook_page_asset_reviews_current_idx
  on public.textbook_page_asset_reviews (page_id, reviewed_page_content_hash);

notify pgrst, 'reload schema';
