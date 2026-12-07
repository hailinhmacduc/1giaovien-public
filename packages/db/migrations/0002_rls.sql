create or replace function is_org_member(org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from organization_members m
    where m.organization_id = org and m.user_id = auth.uid()
  );
$$;

create or replace function has_org_role(org uuid, roles org_role[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from organization_members m
    where m.organization_id = org and m.user_id = auth.uid() and m.role = any(roles)
  );
$$;

alter table organizations enable row level security;
alter table organization_members enable row level security;
alter table teacher_profiles enable row level security;
alter table lesson_plans enable row level security;
alter table lesson_plan_versions enable row level security;
alter table generation_runs enable row level security;
alter table quality_checks enable row level security;
alter table quality_issues enable row level security;
alter table artifacts enable row level security;
alter table ai_usage_events enable row level security;

create policy org_read on organizations for select using (is_org_member(id));
create policy member_read on organization_members for select using (is_org_member(organization_id));

create policy profile_self on teacher_profiles using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy lp_read on lesson_plans for select using (is_org_member(organization_id) and deleted_at is null);
create policy lp_insert on lesson_plans for insert with check (is_org_member(organization_id) and owner_user_id = auth.uid());
create policy lp_update on lesson_plans for update using (is_org_member(organization_id)) with check (is_org_member(organization_id));

create policy lpv_read on lesson_plan_versions for select using (
  exists (select 1 from lesson_plans p where p.id = lesson_plan_id and is_org_member(p.organization_id)));

create policy run_read on generation_runs for select using (is_org_member(organization_id));

create policy qc_read on quality_checks for select using (
  exists (select 1 from lesson_plan_versions v join lesson_plans p on p.id=v.lesson_plan_id
          where v.id = lesson_plan_version_id and is_org_member(p.organization_id)));
create policy qi_read on quality_issues for select using (
  exists (select 1 from quality_checks c join lesson_plan_versions v on v.id=c.lesson_plan_version_id
          join lesson_plans p on p.id=v.lesson_plan_id
          where c.id = quality_check_id and is_org_member(p.organization_id)));

create policy art_read on artifacts for select using (is_org_member(organization_id));

create policy usage_read on ai_usage_events for select using (
  user_id = auth.uid() or has_org_role(organization_id, array['owner','admin']::org_role[]));
