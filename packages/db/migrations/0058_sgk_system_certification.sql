-- Immutable, machine-certified SGK lesson packages. These rows are separate
-- from human scope reviews/publications and never carry a reviewer identity.

create table public.textbook_system_source_classifications (
  id uuid primary key default extensions.gen_random_uuid(),
  edition_id uuid not null references public.textbook_editions(id) on delete restrict,
  file_id uuid not null references public.textbook_files(id) on delete restrict,
  ingestion_run_id uuid not null references public.textbook_ingestion_runs(id) on delete restrict,
  source_fingerprint text not null check (source_fingerprint ~ '^[a-f0-9]{64}$'),
  source_kind text not null check (source_kind in ('lesson_book','non_lesson_source')),
  reason_code text not null check (reason_code in (
    'lesson_catalog_present',
    'lesson_structure_inferred',
    'non_lesson_source_verified'
  )),
  classification_version text not null check (classification_version = 'sgk-system-cert-v1'),
  classification_hash text not null check (classification_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  unique (file_id, ingestion_run_id, classification_version),
  check (
    (source_kind = 'lesson_book' and reason_code in ('lesson_catalog_present','lesson_structure_inferred'))
    or (source_kind = 'non_lesson_source' and reason_code = 'non_lesson_source_verified')
  )
);

create table public.textbook_system_lesson_certifications (
  id uuid primary key default gen_random_uuid(),
  edition_id uuid not null references public.textbook_editions(id),
  lesson_id uuid not null references public.textbook_lessons(id),
  file_id uuid not null references public.textbook_files(id),
  ingestion_run_id uuid not null references public.textbook_ingestion_runs(id),
  preparation_run_id uuid not null references public.textbook_ai_preparation_runs(id),
  lesson_title text not null,
  chapter_title text,
  lesson_code text,
  page_start integer not null check (page_start >= 1),
  page_end integer not null check (page_end >= page_start),
  certification_version text not null check (certification_version = 'sgk-system-cert-v1'),
  source_fingerprint text not null check (source_fingerprint ~ '^[a-f0-9]{64}$'),
  capabilities text[] not null check (capabilities <@ array['text','formula','visual','table']::text[] and capabilities @> array['text']::text[]),
  quality_report jsonb not null default '{}'::jsonb check (jsonb_typeof(quality_report) = 'object'),
  status text not null default 'draft' check (status in ('draft','certified','failed')),
  certification_hash text check (certification_hash is null or certification_hash ~ '^[a-f0-9]{64}$'),
  certified_at timestamptz,
  error_code text,
  created_at timestamptz not null default clock_timestamp(),
  unique (lesson_id, ingestion_run_id, preparation_run_id, certification_version),
  check (char_length(pg_catalog.btrim(lesson_title)) between 1 and 500),
  check (chapter_title is null or char_length(chapter_title) <= 500),
  check (lesson_code is null or char_length(lesson_code) <= 40),
  check (
    (status = 'draft' and certification_hash is null and certified_at is null and error_code is null)
    or (status = 'certified' and certification_hash is not null and certified_at is not null and error_code is null)
    or (status = 'failed' and certification_hash is null and certified_at is null
      and char_length(pg_catalog.btrim(error_code)) between 1 and 100)
  )
);

create table public.textbook_system_certification_pages (
  certification_id uuid not null references public.textbook_system_lesson_certifications(id) on delete restrict,
  page_id uuid not null references public.textbook_pages(id) on delete restrict,
  page_number integer not null check (page_number >= 1),
  source_content_sha256 text not null check (source_content_sha256 ~ '^[a-f0-9]{64}$'),
  render_image_sha256 text check (render_image_sha256 is null or render_image_sha256 ~ '^[a-f0-9]{64}$'),
  text_quality text not null check (text_quality in ('clean','needs_review','no_text')),
  ocr_engine text check (ocr_engine is null or char_length(pg_catalog.btrim(ocr_engine)) between 1 and 100),
  ocr_model_sha256 text check (ocr_model_sha256 is null or ocr_model_sha256 ~ '^[a-f0-9]{64}$'),
  capabilities text[] not null default '{}'::text[]
    check (capabilities <@ array['text','formula','visual','table']::text[]),
  validation_version text not null check (validation_version = 'sgk-system-cert-v1'),
  page_validation_hash text not null check (page_validation_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  primary key (certification_id, page_id),
  unique (certification_id, page_number),
  check ((ocr_engine is null) = (ocr_model_sha256 is null)),
  check (text_quality <> 'no_text' or not (capabilities @> array['text']::text[]))
);

create table public.textbook_system_certification_chunks (
  certification_id uuid not null references public.textbook_system_lesson_certifications(id) on delete restrict,
  prepared_chunk_id uuid not null references public.textbook_ai_prepared_chunks(id) on delete restrict,
  source_page_id uuid not null,
  source_page_content_hash text not null check (source_page_content_hash ~ '^[a-f0-9]{64}$'),
  evidence_kind text not null check (evidence_kind in ('text','formula','image','table','diagram','callout')),
  source_char_start integer not null check (source_char_start >= 0),
  source_char_end integer not null check (source_char_end > source_char_start),
  content_hash text not null check (content_hash ~ '^[a-f0-9]{64}$'),
  quality_status text not null check (quality_status in ('clean','needs_review')),
  quality_reasons text[] not null default '{}'::text[],
  capability text not null check (capability in ('text','formula','visual','table')),
  canonical_content_hash text not null check (canonical_content_hash ~ '^[a-f0-9]{64}$'),
  validation_version text not null check (validation_version = 'sgk-system-cert-v1'),
  chunk_validation_hash text not null check (chunk_validation_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  primary key (certification_id, prepared_chunk_id),
  foreign key (certification_id, source_page_id)
    references public.textbook_system_certification_pages(certification_id, page_id) on delete restrict,
  check (
    (evidence_kind in ('text','callout') and capability = 'text')
    or (evidence_kind = 'formula' and capability = 'formula')
    or (evidence_kind in ('image','diagram') and capability = 'visual')
    or (evidence_kind = 'table' and capability = 'table')
  )
);

create table public.textbook_system_certification_assets (
  certification_id uuid not null references public.textbook_system_lesson_certifications(id) on delete restrict,
  source_page_id uuid not null,
  source_asset_id uuid references public.textbook_assets(id) on delete restrict,
  machine_validation_id uuid not null references public.textbook_machine_visual_validations(id) on delete restrict,
  validation_asset_index integer not null check (validation_asset_index >= 0),
  evidence_kind text not null check (evidence_kind in ('formula','image','table','diagram','callout')),
  source_page_content_hash text not null check (source_page_content_hash ~ '^[a-f0-9]{64}$'),
  source_rendered_image_sha256 text not null check (source_rendered_image_sha256 ~ '^[a-f0-9]{64}$'),
  source_text text not null check (char_length(pg_catalog.btrim(source_text)) > 0),
  bbox jsonb not null check (
    jsonb_typeof(bbox) = 'object' and bbox ?& array['x','y','width','height']
  ),
  confidence numeric(6,5) not null check (confidence between 0 and 1),
  model_hashes jsonb not null check (jsonb_typeof(model_hashes) = 'object'),
  asset_content_hash text not null check (asset_content_hash ~ '^[a-f0-9]{64}$'),
  capability text not null check (capability in ('formula','visual','table')),
  validation_version text not null check (validation_version = 'sgk-system-cert-v1'),
  validation_hash text not null check (validation_hash ~ '^[a-f0-9]{64}$'),
  asset_validation_hash text not null check (asset_validation_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  unique (certification_id, machine_validation_id, validation_asset_index),
  foreign key (certification_id, source_page_id)
    references public.textbook_system_certification_pages(certification_id, page_id) on delete restrict,
  check (
    (evidence_kind = 'formula' and capability = 'formula')
    or (evidence_kind in ('image','diagram','callout') and capability = 'visual')
    or (evidence_kind = 'table' and capability = 'table')
  )
);

create table public.textbook_system_certification_jobs (
  id uuid primary key default extensions.gen_random_uuid(),
  certification_id uuid not null unique
    references public.textbook_system_lesson_certifications(id) on delete restrict,
  job_id text not null unique check (char_length(pg_catalog.btrim(job_id)) between 1 and 200),
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  status text not null default 'pending'
    check (status in ('pending','dispatching','dispatched','processing','completed','failed')),
  attempt_count integer not null default 0 check (attempt_count between 0 and 5),
  next_attempt_at timestamptz not null default pg_catalog.clock_timestamp(),
  lease_token uuid,
  lease_expires_at timestamptz,
  heartbeat_at timestamptz,
  dispatched_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  error_code text,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  updated_at timestamptz not null default pg_catalog.clock_timestamp(),
  check ((lease_token is null) = (lease_expires_at is null)),
  check (error_code is null or char_length(pg_catalog.btrim(error_code)) between 1 and 100)
);

-- PostgreSQL does not index foreign keys automatically. Keep every source and
-- parent lookup leftmost-indexed for certification/finalization locks.
create index textbook_system_source_classifications_edition_idx
  on public.textbook_system_source_classifications (edition_id);
create index textbook_system_source_classifications_ingestion_idx
  on public.textbook_system_source_classifications (ingestion_run_id);
create index textbook_system_lesson_certifications_edition_idx
  on public.textbook_system_lesson_certifications (edition_id);
create index textbook_system_lesson_certifications_file_idx
  on public.textbook_system_lesson_certifications (file_id);
create index textbook_system_lesson_certifications_ingestion_idx
  on public.textbook_system_lesson_certifications (ingestion_run_id);
create index textbook_system_lesson_certifications_preparation_idx
  on public.textbook_system_lesson_certifications (preparation_run_id);
create index textbook_system_certification_pages_page_idx
  on public.textbook_system_certification_pages (page_id, certification_id);
create index textbook_system_certification_chunks_prepared_idx
  on public.textbook_system_certification_chunks (prepared_chunk_id, certification_id);
create index textbook_system_certification_chunks_source_page_idx
  on public.textbook_system_certification_chunks (certification_id, source_page_id);
create index textbook_system_certification_assets_source_page_idx
  on public.textbook_system_certification_assets (certification_id, source_page_id);
create index textbook_system_certification_assets_source_asset_idx
  on public.textbook_system_certification_assets (source_asset_id);
create index textbook_system_certification_assets_validation_idx
  on public.textbook_system_certification_assets (machine_validation_id, certification_id);
create index textbook_system_certification_jobs_due_idx
  on public.textbook_system_certification_jobs (next_attempt_at, created_at)
  where status in ('pending','dispatched');

-- One fail-closed authority is shared by the trigger and every durable worker
-- lifecycle query. It is deliberately SECURITY INVOKER and private; only the
-- database owner used by the worker can call it directly.
create or replace function private.textbook_system_certification_source_is_current(
  requested_edition_id uuid,
  requested_lesson_id uuid,
  requested_file_id uuid,
  requested_ingestion_run_id uuid,
  requested_preparation_run_id uuid,
  requested_source_fingerprint text,
  requested_certification_version text
)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1
      from public.textbook_editions edition
      join public.textbook_lessons lesson
        on lesson.id = requested_lesson_id and lesson.edition_id = edition.id
      join public.textbook_files file
        on file.id = requested_file_id and file.edition_id = edition.id
      join public.textbook_ingestion_runs ingestion
        on ingestion.id = requested_ingestion_run_id and ingestion.file_id = file.id
      join public.textbook_ai_preparation_runs preparation
        on preparation.id = requested_preparation_run_id
       and preparation.edition_id = edition.id
       and preparation.file_id = file.id
       and preparation.ingestion_run_id = ingestion.id
      join public.textbook_system_source_classifications classification
        on classification.edition_id = edition.id
       and classification.file_id = file.id
       and classification.ingestion_run_id = ingestion.id
       and classification.source_fingerprint = requested_source_fingerprint
       and classification.classification_version = requested_certification_version
       and classification.source_kind = 'lesson_book'
     where edition.id = requested_edition_id
       and edition.rights_status = 'licensed'::public.textbook_rights_status
       and edition.active_ingestion_run_id = ingestion.id
       and file.current_ingestion_run_id = ingestion.id
       and ingestion.status = 'completed'::public.textbook_ingestion_status
       and preparation.status = 'completed'
       and preparation.normalization_version = 'sgk-ai-prep-v1'
       and preparation.source_revision = file.ai_source_revision
       and preparation.source_fingerprint = requested_source_fingerprint
  );
$$;

revoke all on function private.textbook_system_certification_source_is_current(
  uuid, uuid, uuid, uuid, uuid, text, text
) from public, anon, authenticated, service_role;

create or replace function private.enforce_textbook_system_certification()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  certification record;
  current_page record;
  current_chunk record;
  current_validation record;
  current_asset record;
  machine_asset jsonb;
  expected_hash text;
  expected_validation_hash text;
  expected_capabilities text[];
  page_snapshot jsonb;
  chunk_snapshot jsonb;
  asset_snapshot jsonb;
  source_page_count integer;
  mapped_page_count integer;
begin
  if tg_table_name = 'textbook_system_source_classifications' then
    if tg_op <> 'INSERT' then
      raise exception 'textbook_system_source_classification_immutable';
    end if;
    if not exists (
      select 1
        from public.textbook_editions edition
        join public.textbook_files file
          on file.id = new.file_id and file.edition_id = edition.id
        join public.textbook_ingestion_runs ingestion
          on ingestion.id = new.ingestion_run_id and ingestion.file_id = file.id
        join public.textbook_ai_preparation_runs preparation
          on preparation.edition_id = edition.id
         and preparation.file_id = file.id
         and preparation.ingestion_run_id = ingestion.id
         and preparation.source_fingerprint = new.source_fingerprint
       where edition.id = new.edition_id
         and edition.rights_status = 'licensed'::public.textbook_rights_status
         and edition.active_ingestion_run_id = ingestion.id
         and file.current_ingestion_run_id = ingestion.id
         and ingestion.status = 'completed'::public.textbook_ingestion_status
         and preparation.status = 'completed'
         and preparation.normalization_version = 'sgk-ai-prep-v1'
         and preparation.source_revision = file.ai_source_revision
       for share of edition, file, ingestion, preparation
    ) then
      raise exception 'textbook_system_source_classification_scope_invalid';
    end if;
    new.classification_hash := pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(pg_catalog.jsonb_build_object(
        'version', 1,
        'editionId', new.edition_id,
        'fileId', new.file_id,
        'ingestionRunId', new.ingestion_run_id,
        'sourceFingerprint', new.source_fingerprint,
        'sourceKind', new.source_kind,
        'reasonCode', new.reason_code,
        'classificationVersion', new.classification_version
      )::text, 'utf8'), 'sha256'), 'hex');
    return new;
  end if;

  if tg_table_name = 'textbook_system_lesson_certifications' then
    if tg_op = 'DELETE' then
      raise exception 'textbook_system_certification_immutable';
    end if;

    select lesson.lesson_title, lesson.chapter_title, lesson.lesson_code,
           lesson.page_start, lesson.page_end, file.page_count,
           preparation.source_fingerprint
      into current_chunk
      from public.textbook_editions edition
      join public.textbook_lessons lesson
        on lesson.id = new.lesson_id and lesson.edition_id = edition.id
      join public.textbook_files file
        on file.id = new.file_id and file.edition_id = edition.id
      join public.textbook_ingestion_runs ingestion
        on ingestion.id = new.ingestion_run_id and ingestion.file_id = file.id
      join public.textbook_ai_preparation_runs preparation
        on preparation.id = new.preparation_run_id
       and preparation.edition_id = edition.id
       and preparation.file_id = file.id
       and preparation.ingestion_run_id = ingestion.id
     where edition.id = new.edition_id
       and edition.rights_status = 'licensed'::public.textbook_rights_status
       and edition.active_ingestion_run_id = ingestion.id
       and file.current_ingestion_run_id = ingestion.id
       and ingestion.status = 'completed'::public.textbook_ingestion_status
       and preparation.status = 'completed'
       and preparation.normalization_version = 'sgk-ai-prep-v1'
       and preparation.source_revision = file.ai_source_revision
     for share of edition, lesson, file, ingestion, preparation;
    if not found then
      raise exception 'textbook_system_certification_scope_invalid';
    end if;
    if current_chunk.source_fingerprint is distinct from new.source_fingerprint then
      raise exception 'textbook_system_certification_source_fingerprint_invalid';
    end if;
    if not private.textbook_system_certification_source_is_current(
      new.edition_id, new.lesson_id, new.file_id, new.ingestion_run_id,
      new.preparation_run_id, new.source_fingerprint, new.certification_version
    ) then
      raise exception 'textbook_system_certification_source_classification_invalid';
    end if;
    if (new.lesson_title, new.chapter_title, new.lesson_code, new.page_start, new.page_end)
      is distinct from
       (current_chunk.lesson_title, current_chunk.chapter_title, current_chunk.lesson_code,
        current_chunk.page_start, current_chunk.page_end)
      or current_chunk.page_start is null or current_chunk.page_end is null
      or current_chunk.page_start < 1 or current_chunk.page_end < current_chunk.page_start
      or current_chunk.page_count is null or current_chunk.page_end > current_chunk.page_count then
      raise exception 'textbook_system_certification_lesson_snapshot_invalid';
    end if;

    if tg_op = 'INSERT' then
      if new.status <> 'draft' or new.certification_hash is not null
        or new.certified_at is not null or new.error_code is not null then
        raise exception 'textbook_system_certification_initial_state_invalid';
      end if;
      return new;
    end if;

    if old.status in ('certified','failed') then
      if new is distinct from old then raise exception 'textbook_system_certification_immutable'; end if;
      return new;
    end if;
    if (new.id, new.edition_id, new.lesson_id, new.file_id, new.ingestion_run_id,
        new.preparation_run_id, new.lesson_title, new.chapter_title, new.lesson_code,
        new.page_start, new.page_end, new.certification_version, new.source_fingerprint,
        new.created_at)
      is distinct from
       (old.id, old.edition_id, old.lesson_id, old.file_id, old.ingestion_run_id,
        old.preparation_run_id, old.lesson_title, old.chapter_title, old.lesson_code,
        old.page_start, old.page_end, old.certification_version, old.source_fingerprint,
        old.created_at) then
      raise exception 'textbook_system_certification_identity_immutable';
    end if;
    if new.status = 'failed' then
      if new.error_code is null then raise exception 'textbook_system_certification_failure_code_required'; end if;
      new.certification_hash := null;
      new.certified_at := null;
      return new;
    end if;
    if new.status = 'draft' then
      if new.certification_hash is not null or new.certified_at is not null or new.error_code is not null then
        raise exception 'textbook_system_certification_draft_state_invalid';
      end if;
      return new;
    end if;
    if new.status <> 'certified' or old.status <> 'draft' then
      raise exception 'textbook_system_certification_transition_invalid';
    end if;

    select count(*)::integer into mapped_page_count
      from public.textbook_system_certification_pages mapped
     where mapped.certification_id = new.id;
    select count(*)::integer into source_page_count
      from public.textbook_pages page
     where page.edition_id = new.edition_id
       and page.file_id = new.file_id
       and page.ingestion_run_id = new.ingestion_run_id
       and page.pdf_page_number between new.page_start and new.page_end;
    if mapped_page_count <> new.page_end - new.page_start + 1
      or source_page_count <> new.page_end - new.page_start + 1
      or exists (
        select 1
          from public.textbook_pages page
         where page.edition_id = new.edition_id
           and page.file_id = new.file_id
           and page.ingestion_run_id = new.ingestion_run_id
           and page.pdf_page_number between new.page_start and new.page_end
           and not exists (
             select 1 from public.textbook_system_certification_pages mapped
              where mapped.certification_id = new.id
                and mapped.page_id = page.id
                and mapped.page_number = page.pdf_page_number
                and mapped.source_content_sha256 = page.content_hash
                and mapped.render_image_sha256 is not distinct from page.rendered_image_sha256
           )
      ) then
      raise exception 'textbook_system_certification_pages_incomplete';
    end if;

    if not exists (
      select 1 from public.textbook_system_certification_chunks mapped
       where mapped.certification_id = new.id and mapped.capability = 'text'
    ) then
      raise exception 'textbook_system_certification_text_chunk_required';
    end if;
    if exists (
      select 1
        from public.textbook_system_certification_chunks mapped
        join public.textbook_ai_prepared_chunks chunk on chunk.id = mapped.prepared_chunk_id
        join public.textbook_pages page on page.id = mapped.source_page_id
       where mapped.certification_id = new.id
         and (
           chunk.preparation_run_id <> new.preparation_run_id
           or chunk.source_page_id <> mapped.source_page_id
           or chunk.pdf_page_number not between new.page_start and new.page_end
           or chunk.source_page_content_hash <> mapped.source_page_content_hash
           or page.content_hash <> mapped.source_page_content_hash
           or chunk.content_hash <> mapped.content_hash
           or chunk.content_hash <> mapped.canonical_content_hash
           or chunk.source_char_start <> mapped.source_char_start
           or chunk.source_char_end <> mapped.source_char_end
           or chunk.quality_status <> mapped.quality_status
           or chunk.quality_reasons is distinct from mapped.quality_reasons
           or not chunk.retrieval_eligible
           or chunk.duplicate_of_chunk_index is not null
           or exists (
             select 1 from unnest(chunk.quality_reasons) reason
              where reason not in (
                'formula_source_unreviewed','visual_source_unreviewed','soft_hyphen_removed',
                'invisible_characters_removed','control_characters_removed'
              )
           )
         )
    ) then
      raise exception 'textbook_system_certification_chunk_source_invalid';
    end if;
    if exists (
      select 1
        from public.textbook_system_certification_chunks mapped_chunk
       where mapped_chunk.certification_id = new.id
         and mapped_chunk.capability <> 'text'
         and not exists (
           select 1
             from public.textbook_system_certification_assets mapped_asset
            where mapped_asset.certification_id = mapped_chunk.certification_id
              and mapped_asset.source_page_id = mapped_chunk.source_page_id
              and mapped_asset.capability = mapped_chunk.capability
              and (
                (mapped_chunk.capability = 'formula' and mapped_asset.evidence_kind = 'formula')
                or (mapped_chunk.capability = 'table' and mapped_asset.evidence_kind = 'table')
                or (mapped_chunk.capability = 'visual'
                  and mapped_asset.evidence_kind in ('image','diagram','callout'))
              )
         )
    ) then
      raise exception 'textbook_system_certification_non_text_machine_evidence_required';
    end if;
    if exists (
      select 1
        from public.textbook_system_certification_pages mapped_page
        cross join lateral unnest(mapped_page.capabilities) page_capability
       where mapped_page.certification_id = new.id
         and page_capability <> 'text'
         and not exists (
           select 1
             from public.textbook_system_certification_assets mapped_asset
            where mapped_asset.certification_id = mapped_page.certification_id
              and mapped_asset.source_page_id = mapped_page.page_id
              and mapped_asset.capability = page_capability
              and (
                (page_capability = 'formula' and mapped_asset.evidence_kind = 'formula')
                or (page_capability = 'table' and mapped_asset.evidence_kind = 'table')
                or (page_capability = 'visual'
                  and mapped_asset.evidence_kind in ('image','diagram','callout'))
              )
         )
    ) then
      raise exception 'textbook_system_certification_page_non_text_machine_evidence_required';
    end if;

    if exists (
      select 1
        from public.textbook_system_certification_assets mapped
        join public.textbook_machine_visual_validations validation
          on validation.id = mapped.machine_validation_id
        join public.textbook_pages page on page.id = mapped.source_page_id
       where mapped.certification_id = new.id
         and (
           validation.page_id <> mapped.source_page_id
           or validation.status <> 'verified'
           or validation.source_page_content_hash <> page.content_hash
           or validation.source_rendered_image_sha256 <> page.rendered_image_sha256
           or mapped.source_page_content_hash <> page.content_hash
           or mapped.source_rendered_image_sha256 <> page.rendered_image_sha256
           or mapped.validation_hash <> validation.validation_hash
           or validation.assets -> mapped.validation_asset_index ->> 'assetType' <> mapped.evidence_kind
           or validation.assets -> mapped.validation_asset_index ->> 'text' <> mapped.source_text
           or validation.assets -> mapped.validation_asset_index -> 'bbox' <> mapped.bbox
           or validation.assets -> mapped.validation_asset_index -> 'modelHashes' <> mapped.model_hashes
           or validation.assets -> mapped.validation_asset_index ->> 'contentHash' <> mapped.asset_content_hash
         )
    ) then
      raise exception 'textbook_system_certification_asset_source_invalid';
    end if;

    select coalesce(pg_catalog.array_agg(distinct evidence.capability order by evidence.capability), '{}'::text[])
      into expected_capabilities
      from (
        select mapped.capability
          from public.textbook_system_certification_chunks mapped
         where mapped.certification_id = new.id
        union all
        select mapped.capability
          from public.textbook_system_certification_assets mapped
         where mapped.certification_id = new.id
      ) evidence;
    if new.capabilities is distinct from expected_capabilities then
      raise exception 'textbook_system_certification_capabilities_invalid';
    end if;

    select coalesce(pg_catalog.jsonb_agg(
      pg_catalog.to_jsonb(mapped) - 'certification_id'
      order by mapped.page_number, mapped.page_id
    ), '[]'::jsonb) into page_snapshot
      from public.textbook_system_certification_pages mapped
     where mapped.certification_id = new.id;
    select coalesce(pg_catalog.jsonb_agg(
      pg_catalog.to_jsonb(mapped) - 'certification_id'
      order by mapped.source_page_id, mapped.prepared_chunk_id
    ), '[]'::jsonb) into chunk_snapshot
      from public.textbook_system_certification_chunks mapped
     where mapped.certification_id = new.id;
    select coalesce(pg_catalog.jsonb_agg(
      pg_catalog.to_jsonb(mapped) - 'certification_id'
      order by mapped.source_page_id, mapped.machine_validation_id, mapped.validation_asset_index
    ), '[]'::jsonb) into asset_snapshot
      from public.textbook_system_certification_assets mapped
     where mapped.certification_id = new.id;
    new.certification_hash := pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(pg_catalog.jsonb_build_object(
        'version', 1,
        'id', new.id,
        'editionId', new.edition_id,
        'lessonId', new.lesson_id,
        'fileId', new.file_id,
        'ingestionRunId', new.ingestion_run_id,
        'preparationRunId', new.preparation_run_id,
        'lessonTitle', new.lesson_title,
        'chapterTitle', new.chapter_title,
        'lessonCode', new.lesson_code,
        'pageStart', new.page_start,
        'pageEnd', new.page_end,
        'certificationVersion', new.certification_version,
        'sourceFingerprint', new.source_fingerprint,
        'capabilities', new.capabilities,
        'qualityReport', new.quality_report,
        'pages', page_snapshot,
        'chunks', chunk_snapshot,
        'assets', asset_snapshot
      )::text, 'utf8'), 'sha256'), 'hex');
    new.certified_at := pg_catalog.statement_timestamp();
    new.error_code := null;
    return new;
  end if;

  if tg_table_name in (
    'textbook_system_certification_pages',
    'textbook_system_certification_chunks',
    'textbook_system_certification_assets'
  ) then
    if tg_op = 'UPDATE' and new.certification_id is distinct from old.certification_id then
      raise exception 'textbook_system_certification_mapping_identity_immutable';
    end if;
    select * into certification
      from public.textbook_system_lesson_certifications header
     where header.id = case when tg_op = 'DELETE' then old.certification_id else new.certification_id end
     for update;
    if not found or certification.status <> 'draft' then
      raise exception 'textbook_system_certification_mapping_locked';
    end if;
    if tg_op = 'DELETE' then return old; end if;
  end if;

  if tg_table_name = 'textbook_system_certification_pages' then
    if tg_op = 'UPDATE' and new.page_id is distinct from old.page_id then
      raise exception 'textbook_system_certification_mapping_identity_immutable';
    end if;
    select page.pdf_page_number, page.content_hash, page.rendered_image_sha256
      into current_page
      from public.textbook_pages page
     where page.id = new.page_id
       and page.edition_id = certification.edition_id
       and page.file_id = certification.file_id
       and page.ingestion_run_id = certification.ingestion_run_id
       and page.pdf_page_number between certification.page_start and certification.page_end
     for share;
    if not found
      or new.page_number is distinct from current_page.pdf_page_number
      or new.source_content_sha256 is distinct from current_page.content_hash
      or new.render_image_sha256 is distinct from current_page.rendered_image_sha256 then
      raise exception 'textbook_system_certification_page_source_invalid';
    end if;
    if new.capabilities is distinct from (
      select coalesce(pg_catalog.array_agg(distinct capability order by capability), '{}'::text[])
        from unnest(new.capabilities) capability
    ) then
      raise exception 'textbook_system_certification_page_capabilities_invalid';
    end if;
    new.page_validation_hash := pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(pg_catalog.jsonb_build_object(
        'version', 1, 'certificationId', new.certification_id, 'pageId', new.page_id,
        'pageNumber', new.page_number, 'sourceContentSha256', new.source_content_sha256,
        'renderImageSha256', new.render_image_sha256, 'textQuality', new.text_quality,
        'ocrEngine', new.ocr_engine, 'ocrModelSha256', new.ocr_model_sha256,
        'capabilities', new.capabilities, 'validationVersion', new.validation_version
      )::text, 'utf8'), 'sha256'), 'hex');
    return new;
  end if;

  if tg_table_name = 'textbook_system_certification_chunks' then
    if tg_op = 'UPDATE' and new.prepared_chunk_id is distinct from old.prepared_chunk_id then
      raise exception 'textbook_system_certification_mapping_identity_immutable';
    end if;
    select chunk.preparation_run_id, chunk.source_page_id, chunk.source_page_content_hash,
           chunk.pdf_page_number, chunk.source_char_start, chunk.source_char_end,
           chunk.content_hash, chunk.quality_status, chunk.quality_reasons,
           chunk.retrieval_eligible, chunk.duplicate_of_chunk_index, page.content_hash as page_hash
      into current_chunk
      from public.textbook_ai_prepared_chunks chunk
      join public.textbook_pages page on page.id = chunk.source_page_id
     where chunk.id = new.prepared_chunk_id
       and chunk.preparation_run_id = certification.preparation_run_id
       and chunk.source_page_id = new.source_page_id
       and chunk.pdf_page_number between certification.page_start and certification.page_end
       and page.edition_id = certification.edition_id
       and page.file_id = certification.file_id
       and page.ingestion_run_id = certification.ingestion_run_id
       and exists (
         select 1 from public.textbook_system_certification_pages mapped_page
          where mapped_page.certification_id = certification.id
            and mapped_page.page_id = page.id
            and mapped_page.source_content_sha256 = page.content_hash
       )
     for share of chunk, page;
    if not found then raise exception 'textbook_system_certification_chunk_scope_invalid'; end if;
    if not current_chunk.retrieval_eligible
      or current_chunk.duplicate_of_chunk_index is not null
      or exists (
        select 1 from unnest(current_chunk.quality_reasons) reason
         where reason not in (
           'formula_source_unreviewed','visual_source_unreviewed','soft_hyphen_removed',
           'invisible_characters_removed','control_characters_removed'
         )
      ) then
      raise exception 'textbook_system_certification_chunk_untrusted';
    end if;
    if new.source_page_content_hash is distinct from current_chunk.source_page_content_hash
      or new.source_page_content_hash is distinct from current_chunk.page_hash
      or new.source_char_start is distinct from current_chunk.source_char_start
      or new.source_char_end is distinct from current_chunk.source_char_end
      or new.content_hash is distinct from current_chunk.content_hash
      or new.canonical_content_hash is distinct from current_chunk.content_hash
      or new.quality_status is distinct from current_chunk.quality_status
      or new.quality_reasons is distinct from current_chunk.quality_reasons then
      raise exception 'textbook_system_certification_chunk_source_invalid';
    end if;
    new.chunk_validation_hash := pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(pg_catalog.jsonb_build_object(
        'version', 1, 'certificationId', new.certification_id,
        'preparedChunkId', new.prepared_chunk_id, 'sourcePageId', new.source_page_id,
        'sourcePageContentHash', new.source_page_content_hash, 'evidenceKind', new.evidence_kind,
        'sourceCharStart', new.source_char_start, 'sourceCharEnd', new.source_char_end,
        'contentHash', new.content_hash, 'qualityStatus', new.quality_status,
        'qualityReasons', new.quality_reasons, 'capability', new.capability,
        'canonicalContentHash', new.canonical_content_hash,
        'validationVersion', new.validation_version
      )::text, 'utf8'), 'sha256'), 'hex');
    return new;
  end if;

  if tg_table_name = 'textbook_system_certification_assets' then
    if tg_op = 'UPDATE' and (
      new.machine_validation_id is distinct from old.machine_validation_id
      or new.validation_asset_index is distinct from old.validation_asset_index
    ) then
      raise exception 'textbook_system_certification_mapping_identity_immutable';
    end if;
    select validation.*, page.content_hash as current_page_hash,
           page.rendered_image_sha256 as current_image_hash
      into current_validation
      from public.textbook_machine_visual_validations validation
      join public.textbook_pages page on page.id = validation.page_id
     where validation.id = new.machine_validation_id
       and validation.page_id = new.source_page_id
       and validation.status = 'verified'
       and page.edition_id = certification.edition_id
       and page.file_id = certification.file_id
       and page.ingestion_run_id = certification.ingestion_run_id
       and page.pdf_page_number between certification.page_start and certification.page_end
       and exists (
         select 1 from public.textbook_system_certification_pages mapped_page
          where mapped_page.certification_id = certification.id
            and mapped_page.page_id = page.id
            and mapped_page.source_content_sha256 = page.content_hash
            and mapped_page.render_image_sha256 = page.rendered_image_sha256
       )
     for share of validation, page;
    if not found then raise exception 'textbook_system_certification_asset_source_invalid'; end if;
    expected_validation_hash := pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(pg_catalog.jsonb_build_object(
        'version', 1,
        'pageId', current_validation.page_id,
        'validationVersion', current_validation.validation_version,
        'sourcePageContentHash', current_validation.source_page_content_hash,
        'sourceRenderedImageSha256', current_validation.source_rendered_image_sha256,
        'status', current_validation.status,
        'assets', current_validation.assets
      )::text, 'utf8'), 'sha256'), 'hex');
    if new.validation_hash is distinct from current_validation.validation_hash
      or current_validation.validation_hash is distinct from expected_validation_hash then
      raise exception 'textbook_system_certification_asset_validation_invalid';
    end if;
    machine_asset := current_validation.assets -> new.validation_asset_index;
    if jsonb_typeof(machine_asset) <> 'object'
      or new.source_page_content_hash is distinct from current_validation.current_page_hash
      or new.source_page_content_hash is distinct from current_validation.source_page_content_hash
      or new.source_rendered_image_sha256 is distinct from current_validation.current_image_hash
      or new.source_rendered_image_sha256 is distinct from current_validation.source_rendered_image_sha256
      or new.evidence_kind is distinct from machine_asset ->> 'assetType'
      or new.source_text is distinct from machine_asset ->> 'text'
      or new.bbox is distinct from machine_asset -> 'bbox'
      or new.confidence is distinct from (machine_asset ->> 'confidence')::numeric
      or new.model_hashes is distinct from machine_asset -> 'modelHashes'
      or new.asset_content_hash is distinct from machine_asset ->> 'contentHash'
      or jsonb_typeof(new.model_hashes) <> 'object'
      or new.model_hashes = '{}'::jsonb
      or exists (
        select 1 from jsonb_each_text(new.model_hashes) model
         where model.value !~ '^[a-f0-9]{64}$'
      ) then
      raise exception 'textbook_system_certification_asset_source_invalid';
    end if;
    if new.source_asset_id is not null then
      select asset.page_id, asset.asset_type, asset.content_hash into current_asset
        from public.textbook_assets asset where asset.id = new.source_asset_id for share;
      if not found or current_asset.page_id <> new.source_page_id
        or current_asset.asset_type <> new.evidence_kind
        or current_asset.content_hash <> new.asset_content_hash then
        raise exception 'textbook_system_certification_asset_source_invalid';
      end if;
    end if;
    new.asset_validation_hash := pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(pg_catalog.jsonb_build_object(
        'version', 1, 'certificationId', new.certification_id,
        'sourcePageId', new.source_page_id, 'sourceAssetId', new.source_asset_id,
        'machineValidationId', new.machine_validation_id,
        'validationAssetIndex', new.validation_asset_index,
        'evidenceKind', new.evidence_kind,
        'sourcePageContentHash', new.source_page_content_hash,
        'sourceRenderedImageSha256', new.source_rendered_image_sha256,
        'sourceText', new.source_text, 'bbox', new.bbox, 'confidence', new.confidence,
        'modelHashes', new.model_hashes, 'assetContentHash', new.asset_content_hash,
        'capability', new.capability, 'validationVersion', new.validation_version,
        'validationHash', new.validation_hash
      )::text, 'utf8'), 'sha256'), 'hex');
    return new;
  end if;

  if tg_table_name = 'textbook_system_certification_jobs' then
    if tg_op = 'DELETE' then raise exception 'textbook_system_certification_job_immutable'; end if;
    select header.edition_id, header.lesson_id, header.certification_version
      into certification
      from public.textbook_system_lesson_certifications header
     where header.id = new.certification_id for update;
    if not found
      or new.payload - array['certificationJobId','editionId','lessonId','certificationVersion']::text[] <> '{}'::jsonb
      or new.payload ->> 'certificationJobId' is distinct from new.id::text
      or new.payload ->> 'editionId' is distinct from certification.edition_id::text
      or new.payload ->> 'lessonId' is distinct from certification.lesson_id::text
      or new.payload ->> 'certificationVersion' is distinct from certification.certification_version then
      raise exception 'textbook_system_certification_job_payload_invalid';
    end if;
    if tg_op = 'INSERT' then
      if new.status <> 'pending' or new.attempt_count <> 0
        or new.lease_token is not null or new.lease_expires_at is not null
        or new.heartbeat_at is not null
        or new.dispatched_at is not null or new.started_at is not null
        or new.completed_at is not null or new.error_code is not null then
        raise exception 'textbook_system_certification_job_initial_state_invalid';
      end if;
      return new;
    end if;
    if (new.id, new.certification_id, new.job_id, new.payload, new.created_at)
      is distinct from (old.id, old.certification_id, old.job_id, old.payload, old.created_at) then
      raise exception 'textbook_system_certification_job_identity_immutable';
    end if;
    if old.status in ('completed','failed') then
      if new is distinct from old then raise exception 'textbook_system_certification_job_terminal_immutable'; end if;
      return new;
    end if;
    if (old.status = 'pending' and new.status = 'dispatching'
        and new.attempt_count <> old.attempt_count + 1)
      or (not (old.status = 'pending' and new.status = 'dispatching')
        and new.attempt_count <> old.attempt_count) then
      raise exception 'textbook_system_certification_job_attempt_counter_invalid';
    end if;
    if new.status is distinct from old.status and not (
      (old.status = 'pending' and new.status in ('dispatching','failed'))
      or (old.status = 'dispatching' and new.status in ('pending','dispatched','failed'))
      or (old.status = 'dispatched' and new.status in ('processing','pending','failed'))
      or (old.status = 'processing' and new.status in ('pending','completed','failed'))
    ) then
      raise exception 'textbook_system_certification_job_transition_invalid';
    end if;
    if new.status in ('dispatching','processing') then
      if new.lease_token is null or new.lease_expires_at is null
        or new.lease_expires_at <= pg_catalog.clock_timestamp()
        or (old.status = new.status and new.lease_token is distinct from old.lease_token) then
        raise exception 'textbook_system_certification_job_lease_invalid';
      end if;
    elsif new.lease_token is not null or new.lease_expires_at is not null then
      raise exception 'textbook_system_certification_job_lease_clear_required';
    end if;
    if new.status = 'processing' and old.status <> 'processing' then
      new.started_at := coalesce(old.started_at, pg_catalog.clock_timestamp());
    end if;

    if new.status = 'pending' then
      if new.heartbeat_at is not null or new.dispatched_at is not null
        or new.started_at is not null or new.completed_at is not null
        or new.error_code is not null then
        if old.status = 'pending' then
          raise exception 'textbook_system_certification_job_lifecycle_invalid';
        end if;
        raise exception 'textbook_system_certification_job_retry_state_invalid';
      end if;
      if old.status <> 'pending' and new.next_attempt_at <= pg_catalog.clock_timestamp() then
        raise exception 'textbook_system_certification_job_retry_state_invalid';
      end if;
    elsif new.status = 'dispatching' then
      if new.dispatched_at is not null or new.started_at is not null
        or new.completed_at is not null or new.error_code is not null then
        raise exception 'textbook_system_certification_job_lifecycle_invalid';
      end if;
    elsif new.status = 'dispatched' then
      if new.dispatched_at is null or new.heartbeat_at is not null
        or new.started_at is not null or new.completed_at is not null
        or new.error_code is not null then
        raise exception 'textbook_system_certification_job_lifecycle_invalid';
      end if;
    elsif new.status = 'processing' then
      if new.dispatched_at is null or new.started_at is null
        or new.completed_at is not null or new.error_code is not null
        or new.started_at < new.dispatched_at then
        raise exception 'textbook_system_certification_job_lifecycle_invalid';
      end if;
    elsif new.status = 'completed' then
      if new.dispatched_at is null or new.started_at is null or new.completed_at is null
        or new.heartbeat_at is not null or new.error_code is not null
        or new.started_at < new.dispatched_at or new.completed_at < new.started_at then
        raise exception 'textbook_system_certification_job_completion_invalid';
      end if;
    elsif new.status = 'failed' then
      if new.error_code is null then
        raise exception 'textbook_system_certification_job_failure_code_required';
      end if;
      new.completed_at := coalesce(new.completed_at, pg_catalog.clock_timestamp());
      if new.heartbeat_at is not null
        or (new.started_at is not null and new.dispatched_at is null)
        or (new.dispatched_at is not null and new.completed_at < new.dispatched_at)
        or (new.started_at is not null and new.completed_at < new.started_at) then
        raise exception 'textbook_system_certification_job_lifecycle_invalid';
      end if;
    end if;
    new.updated_at := pg_catalog.clock_timestamp();
    return new;
  end if;

  raise exception 'textbook_system_certification_trigger_table_invalid';
