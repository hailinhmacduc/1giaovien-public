-- Allow the private teaching library to store common teacher document formats.
-- Extraction remains MIME-dispatched in the worker; this migration only widens
-- the authoritative database and Storage contracts.

alter table public.source_documents
  drop constraint if exists source_documents_mime_type_check;

alter table public.source_documents
  add constraint source_documents_mime_type_check check (mime_type in (
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel',
    'text/plain',
    'text/csv'
  ));

insert into storage.buckets (id, name, public, allowed_mime_types)
values (
  'materials', 'materials', false,
  array[
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel',
    'text/plain',
    'text/csv'
  ]::text[]
)
on conflict (id) do update
  set public = false,
      allowed_mime_types = excluded.allowed_mime_types;
