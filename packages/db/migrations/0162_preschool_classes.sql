-- Preschool class management is intentionally isolated from the general
-- homeroom/gradebook tables. It stores only the teacher's own classes,
-- children, attendance marks and current observation fields.

create table public.preschool_classes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  age_group text not null check (age_group in ('nursery','3-4','4-5','5-6')),
  school_year text not null check (char_length(btrim(school_year)) between 4 and 20),
  room text check (room is null or char_length(btrim(room)) <= 80),
  notes text check (notes is null or char_length(notes) <= 2000),
  status text not null default 'active' check (status in ('active','archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index preschool_classes_owner_status_idx on public.preschool_classes(user_id, status, created_at desc);
create trigger t_preschool_classes_updated before update on public.preschool_classes
  for each row execute function public.set_updated_at();

create table public.preschool_children (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  class_id uuid not null references public.preschool_classes(id) on delete cascade,
  full_name text not null check (char_length(btrim(full_name)) between 1 and 160),
  birth_date date,
  gender text check (gender is null or gender in ('male','female','other')),
  guardian_name text check (guardian_name is null or char_length(btrim(guardian_name)) <= 160),
  guardian_phone text check (guardian_phone is null or char_length(btrim(guardian_phone)) <= 40),
  allergy_notes text check (allergy_notes is null or char_length(allergy_notes) <= 1000),
  observation_notes text check (observation_notes is null or char_length(observation_notes) <= 2000),
  status text not null default 'active' check (status in ('active','archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index preschool_children_class_idx on public.preschool_children(class_id, status, full_name);
create index preschool_children_owner_idx on public.preschool_children(user_id, status);
create trigger t_preschool_children_updated before update on public.preschool_children
  for each row execute function public.set_updated_at();

create table public.preschool_attendance (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  class_id uuid not null references public.preschool_classes(id) on delete cascade,
  child_id uuid not null references public.preschool_children(id) on delete cascade,
  attendance_date date not null,
  status text not null check (status in ('present','excused_absent','unexcused_absent','late')),
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (class_id, child_id, attendance_date)
);
create index preschool_attendance_class_day_idx on public.preschool_attendance(class_id, attendance_date desc);
create index preschool_attendance_child_idx on public.preschool_attendance(child_id, attendance_date desc);
create trigger t_preschool_attendance_updated before update on public.preschool_attendance
  for each row execute function public.set_updated_at();

alter table public.preschool_classes enable row level security;
alter table public.preschool_children enable row level security;
alter table public.preschool_attendance enable row level security;

revoke all on public.preschool_classes, public.preschool_children, public.preschool_attendance
  from public, anon, authenticated, service_role;
grant select, insert, update on public.preschool_classes to authenticated;
grant select, insert, update on public.preschool_children to authenticated;
grant select, insert, update on public.preschool_attendance to authenticated;
grant select, insert, update, delete on public.preschool_classes, public.preschool_children, public.preschool_attendance
  to service_role;

create policy preschool_classes_owner_read on public.preschool_classes
  for select to authenticated
  using (user_id = (select auth.uid()));
create policy preschool_classes_owner_insert on public.preschool_classes
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.teacher_workspace_settings w
      where w.user_id = (select auth.uid()) and w.preschool_enabled
    )
  );
create policy preschool_classes_owner_update on public.preschool_classes
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy preschool_children_owner_read on public.preschool_children
  for select to authenticated
  using (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.preschool_classes c
      where c.id = class_id and c.user_id = (select auth.uid())
    )
  );
create policy preschool_children_owner_insert on public.preschool_children
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.preschool_classes c
      where c.id = class_id and c.user_id = (select auth.uid())
    )
  );
create policy preschool_children_owner_update on public.preschool_children
  for update to authenticated
  using (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.preschool_classes c
      where c.id = class_id and c.user_id = (select auth.uid())
    )
  )
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.preschool_classes c
      where c.id = class_id and c.user_id = (select auth.uid())
    )
  );

create policy preschool_attendance_owner_read on public.preschool_attendance
  for select to authenticated
  using (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.preschool_classes c
      where c.id = class_id and c.user_id = (select auth.uid())
    )
    and exists (
      select 1 from public.preschool_children ch
      where ch.id = child_id and ch.class_id = class_id and ch.user_id = (select auth.uid())
    )
  );
create policy preschool_attendance_owner_insert on public.preschool_attendance
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.preschool_classes c
      where c.id = class_id and c.user_id = (select auth.uid())
    )
    and exists (
      select 1 from public.preschool_children ch
      where ch.id = child_id and ch.class_id = class_id and ch.user_id = (select auth.uid())
    )
  );
create policy preschool_attendance_owner_update on public.preschool_attendance
  for update to authenticated
  using (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.preschool_classes c
      where c.id = class_id and c.user_id = (select auth.uid())
    )
  )
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.preschool_classes c
      where c.id = class_id and c.user_id = (select auth.uid())
    )
  );
