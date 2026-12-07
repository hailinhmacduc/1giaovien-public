-- Immutable, server-only canonical subject assignments for imported SGK rows
-- whose frozen source identity used a generic subject such as "Môn học khác".
-- The source subject remains untouched; search and grounding resolve this
-- additive authority only after rechecking the frozen textbook identity.

create table public.textbook_catalog_subject_assignments (
  textbook_id uuid primary key references public.textbooks(id),
  source_subject_id uuid not null references public.subjects(id),
  canonical_subject_id uuid not null references public.subjects(id),
  evidence_kind text not null check (
    evidence_kind in ('source_filename', 'lesson_catalog', 'source_and_catalog')
  ),
  evidence_hash text not null check (evidence_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default statement_timestamp(),
  check (source_subject_id <> canonical_subject_id)
);

create index textbook_catalog_subject_assignments_canonical_idx
  on public.textbook_catalog_subject_assignments(canonical_subject_id, textbook_id);

create or replace function private.enforce_textbook_catalog_subject_assignment()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  current_source_subject_id uuid;
  canonical_slug text;
begin
  if tg_op in ('UPDATE', 'DELETE') then
    raise exception 'textbook_catalog_subject_assignment_immutable';
  end if;

  select textbook.subject_id
    into current_source_subject_id
    from public.textbooks textbook
   where textbook.id = new.textbook_id;
  if current_source_subject_id is null
    or current_source_subject_id is distinct from new.source_subject_id then
    raise exception 'textbook_catalog_subject_source_mismatch';
  end if;

  select subject.slug
    into canonical_slug
    from public.subjects subject
   where subject.id = new.canonical_subject_id;
  if canonical_slug is null or canonical_slug = 'mon-hoc-khac' then
    raise exception 'textbook_catalog_canonical_subject_invalid';
  end if;
  return new;
end;
$$;

revoke all on function private.enforce_textbook_catalog_subject_assignment()
  from public, anon, authenticated, service_role;

create trigger t_textbook_catalog_subject_assignments_integrity
  before insert or update or delete on public.textbook_catalog_subject_assignments
  for each row execute function private.enforce_textbook_catalog_subject_assignment();

alter table public.textbook_catalog_subject_assignments enable row level security;
alter table public.textbook_catalog_subject_assignments force row level security;

revoke all on table public.textbook_catalog_subject_assignments
  from public, anon, authenticated, service_role;
grant select, insert on table public.textbook_catalog_subject_assignments to service_role;

comment on table public.textbook_catalog_subject_assignments is
  'Immutable server-only canonical subject authority for frozen imported textbook identities.';

notify pgrst, 'reload schema';
