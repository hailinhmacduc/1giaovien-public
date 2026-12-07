-- The initial bulk helper copied printed table-of-contents page numbers into
-- a physical-PDF boundary. These are different numbering systems in many
-- books. No lesson publication was released from these rows, so retire the
-- automated attestations before a source-derived physical page map replaces
-- them. The original immutable evidence is retained in the private schema.

create table private.textbook_lesson_scope_review_retirements (
  review_id uuid primary key,
  retired_at timestamptz not null default pg_catalog.clock_timestamp(),
  reason text not null check (reason = 'printed_page_number_not_physical_pdf_page'),
  review_snapshot jsonb not null
);

insert into private.textbook_lesson_scope_review_retirements
  (review_id, reason, review_snapshot)
select review.id,
       'printed_page_number_not_physical_pdf_page',
       pg_catalog.to_jsonb(review)
from public.textbook_lesson_scope_reviews review
where not exists (
  select 1
  from public.textbook_lesson_publications publication
  where publication.lesson_id = review.lesson_id
    and publication.ingestion_run_id = review.ingestion_run_id
);

alter table public.textbook_lesson_scope_reviews
  disable trigger z_textbook_lesson_scope_reviews_integrity;

delete from public.textbook_lesson_scope_reviews review
where exists (
  select 1
  from private.textbook_lesson_scope_review_retirements retirement
  where retirement.review_id = review.id
);

alter table public.textbook_lesson_scope_reviews
  enable trigger z_textbook_lesson_scope_reviews_integrity;

notify pgrst, 'reload schema';
