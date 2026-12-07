-- Harden private teaching-material lifecycle ownership and worker recovery.
-- Additive only: existing rows remain readable and ready/failed semantics stay unchanged.

alter table public.source_documents
  add column upload_idempotency_key text,
  add column upload_content_sha256 text,
  add column processing_started_at timestamptz,
  add column processing_lease_token uuid,
  add column processing_attempt_count integer not null default 0;

alter table public.source_documents
  add constraint source_documents_upload_idempotency_key_valid check (
    upload_idempotency_key is null
    or char_length(upload_idempotency_key) between 16 and 128
  ),
  add constraint source_documents_upload_content_sha256_valid check (
    upload_content_sha256 is null
    or upload_content_sha256 ~ '^[0-9a-f]{64}$'
  ),
  add constraint source_documents_processing_attempt_count_valid check (
    processing_attempt_count between 0 and 3
  ),
  add constraint source_documents_processing_lease_pair check (
    (processing_started_at is null) = (processing_lease_token is null)
  );

create unique index source_documents_org_upload_idempotency_idx
  on public.source_documents (organization_id, upload_idempotency_key)
  where upload_idempotency_key is not null;

-- PostgREST users are read-only on lifecycle rows. All mutations go through
-- validated first-party routes, which authorize with the RLS session before a
-- narrowly-scoped service-role write. Revoke table grants first because a
-- table-level grant overrides column-only revokes.
revoke insert, update, delete on table public.source_documents from anon, authenticated;
revoke insert, update, delete on table public.source_chunks from anon, authenticated;

create or replace function private.guard_source_document_authoritative_write()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user not in ('postgres', 'service_role') then
    raise insufficient_privilege using
      message = 'source_document_authoritative_write_forbidden';
  end if;
  return new;
end;
$$;

revoke all on function private.guard_source_document_authoritative_write() from public, anon, authenticated;
grant execute on function private.guard_source_document_authoritative_write() to service_role;

create trigger t_source_documents_authoritative_write
  before insert or update on public.source_documents
  for each row execute function private.guard_source_document_authoritative_write();

create or replace function private.guard_source_chunk_authoritative_write()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user not in ('postgres', 'service_role') then
    raise insufficient_privilege using
      message = 'source_chunk_authoritative_write_forbidden';
  end if;
  return new;
end;
$$;

revoke all on function private.guard_source_chunk_authoritative_write() from public, anon, authenticated;
grant execute on function private.guard_source_chunk_authoritative_write() to service_role;

create trigger t_source_chunks_authoritative_write
  before insert or update on public.source_chunks
  for each row execute function private.guard_source_chunk_authoritative_write();
