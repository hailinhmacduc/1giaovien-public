-- Textbook ingestion and grounded retrieval are server-side operations. The
-- service_role JWT bypasses RLS, but still needs table ACLs when it reaches
-- PostgREST (for example the grounded-retrieval repository). Earlier
-- migrations created these tables as postgres without granting those ACLs,
-- which makes a clean environment fail closed with a misleading permission
-- error. This grant is deliberately limited to the pre-existing server-owned
-- catalog/ingestion tables. Reviewer-attestation writes remain direct-Postgres
-- only; retrieval receives its immutable attestation metadata read-only.

-- The same clean-install ACL omission affects trusted worker writes for the
-- lesson-plan aggregate. service_role is server-only and bypasses RLS; browser
-- clients still use the authenticated role and existing RLS policies.
grant select, insert, update, delete on table
  public.organizations,
  public.organization_members,
  public.teacher_profiles,
  public.teacher_preferences,
  public.lesson_plans,
  public.lesson_plan_versions,
  public.generation_runs,
  public.quality_checks,
  public.quality_issues,
  public.artifacts,
  public.ai_usage_events,
  public.lesson_templates,
  public.source_documents,
  public.source_chunks,
  public.derivative_outputs,
  public.platform_user_roles,
  public.textbook_series,
  public.textbooks,
  public.textbook_editions,
  public.textbook_files,
  public.textbook_ingestion_runs,
  public.textbook_pages,
  public.textbook_assets,
  public.textbook_units,
  public.textbook_outcome_links,
  public.textbook_chunks,
  public.textbook_job_outbox,
  public.textbook_storage_objects,
  public.textbook_chunk_builds,
  public.textbook_lessons
to service_role;

grant select on table public.education_levels, public.grades, public.subjects, public.curriculum_outcomes to service_role;
grant select on table public.textbook_page_asset_reviews to service_role;
