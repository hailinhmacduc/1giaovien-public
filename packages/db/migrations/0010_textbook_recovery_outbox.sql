-- Durable reservation recovery, queue dispatch, and fenced worker attempts.

alter table textbook_files
  add column reservation_key text,
  add column reservation_fingerprint text default encode(gen_random_bytes(32), 'hex'),
  add column reservation_actor_user_id uuid references auth.users(id) on delete set null,
  add column reservation_expires_at timestamptz,
  add column upload_token_issued_at timestamptz,
  add column upload_token_expires_at timestamptz,
  add column upload_token_issue_count int not null default 0,
  add column upload_state text not null default 'reserved',
  add column uploaded_at timestamptz,
  add column abandoned_at timestamptz;

update textbook_files file
   set reservation_key = 'legacy:' || file.id::text,
       reservation_actor_user_id = edition.created_by_user_id,
       reservation_fingerprint = encode(digest(
         concat_ws('|', file.edition_id::text, file.original_filename, file.mime_type, file.size_bytes::text, file.sha256, file.extraction_version),
         'sha256'
       ), 'hex'),
       reservation_expires_at = file.created_at + interval '24 hours'
  from textbook_editions edition
 where edition.id = file.edition_id;

alter table textbook_files
  alter column reservation_key set not null,
  alter column reservation_fingerprint set not null,
  alter column reservation_expires_at set not null,
  add constraint textbook_files_reservation_key_shape
    check (char_length(reservation_key) between 8 and 200 and reservation_key !~ '[[:cntrl:]]'),
  add constraint textbook_files_reservation_fingerprint_shape
    check (reservation_fingerprint ~ '^[a-f0-9]{64}$'),
  add constraint textbook_files_reservation_expiry_order
    check (reservation_expires_at > created_at),
  add constraint textbook_files_upload_state_shape
    check (upload_state in ('reserved', 'uploaded', 'abandoned')),
  add constraint textbook_files_upload_token_coherence
    check (
      (upload_token_issued_at is null and upload_token_expires_at is null and upload_token_issue_count = 0)
      or (upload_token_issued_at is not null and upload_token_expires_at > upload_token_issued_at and upload_token_issue_count > 0)
    ),
  add constraint textbook_files_uploaded_state_coherence
    check ((upload_state = 'uploaded' and uploaded_at is not null) or (upload_state <> 'uploaded' and uploaded_at is null)),
  add constraint textbook_files_abandon_before_processing
    check (abandoned_at is null or extraction_status in ('pending', 'failed'));

create unique index textbook_files_actor_reservation_key_idx
  on textbook_files (reservation_actor_user_id, reservation_key)
  where reservation_actor_user_id is not null;

create index textbook_files_reservation_expiry_idx
  on textbook_files (reservation_expires_at)
  where abandoned_at is null and extraction_status = 'pending';

alter table textbook_ingestion_runs
  add column attempt_count int not null default 0 check (attempt_count between 0 and 20),
  add column ingest_attempt_count int not null default 0 check (ingest_attempt_count between 0 and 3),
  add column chunk_attempt_count int not null default 0 check (chunk_attempt_count between 0 and 3),
  add column lease_token uuid,
  add column lease_expires_at timestamptz,
  add column heartbeat_at timestamptz,
  add constraint textbook_ingestion_runs_lease_coherence check (
    (lease_token is null and lease_expires_at is null)
    or (lease_token is not null and lease_expires_at is not null)
  );

create index textbook_ingestion_runs_expired_lease_idx
  on textbook_ingestion_runs (lease_expires_at)
  where status = 'processing' and lease_token is not null;

create table textbook_job_outbox (
  id uuid primary key default gen_random_uuid(),
  ingestion_run_id uuid not null references textbook_ingestion_runs(id) on delete cascade,
  job_kind text not null check (job_kind in ('ingest', 'chunk')),
  job_id text not null unique check (char_length(job_id) between 1 and 300),
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  status text not null default 'pending' check (status in ('pending', 'dispatching', 'dispatched', 'failed', 'cancelled')),
  dispatch_attempts int not null default 0 check (dispatch_attempts >= 0),
  next_attempt_at timestamptz not null default now(),
  lock_token uuid,
  locked_until timestamptz,
  last_error_code text,
  dispatched_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((lock_token is null and locked_until is null) or (lock_token is not null and locked_until is not null)),
  check ((status = 'dispatched' and dispatched_at is not null) or status <> 'dispatched')
);

create index textbook_job_outbox_due_idx
  on textbook_job_outbox (next_attempt_at, created_at)
  where status in ('pending', 'dispatching');
create index textbook_job_outbox_run_idx on textbook_job_outbox (ingestion_run_id, job_kind);
create unique index textbook_job_outbox_run_kind_idx on textbook_job_outbox (ingestion_run_id, job_kind);

create trigger t_textbook_job_outbox_updated before update on textbook_job_outbox
  for each row execute function set_updated_at();

alter table textbook_job_outbox enable row level security;
revoke all on textbook_job_outbox from public, anon, authenticated;
