-- Make v2 chunks reconstructible from immutable, code-point-addressed source
-- slices while retaining read compatibility for pre-release v1 rows.

create or replace function private.enforce_textbook_chunk_provenance()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  locator jsonb;
  locator_ordinality bigint;
  locator_page_id uuid;
  locator_page_number int;
  locator_block_index int;
  locator_section_id uuid;
  locator_char_start int;
  locator_char_end int;
  locator_separator text;
  page_number int;
  page_hash text;
  page_raw_text text;
  page_layout jsonb;
  source_text text;
  reconstructed text := '';
  minimum_page int;
  maximum_page int;
  previous_page_id uuid;
  previous_block_index int;
  previous_char_end int;
  strict_v2 boolean := new.chunking_version <> 'textbook-chunk-v1';
begin
  if not exists (
    select 1 from public.textbook_units lesson
     where lesson.id = new.unit_id
       and lesson.edition_id = new.edition_id
       and lesson.ingestion_run_id = new.ingestion_run_id
       and lesson.unit_type = 'lesson'
       and lesson.review_status = 'reviewed'
       and new.page_start >= lesson.page_start
       and new.page_end <= lesson.page_end
  ) then
    raise exception 'textbook_chunk_source_provenance_mismatch';
  end if;
  if jsonb_typeof(new.source_provenance) <> 'array'
    or jsonb_array_length(new.source_provenance) = 0 then
    raise exception 'textbook_chunk_source_provenance_mismatch';
  end if;
  if cardinality(new.section_ids) <> (
    select count(distinct section_id)::int from unnest(new.section_ids) section_id
  ) then
    raise exception 'textbook_chunk_source_provenance_mismatch';
  end if;
  if exists (
    select 1 from jsonb_array_elements(new.source_provenance) duplicate(value)
     group by duplicate.value having count(*) > 1
  ) then
    raise exception 'textbook_chunk_source_provenance_mismatch';
  end if;

  for locator, locator_ordinality in
    select item.value, item.ordinality
      from jsonb_array_elements(new.source_provenance) with ordinality item(value, ordinality)
     order by item.ordinality
  loop
    if jsonb_typeof(locator) <> 'object'
      or not (locator ?& array['pageId', 'pdfPageNumber', 'pageContentHash', 'blockIndex', 'sectionId'])
      or jsonb_typeof(locator -> 'pageId') <> 'string'
      or locator ->> 'pageId' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or jsonb_typeof(locator -> 'pdfPageNumber') <> 'number'
      or locator ->> 'pdfPageNumber' !~ '^[1-9][0-9]*$'
      or jsonb_typeof(locator -> 'pageContentHash') <> 'string'
      or char_length(locator ->> 'pageContentHash') = 0
      or coalesce(jsonb_typeof(locator -> 'blockIndex'), 'null') not in ('number', 'null')
      or (jsonb_typeof(locator -> 'blockIndex') = 'number' and locator ->> 'blockIndex' !~ '^(0|[1-9][0-9]*)$')
      or coalesce(jsonb_typeof(locator -> 'sectionId'), 'null') not in ('string', 'null')
      or (jsonb_typeof(locator -> 'sectionId') = 'string'
        and locator ->> 'sectionId' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
      raise exception 'textbook_chunk_source_provenance_mismatch';
    end if;
    if strict_v2 and (
      not (locator ?& array['charStart', 'charEnd', 'separatorBefore'])
      or (select count(*) from jsonb_object_keys(locator)) <> 8
      or jsonb_typeof(locator -> 'charStart') <> 'number'
      or locator ->> 'charStart' !~ '^(0|[1-9][0-9]*)$'
      or jsonb_typeof(locator -> 'charEnd') <> 'number'
      or locator ->> 'charEnd' !~ '^[1-9][0-9]*$'
      or jsonb_typeof(locator -> 'separatorBefore') <> 'string'
      or locator ->> 'separatorBefore' not in ('', E'\n', E'\n\n')
    ) then
      raise exception 'textbook_chunk_source_provenance_mismatch';
    end if;

    locator_page_id := (locator ->> 'pageId')::uuid;
    locator_page_number := (locator ->> 'pdfPageNumber')::int;
    locator_block_index := case when jsonb_typeof(locator -> 'blockIndex') = 'number'
      then (locator ->> 'blockIndex')::int else null end;
    locator_section_id := case when jsonb_typeof(locator -> 'sectionId') = 'string'
      then (locator ->> 'sectionId')::uuid else null end;
    select page.pdf_page_number, page.content_hash, page.raw_text, page.layout
      into page_number, page_hash, page_raw_text, page_layout
      from public.textbook_pages page
     where page.id = locator_page_id
       and page.edition_id = new.edition_id
       and page.ingestion_run_id = new.ingestion_run_id;
    if not found
      or page_number <> locator_page_number
      or page_number < new.page_start
      or page_number > new.page_end
      or page_hash is distinct from locator ->> 'pageContentHash' then
      raise exception 'textbook_chunk_source_provenance_mismatch';
    end if;

    if strict_v2 then
      if locator_block_index is null then
        if jsonb_typeof(page_layout -> 'blocks') = 'array'
          and jsonb_array_length(page_layout -> 'blocks') > 0 then
          raise exception 'textbook_chunk_source_provenance_mismatch';
        end if;
        source_text := page_raw_text;
      else
        if jsonb_typeof(page_layout -> 'blocks') <> 'array'
          or locator_block_index >= jsonb_array_length(page_layout -> 'blocks')
          or jsonb_typeof(page_layout #> array['blocks', locator_block_index::text, 'text']) <> 'string' then
          raise exception 'textbook_chunk_source_provenance_mismatch';
        end if;
        source_text := page_layout #>> array['blocks', locator_block_index::text, 'text'];
      end if;
    elsif locator_block_index is not null and (
      jsonb_typeof(page_layout -> 'blocks') <> 'array'
      or locator_block_index >= jsonb_array_length(page_layout -> 'blocks')
    ) then
      raise exception 'textbook_chunk_source_provenance_mismatch';
    end if;

    if locator_section_id is not null and (
      not (locator_section_id = any(new.section_ids))
      or not exists (
        with recursive ancestors as (
          select section.id, section.parent_id
            from public.textbook_units section
           where section.id = locator_section_id
             and section.unit_type = 'section'
             and section.review_status = 'reviewed'
             and section.edition_id = new.edition_id
             and section.ingestion_run_id = new.ingestion_run_id
             and page_number between section.page_start and section.page_end
          union all
          select parent.id, parent.parent_id
            from public.textbook_units parent
            join ancestors child on child.parent_id = parent.id
           where parent.edition_id = new.edition_id
             and parent.ingestion_run_id = new.ingestion_run_id
        )
        select 1 from ancestors where id = new.unit_id
      )
    ) then
      raise exception 'textbook_chunk_source_provenance_mismatch';
    end if;

    minimum_page := least(coalesce(minimum_page, page_number), page_number);
    maximum_page := greatest(coalesce(maximum_page, page_number), page_number);
    if strict_v2 then
      locator_char_start := (locator ->> 'charStart')::int;
      locator_char_end := (locator ->> 'charEnd')::int;
      locator_separator := locator ->> 'separatorBefore';
      if locator_char_end <= locator_char_start
        or locator_char_end > char_length(source_text)
        or (locator_ordinality = 1 and locator_separator <> '')
        or (locator_ordinality > 1 and page_number < maximum_page)
        or (previous_page_id = locator_page_id
          and previous_block_index is not distinct from locator_block_index
          and locator_char_start < coalesce(previous_char_end, 0))
        or (locator_ordinality > 1 and locator_separator is distinct from case
          when previous_page_id <> locator_page_id then E'\n\n'
          when previous_block_index is distinct from locator_block_index then E'\n'
          else '' end) then
        raise exception 'textbook_chunk_source_provenance_mismatch';
      end if;
      reconstructed := reconstructed || locator_separator
        || substring(source_text from locator_char_start + 1 for locator_char_end - locator_char_start);
      previous_page_id := locator_page_id;
      previous_block_index := locator_block_index;
      previous_char_end := locator_char_end;
    end if;
  end loop;

  if exists (
    select 1 from unnest(new.section_ids) section_id
     where not exists (
       select 1 from jsonb_array_elements(new.source_provenance) provenance(value)
        where provenance.value ->> 'sectionId' = section_id::text
     )
  ) or (strict_v2 and (
    minimum_page is distinct from new.page_start
    or maximum_page is distinct from new.page_end
    or reconstructed is distinct from new.content
  )) then
    raise exception 'textbook_chunk_source_provenance_mismatch';
  end if;
  return new;
end;
$$;

drop trigger t_textbook_chunks_immutable on textbook_chunks;
create or replace function private.enforce_textbook_chunk_immutability()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if pg_catalog.pg_trigger_depth() > 1 then
      return old;
    end if;
    raise exception 'textbook_chunk_immutable';
  end if;
  if new is distinct from old then
    raise exception 'textbook_chunk_immutable';
  end if;
  return new;
end;
$$;

create trigger t_textbook_chunks_immutable
  before update or delete on textbook_chunks
  for each row execute function private.enforce_textbook_chunk_immutability();
