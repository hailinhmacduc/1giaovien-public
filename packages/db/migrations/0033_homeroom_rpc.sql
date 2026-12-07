-- Sổ chủ nhiệm — transactional RPCs (docs/06 Transactions, docs/07 workflows).
--
-- All security invoker + search_path=public, exactly like save_teacher_settings
-- (0023): the function runs as the calling teacher so RLS still governs every
-- row it touches. The caller can never spoof organization_id / recorded_by —
-- both are resolved from auth.uid() inside the function. Each function is one
-- transaction: a failure part-way rolls the whole thing back.

-- ---------------------------------------------------------------------------
-- Create-class wizard: class + groups + students + memberships + guardians +
-- roles + competition rules + settings, atomically (docs/07 §1).
-- ---------------------------------------------------------------------------
create function homeroom_create_class(payload jsonb)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_org uuid;
  v_class_id uuid;
  v_group jsonb;
  v_student jsonb;
  v_rule jsonb;
  v_setting jsonb;
  v_student_id uuid;
  v_group_id uuid;
begin
  if v_uid is null then
    raise exception 'homeroom_unauthorized' using errcode = '42501';
  end if;

  select organization_id into v_org
    from organization_members where user_id = v_uid
    order by created_at asc limit 1;
  if v_org is null then
    raise exception 'homeroom_no_organization' using errcode = '42501';
  end if;

  insert into homeroom_classes (
    organization_id, name, grade_level, education_level, school_year, room,
    homeroom_teacher_id, status, notes
  ) values (
    v_org,
    coalesce(payload->>'name', ''),
    payload->>'grade_level',
    payload->>'education_level',
    coalesce(payload->>'school_year', ''),
    payload->>'room',
    v_uid,
    coalesce(payload->>'status', 'active'),
    payload->>'notes'
  ) returning id into v_class_id;

  -- Groups
  for v_group in select * from jsonb_array_elements(coalesce(payload->'groups', '[]'::jsonb))
  loop
    insert into homeroom_groups (class_id, name, color_token, sort_order)
    values (
      v_class_id,
      v_group->>'name',
      v_group->>'color_token',
      coalesce((v_group->>'sort_order')::int, 0)
    );
  end loop;

  -- Students + membership + optional group/guardian/role
  for v_student in select * from jsonb_array_elements(coalesce(payload->'students', '[]'::jsonb))
  loop
    insert into homeroom_students (
      organization_id, student_code, full_name, gender, date_of_birth, email, phone
    ) values (
      v_org,
      nullif(v_student->>'student_code', ''),
      coalesce(v_student->>'full_name', ''),
      nullif(v_student->>'gender', ''),
      nullif(v_student->>'date_of_birth', '')::date,
      nullif(v_student->>'email', ''),
      nullif(v_student->>'phone', '')
    ) returning id into v_student_id;

    insert into homeroom_class_memberships (class_id, student_id)
    values (v_class_id, v_student_id);

    if nullif(v_student->>'group', '') is not null then
      select id into v_group_id from homeroom_groups
        where class_id = v_class_id and name = v_student->>'group';
      if v_group_id is not null then
        insert into homeroom_group_memberships (group_id, student_id, created_by)
        values (v_group_id, v_student_id, v_uid);
      end if;
    end if;

    if nullif(v_student->>'guardian_name', '') is not null then
      insert into homeroom_guardians (organization_id, student_id, full_name, phone, is_primary)
      values (v_org, v_student_id, v_student->>'guardian_name', nullif(v_student->>'guardian_phone', ''), true);
    end if;

    if nullif(v_student->>'role_code', '') is not null then
      insert into homeroom_role_assignments (class_id, student_id, role_code, created_by)
      values (v_class_id, v_student_id, v_student->>'role_code', v_uid);
    end if;
  end loop;

  -- Competition rules
  for v_rule in select * from jsonb_array_elements(coalesce(payload->'competition_rules', '[]'::jsonb))
  loop
    insert into homeroom_competition_rules (
      organization_id, class_id, name, category, allowed_scope, default_points
    ) values (
      v_org, v_class_id,
      v_rule->>'name', v_rule->>'category',
      coalesce(v_rule->>'allowed_scope', 'both'),
      coalesce((v_rule->>'default_points')::numeric, 0)
    );
  end loop;

  -- Settings (org/class scoped)
  for v_setting in select * from jsonb_array_elements(coalesce(payload->'settings', '[]'::jsonb))
  loop
    insert into homeroom_settings (organization_id, class_id, key, value, updated_by)
    values (v_org, v_class_id, v_setting->>'key', v_setting->'value', v_uid);
  end loop;

  insert into homeroom_audit_logs (organization_id, class_id, actor_id, entity_type, entity_id, action, after_data)
  values (v_org, v_class_id, v_uid, 'class', v_class_id::text, 'create', jsonb_build_object('name', payload->>'name'));

  return v_class_id;
