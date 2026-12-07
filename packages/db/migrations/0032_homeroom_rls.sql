-- Sổ chủ nhiệm — Row Level Security.
--
-- Builds two class-scoped predicates on top of the existing tenant helpers
-- (private.is_org_member / private.has_org_role) and applies them uniformly:
--   * READ  = homeroom_can_read_class  = any member of the class's org
--             (subject teachers/admins in the same workspace).
--   * WRITE = homeroom_can_manage_class = the class's homeroom teacher OR an
--             org owner/admin.
-- Org-scoped roster tables (students, guardians) gate on org membership since a
-- student is shared across a workspace's classes, not owned by one class.
-- No table is readable anonymously; the browser never uses the service role.

-- ---------------------------------------------------------------------------
-- Class-scoped helpers (security definer, empty search_path — schema-qualified)
-- ---------------------------------------------------------------------------

create or replace function private.homeroom_can_read_class(p_class uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.homeroom_classes c
     where c.id = p_class and private.is_org_member(c.organization_id)
  );
$$;

create or replace function private.homeroom_can_manage_class(p_class uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.homeroom_classes c
     where c.id = p_class
       and (
         c.homeroom_teacher_id = (select auth.uid())
         or private.has_org_role(c.organization_id, array['owner','admin']::public.org_role[])
       )
  );
$$;

