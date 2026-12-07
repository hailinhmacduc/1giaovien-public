-- Supabase bootstrap default ACLs can grant every table privilege to Data API
-- roles at relation creation time. These global reference catalogs are
-- read-only application inputs; catalog mutation remains migration/operator
-- owned and must not be reachable through anon, authenticated or service_role.
revoke all privileges on table
  public.education_levels,
  public.grades,
  public.subjects,
  public.curriculum_outcomes
from public, anon, authenticated, service_role;

grant select on table
  public.education_levels,
  public.grades,
  public.subjects,
  public.curriculum_outcomes
to authenticated, service_role;

notify pgrst, 'reload schema';
