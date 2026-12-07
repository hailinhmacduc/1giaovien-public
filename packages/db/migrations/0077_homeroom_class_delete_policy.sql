-- Sổ chủ nhiệm — allow a class to be permanently deleted.
--
-- 0032_homeroom_rls granted DELETE on homeroom_classes but only created
-- select/insert/update POLICIES. With RLS enabled and no `for delete` policy,
-- Postgres silently denies every delete (0 rows, no error), so hard-deleting a
-- class-created-by-mistake was a no-op. This adds the missing policy, gated by
-- the same predicate as update (the class's homeroom teacher, or an org
-- owner/admin). Child rows cascade automatically and are not subject to their
-- own RLS during a cascade, so the parent policy is all that is required.

drop policy if exists hc_delete on public.homeroom_classes;
create policy hc_delete on public.homeroom_classes for delete
  using (private.homeroom_can_manage_class(id));
