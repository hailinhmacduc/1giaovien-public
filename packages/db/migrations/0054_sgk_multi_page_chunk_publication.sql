-- Reviewed lesson chunks may legitimately span multiple physical pages. Keep
-- one representative source_page_id for the existing retrieval contract, but
-- require every immutable provenance locator to resolve to an attested page in
-- the same lesson package before the mapping can be inserted.

create or replace function private.enforce_textbook_lesson_publication_chunk()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  publication record;
  current_chunk record;
  locator jsonb;
  locator_page_id uuid;
  source_page uuid;
  locator_count integer;
  distinct_locator_count integer;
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
    or jsonb_array_length(current_chunk.source_provenance) = 0 then
    raise exception 'textbook_lesson_publication_chunk_provenance_invalid';
  end if;

  select count(*)::integer, count(distinct value)::integer
    into locator_count, distinct_locator_count
    from jsonb_array_elements(current_chunk.source_provenance);
  if locator_count <> distinct_locator_count then
    raise exception 'textbook_lesson_publication_chunk_provenance_invalid';
  end if;

  for locator in select value from jsonb_array_elements(current_chunk.source_provenance)
  loop
    if jsonb_typeof(locator) <> 'object'
      or jsonb_typeof(locator -> 'pageId') <> 'string'
      or jsonb_typeof(locator -> 'pdfPageNumber') <> 'number'
      or jsonb_typeof(locator -> 'pageContentHash') <> 'string' then
      raise exception 'textbook_lesson_publication_chunk_provenance_invalid';
    end if;
    begin
      locator_page_id := (locator ->> 'pageId')::uuid;
    exception when others then
      raise exception 'textbook_lesson_publication_chunk_provenance_invalid';
    end;
    if not exists (
      select 1
        from public.textbook_lesson_publication_pages mapped
        join public.textbook_pages page on page.id = mapped.page_id
       where mapped.publication_id = new.publication_id
         and mapped.page_id = locator_page_id
         and page.edition_id = publication.edition_id
         and page.file_id = publication.file_id
         and page.ingestion_run_id = publication.ingestion_run_id
         and page.pdf_page_number between publication.page_start and publication.page_end
         and page.pdf_page_number::text = locator ->> 'pdfPageNumber'
         and page.content_hash = locator ->> 'pageContentHash'
         and mapped.page_content_hash = page.content_hash
    ) then
      raise exception 'textbook_lesson_publication_chunk_page_unmapped';
    end if;
    if source_page is null then source_page := locator_page_id; end if;
  end loop;

  new.source_page_id := source_page;
  new.chunk_content_hash := current_chunk.content_hash;
  return new;
end;
$$;
revoke all on function private.enforce_textbook_lesson_publication_chunk()
from public, anon, authenticated, service_role;

notify pgrst, 'reload schema';
