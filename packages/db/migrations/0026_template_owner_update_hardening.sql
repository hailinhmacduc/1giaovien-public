-- A shared organization member may read templates, but may not claim another
-- teacher's template through UPDATE and then satisfy the existing DELETE rule.
drop policy if exists template_update on lesson_templates;

create policy template_update on lesson_templates for update to authenticated
  using (
    private.is_org_member(organization_id)
    and owner_user_id = (select auth.uid())
  )
  with check (
    private.is_org_member(organization_id)
    and owner_user_id = (select auth.uid())
  );
