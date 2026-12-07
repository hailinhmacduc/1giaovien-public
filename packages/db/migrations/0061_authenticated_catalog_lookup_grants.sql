-- Catalog lookups are authenticated teacher/content-admin reads. A clean
-- install applied by the authoritative remote migration runner must not rely
-- on environment-specific default privileges inherited from the database
-- bootstrap role.
grant select on table
  public.education_levels,
  public.grades,
  public.subjects,
  public.curriculum_outcomes
to authenticated;
