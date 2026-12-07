create table public.preschool_calendar_events (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 160),
  age_group text not null check (age_group in ('nursery','3-4','4-5','5-6')),
  event_type text not null check (event_type in ('teaching','activity','meeting','birthday','field_trip','custom')),
  event_date date not null,
  start_time time,
  end_time time,
  location text check (location is null or char_length(location)<=200),
  notes text check (notes is null or char_length(notes)<=2000),
  color text not null default 'mint' check (color in ('mint','blue','rose','amber','lavender')),
  revision integer not null default 1 check (revision>0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_time is null or (start_time is not null and end_time > start_time))
);
create index preschool_calendar_events_owner_date_idx on public.preschool_calendar_events(user_id,event_date,start_time,id);
alter table public.preschool_calendar_events enable row level security;
revoke all on public.preschool_calendar_events from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.preschool_calendar_events to authenticated,service_role;
create policy preschool_calendar_event_read on public.preschool_calendar_events for select to authenticated using(user_id=(select auth.uid()));
create policy preschool_calendar_event_insert on public.preschool_calendar_events for insert to authenticated with check(user_id=(select auth.uid()) and exists(select 1 from public.teacher_workspace_settings w where w.user_id=(select auth.uid()) and w.preschool_enabled));
create policy preschool_calendar_event_update on public.preschool_calendar_events for update to authenticated using(user_id=(select auth.uid())) with check(user_id=(select auth.uid()));
create policy preschool_calendar_event_delete on public.preschool_calendar_events for delete to authenticated using(user_id=(select auth.uid()));
create function private.preschool_calendar_event_revision() returns trigger language plpgsql set search_path='' as $$
begin
  if new.id<>old.id or new.user_id<>old.user_id then raise exception 'preschool_calendar_event_identity_immutable'; end if;
  new.revision := old.revision+1; new.updated_at := now(); new.created_at := old.created_at; return new;
end;
$$;
revoke all on function private.preschool_calendar_event_revision() from public,anon,authenticated,service_role;
create trigger preschool_calendar_event_revision before update on public.preschool_calendar_events for each row execute function private.preschool_calendar_event_revision();
