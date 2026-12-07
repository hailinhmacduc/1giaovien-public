-- 0167_preschool_plan_v3.sql
-- Allow the concise visual preschool-plan-v3 document next to legacy v1/v2.
-- Additive: no data rewrite; RPCs and triggers unchanged.
alter table public.preschool_plans
  drop constraint if exists preschool_plans_content_check;
alter table public.preschool_plans
  add constraint preschool_plans_content_check
  check (
    jsonb_typeof(content) = 'object'
    and content->>'schemaVersion' in ('preschool-plan-v1','preschool-plan-v2','preschool-plan-v3')
    and octet_length(content::text) <= 65536
  );
