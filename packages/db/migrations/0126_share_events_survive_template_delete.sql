-- Owners can now delete their own contributions to keep the list clean. A share
-- event records that a teacher spent one of their 10 monthly share slots, so it
-- must outlive the template it was spent on — otherwise "share → delete → share"
-- refunds the quota and the monthly limit means nothing.
--
-- get_lesson_template_share_quota() counts by owner_user_id + period_start and never
-- reads template_id, so a null there costs nothing. The UNIQUE(template_id) guard that
-- keeps one share event per template still holds: Postgres allows repeated nulls.

alter table public.lesson_template_share_events
  alter column template_id drop not null;

alter table public.lesson_template_share_events
  drop constraint if exists lesson_template_share_events_template_id_fkey;

alter table public.lesson_template_share_events
  add constraint lesson_template_share_events_template_id_fkey
  foreign key (template_id) references public.lesson_templates(id) on delete set null;
