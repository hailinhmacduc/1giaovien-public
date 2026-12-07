-- A selected SGK lesson may ground AI only when its catalog range is complete.
-- Existing imports remain valid but ineligible until a reviewer records page_end.
alter table public.textbook_lessons
  add column page_end int;

alter table public.textbook_lessons
  add constraint textbook_lessons_page_range_valid
  check (page_end is null or (page_start is not null and page_end >= page_start));

create index textbook_lessons_grounding_range_idx
  on public.textbook_lessons (edition_id, page_start, page_end)
  where page_start is not null and page_end is not null;
