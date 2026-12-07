-- Restore table privileges for the `authenticated` role on user-facing library
-- and teacher tables. When the database was migrated to the self-hosted
-- Supabase on the VPS, these tables kept only the `service_role` grant and
-- never received the `authenticated` grant that their sibling tables have.
-- Because a table privilege is checked BEFORE row-level security, every query
-- from a logged-in user (PostgREST switches to role `authenticated`) failed
-- with "permission denied for table ...", surfacing in the UI as
-- "Không tải được trạng thái đầu ra" on /toolkit/slides (GET /api/derivatives),
-- and equivalently on quizzes, worksheets and the materials pages.
--
-- This grant is purely additive and does not weaken security: RLS is already
-- enabled on every one of these tables and their existing policies remain the
-- real gate (e.g. derivative_read USING is_org_member(organization_id)). We
-- grant only the DML privileges reachable through PostgREST; TRUNCATE/TRIGGER
-- are intentionally omitted. Textbook ingestion tables are deliberately left
-- service-role-only (they carry no authenticated-facing policy) and are not
-- touched here.

grant select, insert, update, delete on public.derivative_outputs to authenticated;
grant select, insert, update, delete on public.source_documents  to authenticated;
grant select                         on public.source_chunks      to authenticated;
grant select, insert, update, delete on public.teacher_profiles    to authenticated;
grant select, insert, update, delete on public.teacher_preferences to authenticated;
