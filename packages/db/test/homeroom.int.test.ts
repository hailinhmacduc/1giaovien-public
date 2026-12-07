import { describe, it, expect } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { admin, makeTeacher } from "./helpers.js";

/**
 * Integration tests for the Sổ chủ nhiệm schema, RLS and transactional RPCs
 * (spec docs/12 Test Plan). Runs against the real local Supabase Postgres via
 * the RLS-bound anon client returned by makeTeacher — so every RPC executes as
 * the signed-in teacher and policies apply exactly as in production.
 */
describe("homeroom RPC + RLS", () => {
  let sampleClassSequence = 0;

  async function createSampleClass(client: Awaited<ReturnType<typeof makeTeacher>>["client"]) {
    const studentCodeSuffix = ++sampleClassSequence;
    const payload = {
      name: "6A1",
      grade_level: "6",
      school_year: "2026-2027",
      groups: [{ name: "Tổ 1", sort_order: 0 }, { name: "Tổ 2", sort_order: 1 }],
      students: [
        { full_name: "Nguyễn Văn A", student_code: `MS001_${studentCodeSuffix}`, gender: "male", group: "Tổ 1", role_code: "lop_truong" },
        { full_name: "Trần Thị B", student_code: `MS002_${studentCodeSuffix}`, gender: "female", group: "Tổ 2" },
      ],
      competition_rules: [{ name: "Điểm 10", category: "học tập", allowed_scope: "student", default_points: 5 }],
      settings: [{ key: "alert_thresholds", value: { watch: 30, medium: 50, high: 70, critical: 85 } }],
    };
    const { data, error } = await client.rpc("homeroom_create_class", { payload });
    expect(error).toBeNull();
    return data as string;
  }

  it("create-class wizard creates class + memberships + groups + rules + settings atomically", async () => {
    const a = await makeTeacher(`hr_a_${Date.now()}@t.test`);
    const classId = await createSampleClass(a.client);
    expect(classId).toBeTruthy();

    const [{ count: members }, { count: groups }, { count: rules }, { count: settings }] = await Promise.all([
      a.client.from("homeroom_class_memberships").select("id", { count: "exact", head: true }).eq("class_id", classId),
      a.client.from("homeroom_groups").select("id", { count: "exact", head: true }).eq("class_id", classId),
      a.client.from("homeroom_competition_rules").select("id", { count: "exact", head: true }).eq("class_id", classId),
      a.client.from("homeroom_settings").select("id", { count: "exact", head: true }).eq("class_id", classId),
    ]);
    expect(members).toBe(2);
    expect(groups).toBe(2);
    expect(rules).toBe(1);
    expect(settings).toBe(1);
  });

  it("RLS: another teacher cannot read the class or its students", async () => {
    const a = await makeTeacher(`hr_a2_${Date.now()}@t.test`);
    const b = await makeTeacher(`hr_b2_${Date.now()}@t.test`);
    const classId = await createSampleClass(a.client);

    const asA = await a.client.from("homeroom_classes").select("id").eq("id", classId);
    const asB = await b.client.from("homeroom_classes").select("id").eq("id", classId);
    expect(asA.data?.length).toBe(1);
    expect(asB.data?.length).toBe(0);

    // B cannot see A's students via the memberships/roster either.
    const bMembers = await b.client.from("homeroom_class_memberships").select("id").eq("class_id", classId);
    expect(bMembers.data?.length).toBe(0);
  });

  it("batch attendance save is idempotent (one record per student per day)", async () => {
    const a = await makeTeacher(`hr_att_${Date.now()}@t.test`);
    const classId = await createSampleClass(a.client);
    const { data: members } = await a.client.from("homeroom_class_memberships").select("student_id").eq("class_id", classId);
    const records = (members ?? []).map((m) => ({ student_id: m.student_id, status: "present" }));

    const first = await a.client.rpc("homeroom_save_attendance", { p_class_id: classId, p_date: "2026-09-01", p_session_code: "day", p_records: records });
    expect(first.error).toBeNull();
    // Re-save with a changed status — must update in place, not duplicate.
    const changed = records.map((r, i) => (i === 0 ? { ...r, status: "late", late_minutes: 5 } : r));
    const second = await a.client.rpc("homeroom_save_attendance", { p_class_id: classId, p_date: "2026-09-01", p_session_code: "day", p_records: changed });
    expect(second.error).toBeNull();

    const { data: session } = await a.client.from("homeroom_attendance_sessions").select("id").eq("class_id", classId).eq("attendance_date", "2026-09-01").single();
    const { data: recs } = await a.client.from("homeroom_attendance_records").select("status").eq("session_id", session!.id);
    expect(recs?.length).toBe(2); // idempotent: still 2, not 4
    expect(recs?.filter((r) => r.status === "late").length).toBe(1);
  });

  it("event ledger records and reverses with an audited correction (no silent rewrite)", async () => {
    const a = await makeTeacher(`hr_ev_${Date.now()}@t.test`);
    const classId = await createSampleClass(a.client);
    const { data: group } = await a.client.from("homeroom_groups").select("id").eq("class_id", classId).limit(1).single();

    const rec = await a.client.rpc("homeroom_record_event", {
      payload: { class_id: classId, category: "competition", target_scope: "group", group_id: group!.id, points_delta: 10, description: "Vệ sinh tốt" },
    });
    expect(rec.error).toBeNull();
    const eventId = rec.data as string;

    const rev = await a.client.rpc("homeroom_reverse_event", { p_event_id: eventId, p_reason: "Ghi nhầm" });
    expect(rev.error).toBeNull();

    const { data: events } = await a.client.from("homeroom_events").select("points_delta, reversed_event_id").eq("class_id", classId);
    expect(events?.length).toBe(2); // original + reversal, original preserved
    const net = (events ?? []).reduce((s, e) => s + Number(e.points_delta ?? 0), 0);
    expect(net).toBe(0); // +10 and -10 cancel
  });

  it("seat swap respects the one-active-seat-per-student unique index", async () => {
    const a = await makeTeacher(`hr_seat_${Date.now()}@t.test`);
    const classId = await createSampleClass(a.client);
    const { data: members } = await a.client.from("homeroom_class_memberships").select("student_id").eq("class_id", classId);
    const [s1, s2] = (members ?? []).map((m) => m.student_id);

    const { data: layout } = await a.client.from("homeroom_seating_layouts").insert({ class_id: classId, school_year: "2026-2027", name: "Sơ đồ 1" }).select("id").single();
    await a.client.from("homeroom_seats").insert([
      { layout_id: layout!.id, row_no: 1, col_no: 1, student_id: s1 },
      { layout_id: layout!.id, row_no: 1, col_no: 2, student_id: s2 },
    ]);

    const swap = await a.client.rpc("homeroom_swap_seats", { p_layout_id: layout!.id, p_student_a: s1, p_student_b: s2 });
    expect(swap.error).toBeNull();

    const { data: seats } = await a.client.from("homeroom_seats").select("row_no, col_no, student_id").eq("layout_id", layout!.id).order("col_no");
    expect(seats?.find((s) => s.col_no === 1)?.student_id).toBe(s2);
    expect(seats?.find((s) => s.col_no === 2)?.student_id).toBe(s1);
  });

  it("creates, updates, and photographs a detailed student profile atomically", async () => {
    const teacher = await makeTeacher(`hr_intake_${Date.now()}@t.test`);
    const classId = await createSampleClass(teacher.client);
    const { data: groups } = await teacher.client
      .from("homeroom_groups")
      .select("id")
      .eq("class_id", classId)
      .order("sort_order");
    const [firstGroup, secondGroup] = groups ?? [];

    const created = await teacher.client.rpc("homeroom_add_student", {
      p_class_id: classId,
      p_profile: {
        full_name: "Nguyễn Minh Anh",
        nickname: "Anh",
        identifying_features: "Đeo kính",
        contact_address: "Huế",
        group_id: firstGroup!.id,
        guardians: [
          { full_name: "Nguyễn Văn Minh", relationship: "father", phone: "0900000000", is_primary: true },
          { full_name: "Trần Thị Lan", relationship: "mother", phone: "0900000000", is_emergency: true },
        ],
      },
    });
    expect(created.error).toBeNull();
    const studentId = created.data as string;

    const [{ data: student }, { data: memberships }, { data: groupMemberships }, { data: guardians }] = await Promise.all([
      teacher.client
        .from("homeroom_students")
        .select("full_name, nickname, identifying_features, contact_address, photo_path")
        .eq("id", studentId)
        .single(),
      teacher.client
        .from("homeroom_class_memberships")
        .select("id")
        .eq("class_id", classId)
        .eq("student_id", studentId)
        .eq("status", "active"),
      teacher.client
        .from("homeroom_group_memberships")
        .select("group_id")
        .eq("student_id", studentId)
        .is("ended_at", null),
      teacher.client.from("homeroom_guardians").select("id").eq("student_id", studentId),
    ]);
    expect(student).toMatchObject({
      full_name: "Nguyễn Minh Anh",
      nickname: "Anh",
      identifying_features: "Đeo kính",
      contact_address: "Huế",
      photo_path: null,
    });
    expect(memberships).toHaveLength(1);
    expect(groupMemberships).toEqual([{ group_id: firstGroup!.id }]);
    expect(guardians).toHaveLength(2);

    const saved = await teacher.client.rpc("homeroom_save_student_profile", {
      p_class_id: classId,
      p_student_id: studentId,
      p_profile: {
        full_name: "Nguyễn Minh Anh",
        nickname: "Minh Anh",
        identifying_features: "Đeo kính gọng xanh",
        contact_address: "Đà Nẵng",
        group_id: secondGroup!.id,
      },
    });
    expect(saved.error).toBeNull();

    const firstPhotoPath = `students/${teacher.orgId}/${studentId}/11111111-1111-4111-8111-111111111111.webp`;
    const secondPhotoPath = `students/${teacher.orgId}/${studentId}/22222222-2222-4222-8222-222222222222.webp`;
    const firstPhoto = await teacher.client.rpc("homeroom_set_student_photo_path", {
      p_class_id: classId,
      p_student_id: studentId,
      p_photo_path: firstPhotoPath,
    });
    expect(firstPhoto.error).toBeNull();
    expect(firstPhoto.data).toBeNull();
    const secondPhoto = await teacher.client.rpc("homeroom_set_student_photo_path", {
      p_class_id: classId,
      p_student_id: studentId,
      p_photo_path: secondPhotoPath,
    });
    expect(secondPhoto.error).toBeNull();
    expect(secondPhoto.data).toBe(firstPhotoPath);

    const { data: updatedStudent } = await teacher.client
      .from("homeroom_students")
      .select("nickname, identifying_features, contact_address, photo_path")
      .eq("id", studentId)
      .single();
    expect(updatedStudent).toEqual({
      nickname: "Minh Anh",
      identifying_features: "Đeo kính gọng xanh",
      contact_address: "Đà Nẵng",
      photo_path: secondPhotoPath,
    });
    const { data: activeGroups } = await teacher.client
      .from("homeroom_group_memberships")
      .select("group_id")
      .eq("student_id", studentId)
      .is("ended_at", null);
    expect(activeGroups).toEqual([{ group_id: secondGroup!.id }]);
  });

  it("denies unrelated teachers and groups outside the target class", async () => {
    const teacher = await makeTeacher(`hr_intake_owner_${Date.now()}@t.test`);
    const unrelated = await makeTeacher(`hr_intake_other_${Date.now()}@t.test`);
    const classId = await createSampleClass(teacher.client);
    const otherClassId = await createSampleClass(teacher.client);
    const { data: foreignGroup } = await teacher.client
      .from("homeroom_groups")
      .select("id")
      .eq("class_id", otherClassId)
      .limit(1)
      .single();

    const unauthorized = await unrelated.client.rpc("homeroom_add_student", {
      p_class_id: classId,
      p_profile: { full_name: "Không được phép" },
    });
    expect(unauthorized.error).not.toBeNull();

    const crossClassGroup = await teacher.client.rpc("homeroom_add_student", {
      p_class_id: classId,
      p_profile: { full_name: "Sai tổ", group_id: foreignGroup!.id },
    });
    expect(crossClassGroup.error).not.toBeNull();
  });

  it("rejects a save that would alter an active group membership from another class", async () => {
    const teacher = await makeTeacher(`hr_group_scope_${Date.now()}@t.test`);
    const classA = await createSampleClass(teacher.client);
    const classB = await createSampleClass(teacher.client);
    const [{ data: groupsA }, { data: groupsB }] = await Promise.all([
      teacher.client.from("homeroom_groups").select("id").eq("class_id", classA).order("sort_order"),
      teacher.client.from("homeroom_groups").select("id").eq("class_id", classB).order("sort_order"),
    ]);
    const added = await teacher.client.rpc("homeroom_add_student", {
      p_class_id: classA,
      p_profile: { full_name: "Học sinh liên lớp", group_id: groupsA![0]!.id },
    });
    expect(added.error).toBeNull();
    const studentId = added.data as string;

    const membership = await teacher.client
      .from("homeroom_class_memberships")
      .insert({ class_id: classB, student_id: studentId, status: "active" });
    expect(membership.error).toBeNull();
    const closeClassAGroup = await teacher.client
      .from("homeroom_group_memberships")
      .update({ ended_at: new Date().toISOString() })
      .eq("student_id", studentId)
      .is("ended_at", null);
    expect(closeClassAGroup.error).toBeNull();
    const classBGroup = await teacher.client
      .from("homeroom_group_memberships")
      .insert({ group_id: groupsB![0]!.id, student_id: studentId, created_by: teacher.userId });
    expect(classBGroup.error).toBeNull();

    const saved = await teacher.client.rpc("homeroom_save_student_profile", {
      p_class_id: classA,
      p_student_id: studentId,
      p_profile: { full_name: "Học sinh liên lớp", group_id: groupsA![1]!.id },
    });
    expect(saved.error).not.toBeNull();
    const { data: activeGroups } = await teacher.client
      .from("homeroom_group_memberships")
      .select("group_id, homeroom_groups!inner(class_id)")
      .eq("student_id", studentId)
      .is("ended_at", null);
    expect(activeGroups).toHaveLength(1);
    expect(activeGroups?.[0]?.group_id).toBe(groupsB![0]!.id);
  });

  it("denies same-org non-managers direct profile writes and all student-profile RPCs", async () => {
    const manager = await makeTeacher(`hr_manager_${Date.now()}@t.test`);
    const nonManager = await makeTeacher(`hr_member_${Date.now()}@t.test`);
    const member = await admin.from("organization_members").insert({
      organization_id: manager.orgId,
      user_id: nonManager.userId,
      role: "teacher",
    });
    expect(member.error).toBeNull();
    const classId = await createSampleClass(manager.client);
    const { data: group } = await manager.client
      .from("homeroom_groups")
      .select("id")
      .eq("class_id", classId)
      .limit(1)
      .single();
    const added = await manager.client.rpc("homeroom_add_student", {
      p_class_id: classId,
      p_profile: {
        full_name: "Học sinh cần bảo vệ",
        group_id: group!.id,
        guardians: [{ full_name: "Phụ huynh", is_primary: true }],
      },
    });
    expect(added.error).toBeNull();
    const studentId = added.data as string;
    const { data: guardian } = await manager.client
      .from("homeroom_guardians")
      .select("id")
      .eq("student_id", studentId)
      .single();

    const directStudent = await nonManager.client
      .from("homeroom_students")
      .update({ nickname: "Không được phép", photo_path: "forbidden.webp" })
      .eq("id", studentId)
      .select("id");
    const directGuardian = await nonManager.client
      .from("homeroom_guardians")
      .update({ phone: "0900000000" })
      .eq("id", guardian!.id)
      .select("id");
    const add = await nonManager.client.rpc("homeroom_add_student", {
      p_class_id: classId,
      p_profile: { full_name: "Không được phép" },
    });
    const save = await nonManager.client.rpc("homeroom_save_student_profile", {
      p_class_id: classId,
      p_student_id: studentId,
      p_profile: { full_name: "Không được phép" },
    });
    const photo = await nonManager.client.rpc("homeroom_set_student_photo_path", {
      p_class_id: classId,
      p_student_id: studentId,
      p_photo_path: "forbidden.webp",
    });
    expect({
      directStudentDenied: directStudent.error !== null || (directStudent.data?.length ?? 0) === 0,
      directGuardianDenied: directGuardian.error !== null || (directGuardian.data?.length ?? 0) === 0,
      addDenied: add.error !== null,
      saveDenied: save.error !== null,
      photoDenied: photo.error !== null,
    }).toEqual({
      directStudentDenied: true,
      directGuardianDenied: true,
      addDenied: true,
      saveDenied: true,
      photoDenied: true,
    });
  });

  it("preflights a manager's active student photo update without granting a same-org reader storage authority", async () => {
    const manager = await makeTeacher(`hr_photo_manager_${Date.now()}@t.test`);
    const reader = await makeTeacher(`hr_photo_reader_${Date.now()}@t.test`);
    expect((await admin.from("organization_members").insert({
      organization_id: manager.orgId,
      user_id: reader.userId,
      role: "teacher",
    })).error).toBeNull();
    const classId = await createSampleClass(manager.client);
    const { data: membership } = await manager.client
      .from("homeroom_class_memberships")
      .select("student_id")
      .eq("class_id", classId)
      .limit(1)
      .single();
    const studentId = membership!.student_id;

    const managerPreflight = await manager.client.rpc("homeroom_preflight_student_photo_update", {
      p_class_id: classId,
      p_student_id: studentId,
    });
    const readerPreflight = await reader.client.rpc("homeroom_preflight_student_photo_update", {
      p_class_id: classId,
      p_student_id: studentId,
    });
    const missingStudent = await manager.client.rpc("homeroom_preflight_student_photo_update", {
      p_class_id: classId,
      p_student_id: "00000000-0000-4000-8000-000000000000",
    });

    expect(managerPreflight).toMatchObject({ data: manager.orgId, error: null });
    expect(readerPreflight.error?.code).toBe("42501");
    expect(missingStudent.error?.code).toBe("P0002");
  });

  it("rejects direct and foreign photo paths while preserving the manager-owned generated path RPC", async () => {
    const manager = await makeTeacher(`hr_photo_path_manager_${Date.now()}@t.test`);
    const classId = await createSampleClass(manager.client);
    const { data: membership } = await manager.client
      .from("homeroom_class_memberships")
      .select("student_id")
      .eq("class_id", classId)
      .limit(1)
      .single();
    const studentId = membership!.student_id;
    const foreignPath = "students/44444444-4444-4444-8444-444444444444/55555555-5555-4555-8555-555555555555/66666666-6666-4666-8666-666666666666.png";
    const directOwnedPath = `students/${manager.orgId}/${studentId}/66666666-6666-4666-8666-666666666666.png`;
    const ownedPath = `students/${manager.orgId}/${studentId}/77777777-7777-4777-8777-777777777777.png`;

    const direct = await manager.client
      .from("homeroom_students")
      .update({ photo_path: foreignPath })
      .eq("id", studentId)
      .select("id");
    const directOwned = await manager.client
      .from("homeroom_students")
      .update({ photo_path: directOwnedPath })
      .eq("id", studentId)
      .select("id");
    const foreignRpc = await manager.client.rpc("homeroom_set_student_photo_path", {
      p_class_id: classId,
      p_student_id: studentId,
      p_photo_path: foreignPath,
    });
    const ownedRpc = await manager.client.rpc("homeroom_set_student_photo_path", {
      p_class_id: classId,
      p_student_id: studentId,
      p_photo_path: ownedPath,
    });

    expect(direct.error).not.toBeNull();
    expect(directOwned.error).toBeNull();
    expect(foreignRpc.error?.code).toBe("22023");
    expect(ownedRpc).toMatchObject({ data: directOwnedPath, error: null });
  });

  it("rejects multiple primary guardians atomically on add and save", async () => {
    const teacher = await makeTeacher(`hr_primary_${Date.now()}@t.test`);
    const classId = await createSampleClass(teacher.client);
    const rejectedAdd = await teacher.client.rpc("homeroom_add_student", {
      p_class_id: classId,
      p_profile: {
        full_name: "Không thể có hai phụ huynh chính",
        guardians: [
          { full_name: "Phụ huynh một", is_primary: true },
          { full_name: "Phụ huynh hai", is_primary: true },
        ],
      },
    });
    expect(rejectedAdd.error).not.toBeNull();
    expect(rejectedAdd.error?.code).toBe("22023");
    const { data: addRollback } = await teacher.client
      .from("homeroom_students")
      .select("id")
      .eq("full_name", "Không thể có hai phụ huynh chính");
    expect(addRollback).toHaveLength(0);

    const added = await teacher.client.rpc("homeroom_add_student", {
      p_class_id: classId,
      p_profile: {
        full_name: "Chỉ một phụ huynh chính",
        guardians: [{ full_name: "Phụ huynh hiện có", is_primary: true }],
      },
    });
    expect(added.error).toBeNull();
    const rejectedSave = await teacher.client.rpc("homeroom_save_student_profile", {
      p_class_id: classId,
      p_student_id: added.data as string,
      p_profile: {
        full_name: "Chỉ một phụ huynh chính",
        guardians: [
          { full_name: "Phụ huynh thêm một", is_primary: true },
          { full_name: "Phụ huynh thêm hai", is_primary: true },
        ],
      },
    });
    expect(rejectedSave.error).not.toBeNull();
    expect(rejectedSave.error?.code).toBe("22023");
    const { count: primaryCount } = await teacher.client
      .from("homeroom_guardians")
      .select("id", { count: "exact", head: true })
      .eq("student_id", added.data as string)
      .eq("is_primary", true);
    expect(primaryCount).toBe(1);
  });

  it("replaces a profile primary guardian without violating the unique invariant", async () => {
    const teacher = await makeTeacher(`hr_primary_replace_${Date.now()}@t.test`);
    const classId = await createSampleClass(teacher.client);
    const added = await teacher.client.rpc("homeroom_add_student", {
      p_class_id: classId,
      p_profile: {
        full_name: "Đổi phụ huynh chính",
        guardians: [
          { full_name: "Phụ huynh cũ", is_primary: true },
          { full_name: "Phụ huynh mới", is_primary: false },
        ],
      },
    });
    expect(added.error).toBeNull();
    const studentId = added.data as string;
    const { data: guardians } = await teacher.client
      .from("homeroom_guardians")
      .select("id, full_name, is_primary")
      .eq("student_id", studentId)
      .order("created_at");
    const oldPrimary = guardians?.find((guardian) => guardian.full_name === "Phụ huynh cũ");
    const newPrimary = guardians?.find((guardian) => guardian.full_name === "Phụ huynh mới");

    const saved = await teacher.client.rpc("homeroom_save_student_profile", {
      p_class_id: classId,
      p_student_id: studentId,
      p_profile: {
        full_name: "Đổi phụ huynh chính",
        guardians: [
          { id: newPrimary!.id, full_name: "Phụ huynh mới", is_primary: true },
          { id: oldPrimary!.id, full_name: "Phụ huynh cũ", is_primary: false },
        ],
      },
    });
    expect(saved.error).toBeNull();
    const { data: primaries } = await teacher.client
      .from("homeroom_guardians")
      .select("id")
      .eq("student_id", studentId)
      .eq("is_primary", true);
    expect(primaries).toEqual([{ id: newPrimary!.id }]);
  });

  it("allows a manager to directly promote one guardian and demotes the prior primary", async () => {
    const teacher = await makeTeacher(`hr_primary_direct_${Date.now()}@t.test`);
    const classId = await createSampleClass(teacher.client);
    const added = await teacher.client.rpc("homeroom_add_student", {
      p_class_id: classId,
      p_profile: {
        full_name: "Đổi phụ huynh chính trực tiếp",
        guardians: [
          { full_name: "Phụ huynh cũ", is_primary: true },
          { full_name: "Phụ huynh mới", is_primary: false },
        ],
      },
    });
    expect(added.error).toBeNull();
    const studentId = added.data as string;
    const { data: guardians } = await teacher.client
      .from("homeroom_guardians")
      .select("id, full_name")
      .eq("student_id", studentId);
    const oldPrimary = guardians?.find((guardian) => guardian.full_name === "Phụ huynh cũ");
    const newPrimary = guardians?.find((guardian) => guardian.full_name === "Phụ huynh mới");

    const promoted = await teacher.client
      .from("homeroom_guardians")
      .update({ is_primary: true })
      .eq("id", newPrimary!.id)
      .select("id, is_primary")
      .single();
    expect(promoted.error).toBeNull();
    const { data: primaryRows } = await teacher.client
      .from("homeroom_guardians")
      .select("id")
      .eq("student_id", studentId)
      .eq("is_primary", true);
    expect(primaryRows).toEqual([{ id: newPrimary!.id }]);
    const { data: demoted } = await teacher.client
      .from("homeroom_guardians")
      .select("is_primary")
      .eq("id", oldPrimary!.id)
      .single();
    expect(demoted?.is_primary).toBe(false);
  });

  it("denies same-org non-managers orphan student inserts while preserving the manager RPC", async () => {
    const manager = await makeTeacher(`hr_insert_manager_${Date.now()}@t.test`);
    const nonManager = await makeTeacher(`hr_insert_member_${Date.now()}@t.test`);
    const member = await admin.from("organization_members").insert({
      organization_id: manager.orgId,
      user_id: nonManager.userId,
      role: "teacher",
    });
    expect(member.error).toBeNull();
    const classId = await createSampleClass(manager.client);

    const directInsert = await nonManager.client
      .from("homeroom_students")
      .insert({ organization_id: manager.orgId, full_name: "PII mồ côi không được phép" })
      .select("id");
    expect(directInsert.error).not.toBeNull();
    const { data: orphanRows } = await manager.client
      .from("homeroom_students")
      .select("id")
      .eq("full_name", "PII mồ côi không được phép");
    expect(orphanRows).toHaveLength(0);

    // The privileged helper is deliberately in the unexposed private schema:
    // even a manager cannot invoke it through PostgREST instead of the public
    // SECURITY INVOKER RPC that supplies the supported boundary.
    const privateHelper = await manager.client
      .schema("private")
      .rpc("homeroom_insert_student_for_managed_class", {
        p_class_id: classId,
        p_profile: { full_name: "Không được gọi helper riêng" },
      });
    expect(privateHelper.error).not.toBeNull();

    const created = await manager.client.rpc("homeroom_add_student", {
      p_class_id: classId,
      p_profile: { full_name: "Học sinh qua RPC quản lý" },
    });
    expect(created.error).toBeNull();
    const { data: membership } = await manager.client
      .from("homeroom_class_memberships")
      .select("id")
      .eq("class_id", classId)
      .eq("student_id", created.data as string)
      .eq("status", "active");
    expect(membership).toHaveLength(1);
  });

  it("does not expose detailed student mutation RPCs to anonymous callers", async () => {
    const anonymous = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth: { autoRefreshToken: false, persistSession: false } },
    );
    const classId = "11111111-1111-4111-8111-111111111111";
    const studentId = "22222222-2222-4222-8222-222222222222";

    const results = await Promise.all([
      anonymous.rpc("homeroom_add_student", { p_class_id: classId, p_profile: {} }),
      anonymous.rpc("homeroom_save_student_profile", { p_class_id: classId, p_student_id: studentId, p_profile: {} }),
      anonymous.rpc("homeroom_set_student_photo_path", { p_class_id: classId, p_student_id: studentId, p_photo_path: "students/x/y/z.png" }),
      anonymous.rpc("homeroom_preflight_student_photo_update", { p_class_id: classId, p_student_id: studentId }),
    ]);

    for (const result of results) {
      expect(result.error?.message).toMatch(/permission denied for function/i);
    }
  });
});
