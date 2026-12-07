alter table public.timetable_notification_prefs
  add column preschool_zalo_digest_enabled boolean not null default false,
  add column preschool_digest_send_at time not null default '06:00',
  add column last_preschool_digest_sent_on date;

create index timetable_notification_prefs_preschool_due_idx
  on public.timetable_notification_prefs(preschool_digest_send_at,last_preschool_digest_sent_on)
  where preschool_zalo_digest_enabled;

notify pgrst, 'reload schema';
