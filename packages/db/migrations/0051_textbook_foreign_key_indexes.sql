-- Keep every textbook foreign key covered by a leading, plain index so
-- source-bound review/publication deletes and joins remain bounded.

create index textbook_ai_preparation_runs_file_idx
  on public.textbook_ai_preparation_runs (file_id);
create index textbook_ai_prepared_chunks_source_page_idx
  on public.textbook_ai_prepared_chunks (source_page_id);
create index textbook_assets_reviewer_user_fk_idx
  on public.textbook_assets (reviewed_by_user_id);
create index textbook_lesson_publication_chunks_source_page_idx
  on public.textbook_lesson_publication_chunks (source_page_id);
create index textbook_lesson_publications_edition_idx
  on public.textbook_lesson_publications (edition_id);
create index textbook_lesson_publications_file_idx
  on public.textbook_lesson_publications (file_id);
create index textbook_lesson_publications_run_idx
  on public.textbook_lesson_publications (ingestion_run_id);
create index textbook_lesson_publications_publisher_idx
  on public.textbook_lesson_publications (publisher_user_id);
create index textbook_lesson_scope_reviews_file_idx
  on public.textbook_lesson_scope_reviews (file_id);
create index textbook_lesson_scope_reviews_run_idx
  on public.textbook_lesson_scope_reviews (ingestion_run_id);
create index textbook_lesson_scope_reviews_reviewer_idx
  on public.textbook_lesson_scope_reviews (reviewed_by_user_id);
