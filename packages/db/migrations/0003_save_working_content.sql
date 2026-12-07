-- Optimistic-revision autosave for a lesson plan's working content.
--
-- SECURITY INVOKER (the default — no `security definer` here) is
-- intentional: the caller's own RLS applies to the UPDATE inside this
-- function, exactly as if the caller had run a plain
-- `UPDATE lesson_plans ... WHERE id = ...` themselves. That means a caller
-- who is not a member of the lesson's organization updates zero rows here
-- (blocked by the `lp_update` policy), the same as a stale-revision
-- mismatch — callers must re-check row visibility separately if they need
-- to tell "no access" apart from "conflict".
--
-- Returns the new `working_revision` on success, or -1 if no row matched
-- `id = p_lesson AND working_revision = p_expected` (stale revision, wrong
-- id, or no RLS access) — no write happens in that case.
create or replace function save_working_content(p_lesson uuid, p_expected int, p_content jsonb)
returns int language plpgsql as $$
declare new_rev int;
begin
  update lesson_plans
    set working_content = p_content, working_revision = working_revision + 1
    where id = p_lesson and working_revision = p_expected
    returning working_revision into new_rev;
  if new_rev is null then return -1; end if;
  return new_rev;
end $$;

grant execute on function save_working_content(uuid,int,jsonb) to authenticated, service_role;