end;
$$;
revoke all on function homeroom_create_class(jsonb) from public;
grant execute on function homeroom_create_class(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Bulk student import into an existing class (docs/09 Import).
-- ---------------------------------------------------------------------------
create function homeroom_import_students(p_class_id uuid, p_rows jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_org uuid;
  v_row jsonb;
  v_student_id uuid;
  v_group_id uuid;
  v_count int := 0;
begin
  select organization_id into v_org from homeroom_classes where id = p_class_id;
  if v_org is null then
    raise exception 'homeroom_class_not_found' using errcode = 'P0002';
  end if;

  for v_row in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb))
  loop
    insert into homeroom_students (
      organization_id, student_code, full_name, gender, date_of_birth, email, phone
    ) values (
      v_org,
      nullif(v_row->>'student_code', ''),
      coalesce(v_row->>'full_name', ''),
      nullif(v_row->>'gender', ''),
      nullif(v_row->>'date_of_birth', '')::date,
      nullif(v_row->>'email', ''),
      nullif(v_row->>'phone', '')
    ) returning id into v_student_id;

    insert into homeroom_class_memberships (class_id, student_id)
    values (p_class_id, v_student_id)
    on conflict (class_id, student_id) do nothing;

    if nullif(v_row->>'group', '') is not null then
      select id into v_group_id from homeroom_groups where class_id = p_class_id and name = v_row->>'group';
      if v_group_id is not null then
        insert into homeroom_group_memberships (group_id, student_id, created_by)
        values (v_group_id, v_student_id, v_uid);
      end if;
    end if;

    if nullif(v_row->>'guardian_name', '') is not null then
      insert into homeroom_guardians (organization_id, student_id, full_name, phone, is_primary)
      values (v_org, v_student_id, v_row->>'guardian_name', nullif(v_row->>'guardian_phone', ''), true);
    end if;

    v_count := v_count + 1;
  end loop;

  return jsonb_build_object('imported', v_count);
