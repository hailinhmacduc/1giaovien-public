-- Keep legacy v1 plans readable while allowing the richer child-centred v2
-- document and the four planning levels used by preschool teachers.
alter table public.preschool_plans
  drop constraint if exists preschool_plans_kind_check;
alter table public.preschool_plans
  add constraint preschool_plans_kind_check
  check (kind in ('theme','week','day','activity'));

alter table public.preschool_plans
  drop constraint if exists preschool_plans_content_check;
alter table public.preschool_plans
  add constraint preschool_plans_content_check
  check (
    jsonb_typeof(content) = 'object'
    and content->>'schemaVersion' in ('preschool-plan-v1','preschool-plan-v2')
    and octet_length(content::text) <= 65536
  );
