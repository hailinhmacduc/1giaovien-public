-- A soft-deleted lesson and every lesson-derived record must disappear from
-- authenticated reads, while preserving the existing mutation policies.

drop policy if exists lpv_read on public.lesson_plan_versions;
create policy lpv_read on public.lesson_plan_versions for select
to authenticated
using (
  exists (
    select 1 from public.lesson_plans p
    where p.id = lesson_plan_id
      and p.deleted_at is null
      and private.is_org_member(p.organization_id)
  )
);

drop policy if exists run_read on public.generation_runs;
create policy run_read on public.generation_runs for select
to authenticated
using (
  private.is_org_member(organization_id)
  and exists (
    select 1 from public.lesson_plans p
    where p.id = lesson_plan_id
      and p.deleted_at is null
      and private.is_org_member(p.organization_id)
  )
);

drop policy if exists qc_read on public.quality_checks;
create policy qc_read on public.quality_checks for select
to authenticated
using (
  exists (
    select 1
    from public.lesson_plan_versions v
    join public.lesson_plans p on p.id = v.lesson_plan_id
    where v.id = lesson_plan_version_id
      and p.deleted_at is null
      and private.is_org_member(p.organization_id)
  )
);

drop policy if exists qi_read on public.quality_issues;
create policy qi_read on public.quality_issues for select
to authenticated
using (
  exists (
    select 1
    from public.quality_checks c
    join public.lesson_plan_versions v on v.id = c.lesson_plan_version_id
    join public.lesson_plans p on p.id = v.lesson_plan_id
    where c.id = quality_check_id
      and p.deleted_at is null
      and private.is_org_member(p.organization_id)
  )
);

drop policy if exists art_read on public.artifacts;
create policy art_read on public.artifacts for select
to authenticated
using (
  private.is_org_member(organization_id)
  and exists (
    select 1
    from public.lesson_plan_versions v
    join public.lesson_plans p on p.id = v.lesson_plan_id
    where v.id = lesson_plan_version_id
      and p.deleted_at is null
      and private.is_org_member(p.organization_id)
  )
);

drop policy if exists derivative_read on public.derivative_outputs;
create policy derivative_read on public.derivative_outputs for select
to authenticated
using (
  private.is_org_member(organization_id)
  and exists (
    select 1
    from public.lesson_plan_versions v
    join public.lesson_plans p on p.id = v.lesson_plan_id
    where v.id = lesson_plan_version_id
      and p.deleted_at is null
      and private.is_org_member(p.organization_id)
  )
);