end;
$$;
revoke all on function homeroom_import_students(uuid, jsonb) from public;
grant execute on function homeroom_import_students(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Idempotent batch attendance save (docs/05 §3, docs/07 §2). One session per
-- (class, date, session_code); records upserted per (session, student).
-- ---------------------------------------------------------------------------
create function homeroom_save_attendance(
  p_class_id uuid, p_date date, p_session_code text, p_records jsonb
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_session_id uuid;
  v_rec jsonb;
begin
  insert into homeroom_attendance_sessions (class_id, attendance_date, session_code, status, saved_by, saved_at)
  values (p_class_id, p_date, coalesce(p_session_code, 'day'), 'saved', v_uid, now())
  on conflict (class_id, attendance_date, session_code)
    do update set status = 'saved', saved_by = v_uid, saved_at = now()
  returning id into v_session_id;

  for v_rec in select * from jsonb_array_elements(coalesce(p_records, '[]'::jsonb))
  loop
    insert into homeroom_attendance_records (
      session_id, student_id, status, arrival_time, late_minutes, reason, note, source, updated_by
    ) values (
      v_session_id,
      (v_rec->>'student_id')::uuid,
      v_rec->>'status',
      nullif(v_rec->>'arrival_time', '')::time,
      nullif(v_rec->>'late_minutes', '')::int,
      nullif(v_rec->>'reason', ''),
      nullif(v_rec->>'note', ''),
      'manual',
      v_uid
    )
    on conflict (session_id, student_id) do update set
      status = excluded.status,
      arrival_time = excluded.arrival_time,
      late_minutes = excluded.late_minutes,
      reason = excluded.reason,
      note = excluded.note,
      updated_by = excluded.updated_by,
      updated_at = now();
  end loop;

  return v_session_id;
end;
$$;
revoke all on function homeroom_save_attendance(uuid, date, text, jsonb) from public;
grant execute on function homeroom_save_attendance(uuid, date, text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Record a homeroom event on the shared ledger (docs/05 §2, docs/04 Screen 12).
-- recorded_by + organization_id are server-derived, never client-supplied.
-- ---------------------------------------------------------------------------
create function homeroom_record_event(payload jsonb)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_class_id uuid := (payload->>'class_id')::uuid;
  v_org uuid;
  v_event_id uuid;
begin
  select organization_id into v_org from homeroom_classes where id = v_class_id;
  if v_org is null then
    raise exception 'homeroom_class_not_found' using errcode = 'P0002';
  end if;

  insert into homeroom_events (
    organization_id, class_id, category, subtype, target_scope, student_id, group_id,
    rule_id, severity, points_delta, description, occurred_at, recorded_by, source, metadata
  ) values (
    v_org, v_class_id,
    payload->>'category',
    nullif(payload->>'subtype', ''),
    payload->>'target_scope',
    nullif(payload->>'student_id', '')::uuid,
    nullif(payload->>'group_id', '')::uuid,
    nullif(payload->>'rule_id', '')::uuid,
    nullif(payload->>'severity', ''),
    nullif(payload->>'points_delta', '')::numeric,
    nullif(payload->>'description', ''),
    coalesce(nullif(payload->>'occurred_at', '')::timestamptz, now()),
    v_uid,
    coalesce(payload->>'source', 'manual'),
    coalesce(payload->'metadata', '{}'::jsonb)
  ) returning id into v_event_id;

  return v_event_id;
end;
$$;
revoke all on function homeroom_record_event(jsonb) from public;
grant execute on function homeroom_record_event(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Reverse a ledger event with an audited correction record (docs/05 §2).
-- ---------------------------------------------------------------------------
create function homeroom_reverse_event(p_event_id uuid, p_reason text)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_src homeroom_events;
  v_new_id uuid;
begin
  select * into v_src from homeroom_events where id = p_event_id;
  if not found then
    raise exception 'homeroom_event_not_found' using errcode = 'P0002';
  end if;
  if v_src.reversed_event_id is not null then
    raise exception 'homeroom_event_already_reversal' using errcode = '22023';
  end if;

  insert into homeroom_events (
    organization_id, class_id, category, subtype, target_scope, student_id, group_id,
    rule_id, severity, points_delta, description, recorded_by, source, reversed_event_id, metadata
  ) values (
    v_src.organization_id, v_src.class_id, v_src.category, v_src.subtype, v_src.target_scope,
    v_src.student_id, v_src.group_id, v_src.rule_id, v_src.severity,
    case when v_src.points_delta is null then null else -v_src.points_delta end,
    coalesce(p_reason, 'Hoàn tác'), v_uid, 'manual', p_event_id,
    jsonb_build_object('reversal_of', p_event_id::text)
  ) returning id into v_new_id;

  return v_new_id;
end;
$$;
revoke all on function homeroom_reverse_event(uuid, text) from public;
grant execute on function homeroom_reverse_event(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Seat move + swap honoring the one-active-seat-per-student unique index
-- (docs/07, docs/04 Screen 13). Null intermediate values avoid a transient
-- collision on the partial unique index.
-- ---------------------------------------------------------------------------
create function homeroom_move_seat(p_layout_id uuid, p_student_id uuid, p_row int, p_col int)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_target_student uuid;
  v_source_seat uuid;
begin
  -- Where is the moving student currently seated (if anywhere) in this layout?
  select id into v_source_seat from homeroom_seats
    where layout_id = p_layout_id and student_id = p_student_id;

  -- Who currently sits in the target seat?
  select student_id into v_target_student from homeroom_seats
    where layout_id = p_layout_id and row_no = p_row and col_no = p_col;

  -- Clear both endpoints first so the unique index never sees a duplicate.
  update homeroom_seats set student_id = null
    where layout_id = p_layout_id and (student_id = p_student_id
      or (row_no = p_row and col_no = p_col));

  -- Seat the moving student in the target.
  update homeroom_seats set student_id = p_student_id
    where layout_id = p_layout_id and row_no = p_row and col_no = p_col;

  -- If the target was occupied, move that student to the moving student's old seat (a swap).
  if v_target_student is not null and v_source_seat is not null then
    update homeroom_seats set student_id = v_target_student where id = v_source_seat;
  end if;
end;
$$;
revoke all on function homeroom_move_seat(uuid, uuid, int, int) from public;
grant execute on function homeroom_move_seat(uuid, uuid, int, int) to authenticated;

create function homeroom_swap_seats(p_layout_id uuid, p_student_a uuid, p_student_b uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_seat_a uuid;
  v_seat_b uuid;
begin
  select id into v_seat_a from homeroom_seats where layout_id = p_layout_id and student_id = p_student_a;
  select id into v_seat_b from homeroom_seats where layout_id = p_layout_id and student_id = p_student_b;
  if v_seat_a is null or v_seat_b is null then
    raise exception 'homeroom_seat_not_found' using errcode = 'P0002';
  end if;

  update homeroom_seats set student_id = null where id in (v_seat_a, v_seat_b);
  update homeroom_seats set student_id = p_student_b where id = v_seat_a;
  update homeroom_seats set student_id = p_student_a where id = v_seat_b;
end;
$$;
revoke all on function homeroom_swap_seats(uuid, uuid, uuid) from public;
grant execute on function homeroom_swap_seats(uuid, uuid, uuid) to authenticated;
