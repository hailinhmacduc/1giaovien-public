-- Close Task 9 gate findings without changing the Plan A publication boundary.

create index textbooks_subject_idx on textbooks (subject_id);
create index textbook_units_parent_idx on textbook_units (parent_id);

revoke all on schema private from public, anon, authenticated, service_role;

insert into storage.buckets (id, name, public, allowed_mime_types)
values ('textbooks', 'textbooks', false, array['application/pdf', 'image/png']::text[])
on conflict (id) do update
  set public = excluded.public,
      allowed_mime_types = excluded.allowed_mime_types;
