-- The first physical-title calibration accepted token matches anywhere in an
-- OCR block. A title in instructions or an imprecisely extracted contents page
-- could therefore become a false source boundary. No lesson publication was
-- released from these rows. Preserve the immutable evidence privately, then
-- require the stricter beginning-of-page and unique-match calibration.

alter table private.textbook_lesson_scope_review_retirements
  drop constraint textbook_lesson_scope_review_retirements_reason_check;

alter table private.textbook_lesson_scope_review_retirements
  add constraint textbook_lesson_scope_review_retirements_reason_check
  check (reason in (
    'printed_page_number_not_physical_pdf_page',
    'physical_title_match_not_sufficiently_specific'
  ));

insert into private.textbook_lesson_scope_review_retirements
  (review_id, reason, review_snapshot)
select review.id,
       'physical_title_match_not_sufficiently_specific',
       pg_catalog.to_jsonb(review)
from public.textbook_lesson_scope_reviews review
where not exists (
  select 1
  from public.textbook_lesson_publications publication
  where publication.lesson_id = review.lesson_id
    and publication.ingestion_run_id = review.ingestion_run_id
)
on conflict (review_id) do nothing;

alter table public.textbook_lesson_scope_reviews
  disable trigger z_textbook_lesson_scope_reviews_integrity;

delete from public.textbook_lesson_scope_reviews review
where exists (
  select 1
  from private.textbook_lesson_scope_review_retirements retirement
  where retirement.review_id = review.id
    and retirement.reason = 'physical_title_match_not_sufficiently_specific'
);

alter table public.textbook_lesson_scope_reviews
  enable trigger z_textbook_lesson_scope_reviews_integrity;

notify pgrst, 'reload schema';
