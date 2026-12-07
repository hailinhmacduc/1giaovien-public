-- Serialize idempotent material uploads and persist worker redispatch deadlines.
-- Prerequisite: 0021_material_lifecycle_hardening.sql must already be applied.

alter table public.source_documents
  add column upload_attempt_token uuid,
  add column upload_attempt_started_at timestamptz,
  add column processing_lease_expires_at timestamptz,
  add column processing_recovery_at timestamptz,
  add column processing_recovery_generation integer not null default 0;

update public.source_documents
   set processing_lease_expires_at = coalesce(processing_started_at, updated_at) + interval '5 minutes',
       processing_recovery_at = coalesce(processing_started_at, updated_at) + interval '5 minutes'
 where status = 'processing';

update public.source_documents
   set processing_recovery_at = clock_timestamp()
 where status = 'pending';

alter table public.source_documents
  add constraint source_documents_upload_attempt_pair check (
    (upload_attempt_token is null) = (upload_attempt_started_at is null)
  ),
  add constraint source_documents_processing_lease_expiry_pair check (
    (processing_started_at is null) = (processing_lease_expires_at is null)
  ),
  add constraint source_documents_processing_recovery_generation_valid check (
    processing_recovery_generation >= 0
  );

create index source_documents_material_recovery_due_idx
  on public.source_documents (processing_recovery_at, id)
  where status in ('pending', 'processing') and processing_recovery_at is not null;
