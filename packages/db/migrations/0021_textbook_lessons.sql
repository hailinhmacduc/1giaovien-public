-- Lightweight "Bài" catalog for the wizard's "Chọn bài" picker (Pha 2).
-- Additive. Decoupled from the heavy reviewed `textbook_units` tree: this table
-- only stores the flat lesson list a teacher picks from, extracted by an LLM
-- from the ingested SGK OCR text (table-of-contents / mục lục page).
--
-- Read is public (lesson names are non-sensitive reference data, like
-- curriculum_outcomes); writes go through the service-role client only (RLS is
-- enabled with a read-only policy, so anon/authenticated can read but not write).

create table textbook_lessons (
  id uuid primary key default gen_random_uuid(),
  edition_id uuid not null references textbook_editions(id) on delete cascade,
  chapter_title text check (chapter_title is null or char_length(chapter_title) <= 500),
  lesson_code text check (lesson_code is null or char_length(lesson_code) <= 40),
  lesson_title text not null check (char_length(trim(lesson_title)) between 1 and 500),
  page_start int check (page_start is null or page_start >= 0),
  sort_order int not null default 0,
  source text not null default 'ai_toc' check (source in ('ai_toc', 'manual')),
  created_at timestamptz not null default now()
);
create index textbook_lessons_edition_idx on textbook_lessons (edition_id, sort_order);

alter table textbook_lessons enable row level security;

-- Public read (reference data). No write policy → only the service-role client
-- (which bypasses RLS) may insert/update/delete.
create policy textbook_lesson_read on textbook_lessons for select using (true);