end;
$$;

revoke all on function private.enforce_textbook_system_certification()
from public, anon, authenticated, service_role;

create trigger z_textbook_system_source_classifications_integrity
  before insert or update or delete on public.textbook_system_source_classifications
  for each row execute function private.enforce_textbook_system_certification();
create trigger z_textbook_system_lesson_certifications_integrity
  before insert or update or delete on public.textbook_system_lesson_certifications
  for each row execute function private.enforce_textbook_system_certification();
create trigger z_textbook_system_certification_pages_integrity
  before insert or update or delete on public.textbook_system_certification_pages
  for each row execute function private.enforce_textbook_system_certification();
create trigger z_textbook_system_certification_chunks_integrity
  before insert or update or delete on public.textbook_system_certification_chunks
  for each row execute function private.enforce_textbook_system_certification();
create trigger z_textbook_system_certification_assets_integrity
  before insert or update or delete on public.textbook_system_certification_assets
  for each row execute function private.enforce_textbook_system_certification();
create trigger z_textbook_system_certification_jobs_integrity
  before insert or update or delete on public.textbook_system_certification_jobs
  for each row execute function private.enforce_textbook_system_certification();

alter table public.textbook_system_source_classifications enable row level security;
alter table public.textbook_system_source_classifications force row level security;
alter table public.textbook_system_lesson_certifications enable row level security;
alter table public.textbook_system_lesson_certifications force row level security;
alter table public.textbook_system_certification_pages enable row level security;
alter table public.textbook_system_certification_pages force row level security;
alter table public.textbook_system_certification_chunks enable row level security;
alter table public.textbook_system_certification_chunks force row level security;
alter table public.textbook_system_certification_assets enable row level security;
alter table public.textbook_system_certification_assets force row level security;
alter table public.textbook_system_certification_jobs enable row level security;
alter table public.textbook_system_certification_jobs force row level security;

revoke all on public.textbook_system_source_classifications,
  public.textbook_system_lesson_certifications,
  public.textbook_system_certification_pages,
  public.textbook_system_certification_chunks,
  public.textbook_system_certification_assets,
  public.textbook_system_certification_jobs
from public, anon, authenticated, service_role;

grant select, insert on public.textbook_system_source_classifications to service_role;
grant select, insert, update on public.textbook_system_lesson_certifications to service_role;
grant select, insert, update, delete on public.textbook_system_certification_pages,
  public.textbook_system_certification_chunks,
  public.textbook_system_certification_assets
to service_role;
grant select, insert, update on public.textbook_system_certification_jobs to service_role;

notify pgrst, 'reload schema';
