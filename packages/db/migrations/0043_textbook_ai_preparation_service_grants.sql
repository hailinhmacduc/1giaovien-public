-- The deployed web/worker PostgreSQL connection uses the server-only
-- service_role. Keep staging unreachable to browser roles, while granting the
-- exact operations required by the durable preparation pipeline.
grant usage on schema private to service_role;
grant execute on function private.textbook_ai_preparation_source_fingerprint(uuid, uuid) to service_role;
grant select, insert, update, delete on table
  public.textbook_ai_preparation_runs,
  public.textbook_ai_prepared_chunks,
  public.textbook_ai_preparation_jobs
to service_role;