revoke all on function private.homeroom_can_read_class(uuid) from public, anon;
revoke all on function private.homeroom_can_manage_class(uuid) from public, anon;
grant execute on function private.homeroom_can_read_class(uuid) to authenticated, service_role;
grant execute on function private.homeroom_can_manage_class(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Enable RLS + table grants (RLS still governs which rows are visible)
-- ---------------------------------------------------------------------------

do $$
declare t text;
begin
  foreach t in array array[
    'homeroom_classes','homeroom_students','homeroom_class_memberships','homeroom_guardians',
    'homeroom_groups','homeroom_group_memberships','homeroom_role_assignments',
    'homeroom_attendance_sessions','homeroom_attendance_records','homeroom_leave_requests',
    'homeroom_gradebooks','homeroom_grade_columns','homeroom_grade_entries',
    'homeroom_assignments','homeroom_submissions',
    'homeroom_competition_rules','homeroom_events','homeroom_alert_cases','homeroom_interventions',
    'homeroom_seating_layouts','homeroom_seats','homeroom_weekly_meetings',
    'homeroom_parent_notification_logs','homeroom_report_snapshots','homeroom_settings','homeroom_audit_logs'
  ]
  loop
    execute format('alter table public.%I enable row level security;', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated;', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Classes — org read, homeroom-teacher/admin manage
-- ---------------------------------------------------------------------------
create policy hc_read on homeroom_classes for select
  using (private.is_org_member(organization_id));
create policy hc_insert on homeroom_classes for insert
  with check (private.is_org_member(organization_id) and homeroom_teacher_id = auth.uid());
create policy hc_update on homeroom_classes for update
  using (private.homeroom_can_manage_class(id)) with check (private.is_org_member(organization_id));

-- ---------------------------------------------------------------------------
-- Students & guardians — org-scoped roster
-- ---------------------------------------------------------------------------
create policy hs_read on homeroom_students for select using (private.is_org_member(organization_id));
create policy hs_insert on homeroom_students for insert with check (private.is_org_member(organization_id));
create policy hs_update on homeroom_students for update
  using (private.is_org_member(organization_id)) with check (private.is_org_member(organization_id));

create policy hg_read on homeroom_guardians for select using (private.is_org_member(organization_id));
create policy hg_insert on homeroom_guardians for insert with check (private.is_org_member(organization_id));
create policy hg_update on homeroom_guardians for update
  using (private.is_org_member(organization_id)) with check (private.is_org_member(organization_id));
create policy hg_delete on homeroom_guardians for delete using (private.is_org_member(organization_id));

-- ---------------------------------------------------------------------------
-- Class-scoped tables that carry class_id directly
-- ---------------------------------------------------------------------------
create policy hcm_read on homeroom_class_memberships for select using (private.homeroom_can_read_class(class_id));
create policy hcm_insert on homeroom_class_memberships for insert with check (private.homeroom_can_manage_class(class_id));
create policy hcm_update on homeroom_class_memberships for update
  using (private.homeroom_can_manage_class(class_id)) with check (private.homeroom_can_manage_class(class_id));

create policy hgr_read on homeroom_groups for select using (private.homeroom_can_read_class(class_id));
create policy hgr_insert on homeroom_groups for insert with check (private.homeroom_can_manage_class(class_id));
create policy hgr_update on homeroom_groups for update
  using (private.homeroom_can_manage_class(class_id)) with check (private.homeroom_can_manage_class(class_id));
create policy hgr_delete on homeroom_groups for delete using (private.homeroom_can_manage_class(class_id));

create policy hra_read on homeroom_role_assignments for select using (private.homeroom_can_read_class(class_id));
create policy hra_insert on homeroom_role_assignments for insert with check (private.homeroom_can_manage_class(class_id));
create policy hra_update on homeroom_role_assignments for update
  using (private.homeroom_can_manage_class(class_id)) with check (private.homeroom_can_manage_class(class_id));
create policy hra_delete on homeroom_role_assignments for delete using (private.homeroom_can_manage_class(class_id));

create policy has_read on homeroom_attendance_sessions for select using (private.homeroom_can_read_class(class_id));
create policy has_insert on homeroom_attendance_sessions for insert with check (private.homeroom_can_manage_class(class_id));
create policy has_update on homeroom_attendance_sessions for update
  using (private.homeroom_can_manage_class(class_id)) with check (private.homeroom_can_manage_class(class_id));

create policy hlr_read on homeroom_leave_requests for select using (private.homeroom_can_read_class(class_id));
create policy hlr_insert on homeroom_leave_requests for insert with check (private.homeroom_can_manage_class(class_id));
create policy hlr_update on homeroom_leave_requests for update
  using (private.homeroom_can_manage_class(class_id)) with check (private.homeroom_can_manage_class(class_id));

create policy hgb_read on homeroom_gradebooks for select using (private.homeroom_can_read_class(class_id));
create policy hgb_insert on homeroom_gradebooks for insert with check (private.homeroom_can_manage_class(class_id));
create policy hgb_update on homeroom_gradebooks for update
  using (private.homeroom_can_manage_class(class_id)) with check (private.homeroom_can_manage_class(class_id));
create policy hgb_delete on homeroom_gradebooks for delete using (private.homeroom_can_manage_class(class_id));

create policy hasg_read on homeroom_assignments for select using (private.homeroom_can_read_class(class_id));
create policy hasg_insert on homeroom_assignments for insert with check (private.homeroom_can_manage_class(class_id));
create policy hasg_update on homeroom_assignments for update
  using (private.homeroom_can_manage_class(class_id)) with check (private.homeroom_can_manage_class(class_id));
create policy hasg_delete on homeroom_assignments for delete using (private.homeroom_can_manage_class(class_id));

create policy hcr_read on homeroom_competition_rules for select using (private.is_org_member(organization_id));
create policy hcr_insert on homeroom_competition_rules for insert with check (private.is_org_member(organization_id));
create policy hcr_update on homeroom_competition_rules for update
  using (private.is_org_member(organization_id)) with check (private.is_org_member(organization_id));
create policy hcr_delete on homeroom_competition_rules for delete using (private.is_org_member(organization_id));

create policy hev_read on homeroom_events for select using (private.homeroom_can_read_class(class_id));
create policy hev_insert on homeroom_events for insert
  with check (private.homeroom_can_manage_class(class_id) and recorded_by = auth.uid());
create policy hev_update on homeroom_events for update
  using (private.homeroom_can_manage_class(class_id)) with check (private.homeroom_can_manage_class(class_id));

create policy hac_read on homeroom_alert_cases for select using (private.homeroom_can_read_class(class_id));
create policy hac_insert on homeroom_alert_cases for insert with check (private.homeroom_can_manage_class(class_id));
create policy hac_update on homeroom_alert_cases for update
  using (private.homeroom_can_manage_class(class_id)) with check (private.homeroom_can_manage_class(class_id));

create policy hsl_read on homeroom_seating_layouts for select using (private.homeroom_can_read_class(class_id));
create policy hsl_insert on homeroom_seating_layouts for insert with check (private.homeroom_can_manage_class(class_id));
create policy hsl_update on homeroom_seating_layouts for update
  using (private.homeroom_can_manage_class(class_id)) with check (private.homeroom_can_manage_class(class_id));
create policy hsl_delete on homeroom_seating_layouts for delete using (private.homeroom_can_manage_class(class_id));

create policy hwm_read on homeroom_weekly_meetings for select using (private.homeroom_can_read_class(class_id));
create policy hwm_insert on homeroom_weekly_meetings for insert with check (private.homeroom_can_manage_class(class_id));
create policy hwm_update on homeroom_weekly_meetings for update
  using (private.homeroom_can_manage_class(class_id)) with check (private.homeroom_can_manage_class(class_id));

create policy hpn_read on homeroom_parent_notification_logs for select using (private.homeroom_can_read_class(class_id));
create policy hpn_insert on homeroom_parent_notification_logs for insert with check (private.homeroom_can_manage_class(class_id));
create policy hpn_update on homeroom_parent_notification_logs for update
  using (private.homeroom_can_manage_class(class_id)) with check (private.homeroom_can_manage_class(class_id));

create policy hrs_read on homeroom_report_snapshots for select using (private.homeroom_can_read_class(class_id));
create policy hrs_insert on homeroom_report_snapshots for insert with check (private.homeroom_can_manage_class(class_id));
create policy hrs_update on homeroom_report_snapshots for update
  using (private.homeroom_can_manage_class(class_id)) with check (private.homeroom_can_manage_class(class_id));

-- ---------------------------------------------------------------------------
-- Nested child tables — resolve class_id through the parent
-- ---------------------------------------------------------------------------
create policy hgm_read on homeroom_group_memberships for select using (exists (
  select 1 from homeroom_groups g where g.id = group_id and private.homeroom_can_read_class(g.class_id)));
create policy hgm_insert on homeroom_group_memberships for insert with check (exists (
  select 1 from homeroom_groups g where g.id = group_id and private.homeroom_can_manage_class(g.class_id)));
create policy hgm_update on homeroom_group_memberships for update using (exists (
  select 1 from homeroom_groups g where g.id = group_id and private.homeroom_can_manage_class(g.class_id)));
create policy hgm_delete on homeroom_group_memberships for delete using (exists (
  select 1 from homeroom_groups g where g.id = group_id and private.homeroom_can_manage_class(g.class_id)));

create policy har_read on homeroom_attendance_records for select using (exists (
  select 1 from homeroom_attendance_sessions s where s.id = session_id and private.homeroom_can_read_class(s.class_id)));
create policy har_insert on homeroom_attendance_records for insert with check (exists (
  select 1 from homeroom_attendance_sessions s where s.id = session_id and private.homeroom_can_manage_class(s.class_id)));
create policy har_update on homeroom_attendance_records for update using (exists (
  select 1 from homeroom_attendance_sessions s where s.id = session_id and private.homeroom_can_manage_class(s.class_id)));

create policy hgc_read on homeroom_grade_columns for select using (exists (
  select 1 from homeroom_gradebooks b where b.id = gradebook_id and private.homeroom_can_read_class(b.class_id)));
create policy hgc_insert on homeroom_grade_columns for insert with check (exists (
  select 1 from homeroom_gradebooks b where b.id = gradebook_id and private.homeroom_can_manage_class(b.class_id)));
create policy hgc_update on homeroom_grade_columns for update using (exists (
  select 1 from homeroom_gradebooks b where b.id = gradebook_id and private.homeroom_can_manage_class(b.class_id)));
create policy hgc_delete on homeroom_grade_columns for delete using (exists (
  select 1 from homeroom_gradebooks b where b.id = gradebook_id and private.homeroom_can_manage_class(b.class_id)));

create policy hge_read on homeroom_grade_entries for select using (exists (
  select 1 from homeroom_grade_columns col join homeroom_gradebooks b on b.id = col.gradebook_id
   where col.id = grade_column_id and private.homeroom_can_read_class(b.class_id)));
create policy hge_insert on homeroom_grade_entries for insert with check (exists (
  select 1 from homeroom_grade_columns col join homeroom_gradebooks b on b.id = col.gradebook_id
   where col.id = grade_column_id and private.homeroom_can_manage_class(b.class_id)));
create policy hge_update on homeroom_grade_entries for update using (exists (
  select 1 from homeroom_grade_columns col join homeroom_gradebooks b on b.id = col.gradebook_id
   where col.id = grade_column_id and private.homeroom_can_manage_class(b.class_id)));
create policy hge_delete on homeroom_grade_entries for delete using (exists (
  select 1 from homeroom_grade_columns col join homeroom_gradebooks b on b.id = col.gradebook_id
   where col.id = grade_column_id and private.homeroom_can_manage_class(b.class_id)));

create policy hsub_read on homeroom_submissions for select using (exists (
  select 1 from homeroom_assignments a where a.id = assignment_id and private.homeroom_can_read_class(a.class_id)));
create policy hsub_insert on homeroom_submissions for insert with check (exists (
  select 1 from homeroom_assignments a where a.id = assignment_id and private.homeroom_can_manage_class(a.class_id)));
create policy hsub_update on homeroom_submissions for update using (exists (
  select 1 from homeroom_assignments a where a.id = assignment_id and private.homeroom_can_manage_class(a.class_id)));

create policy hint_read on homeroom_interventions for select using (exists (
  select 1 from homeroom_alert_cases c where c.id = case_id and private.homeroom_can_read_class(c.class_id)));
create policy hint_insert on homeroom_interventions for insert with check (exists (
  select 1 from homeroom_alert_cases c where c.id = case_id and private.homeroom_can_manage_class(c.class_id))
  and performed_by = auth.uid());

create policy hseat_read on homeroom_seats for select using (exists (
  select 1 from homeroom_seating_layouts l where l.id = layout_id and private.homeroom_can_read_class(l.class_id)));
create policy hseat_insert on homeroom_seats for insert with check (exists (
  select 1 from homeroom_seating_layouts l where l.id = layout_id and private.homeroom_can_manage_class(l.class_id)));
create policy hseat_update on homeroom_seats for update using (exists (
  select 1 from homeroom_seating_layouts l where l.id = layout_id and private.homeroom_can_manage_class(l.class_id)));
create policy hseat_delete on homeroom_seats for delete using (exists (
  select 1 from homeroom_seating_layouts l where l.id = layout_id and private.homeroom_can_manage_class(l.class_id)));

-- ---------------------------------------------------------------------------
-- Settings (org/class hierarchy) + audit log
-- ---------------------------------------------------------------------------
create policy hset_read on homeroom_settings for select using (private.is_org_member(organization_id));
create policy hset_insert on homeroom_settings for insert with check (
  private.is_org_member(organization_id) and (class_id is null or private.homeroom_can_manage_class(class_id)));
create policy hset_update on homeroom_settings for update
  using (private.is_org_member(organization_id)) with check (private.is_org_member(organization_id));
create policy hset_delete on homeroom_settings for delete using (
  private.is_org_member(organization_id) and (class_id is null or private.homeroom_can_manage_class(class_id)));

create policy haudit_read on homeroom_audit_logs for select using (private.is_org_member(organization_id));
create policy haudit_insert on homeroom_audit_logs for insert
  with check (private.is_org_member(organization_id) and actor_id = auth.uid());
