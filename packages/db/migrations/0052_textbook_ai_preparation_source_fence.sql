-- Bind AI-preparation identity to every mutable page/quality input and make
-- non-usable text debt explicitly retrieval-ineligible.

create or replace function private.textbook_ai_preparation_source_fingerprint(
  target_file_id uuid,
  target_ingestion_run_id uuid
) returns text
language sql
stable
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

revoke all on function private.textbook_ai_preparation_source_fingerprint(uuid, uuid)
from public, anon, authenticated, service_role;
grant execute on function private.textbook_ai_preparation_source_fingerprint(uuid, uuid)
to service_role;

alter table public.textbook_ai_prepared_chunks
  drop constraint textbook_ai_prepared_chunks_check1;

-- Rows produced before this migration could carry newly classified text debt
-- while still being retrieval-eligible. Reconcile that derived flag before
-- installing the stricter constraint. The table's normal immutability trigger
-- remains authoritative outside this bounded migration transaction.
alter table public.textbook_ai_prepared_chunks
  disable trigger z_textbook_ai_prepared_chunks_integrity;

update public.textbook_ai_prepared_chunks
set retrieval_eligible = (
  duplicate_of_chunk_index is null
  and not (quality_reasons && array['empty_text','very_short_text','replacement_character']::text[])
)
where retrieval_eligible is distinct from (
  duplicate_of_chunk_index is null
  and not (quality_reasons && array['empty_text','very_short_text','replacement_character']::text[])
);

alter table public.textbook_ai_prepared_chunks
  enable trigger z_textbook_ai_prepared_chunks_integrity;

alter table public.textbook_ai_prepared_chunks
  add constraint textbook_ai_prepared_chunks_retrieval_eligibility check (
    (
      retrieval_eligible
      and duplicate_of_chunk_index is null
      and not (quality_reasons && array['empty_text','very_short_text','replacement_character']::text[])
    )
    or (
      not retrieval_eligible
      and (
        duplicate_of_chunk_index is not null
        or quality_reasons && array['empty_text','very_short_text','replacement_character']::text[]
      )
    )
  );

alter table public.textbook_ai_preparation_runs force row level security;
alter table public.textbook_ai_prepared_chunks force row level security;
alter table public.textbook_ai_preparation_jobs force row level security;

notify pgrst, 'reload schema';
