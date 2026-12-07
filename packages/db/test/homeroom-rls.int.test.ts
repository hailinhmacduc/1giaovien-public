import { describe, it, expect } from "vitest";
import { makeTeacher } from "./helpers.js";

/**
 * Sổ chủ nhiệm RLS + transactional-RPC integration tests (spec docs/12).
 * Exercises the real Supabase policies (0032) and RPCs (0033) through
 * authenticated anon clients: a homeroom teacher can manage their own class,
 * an unrelated teacher is denied, attendance save is idempotent, and the event
 * ledger reversal is append-only.
 */
describe("homeroom RLS + RPCs", () => {
  async function createClassAs(t: Awaited<ReturnType<typeof makeTeacher>>, name: string) {
    const { data, error } = await t.client.rpc("homeroom_create_class", {
      payload: {
        name,
        school_year: "2026-2027",
        grade_level: "6",
        groups: [{ name: "Tổ 1", sort_order: 0 }, { name: "Tổ 2", sort_order: 1 }],
        students: [
          { full_name: "Nguyễn Văn A", student_code: `A_${Date.now()}`, gender: "male", group: "Tổ 1" },
          { full_name: "Trần Thị B", student_code: `B_${Date.now()}`, gender: "female", group: "Tổ 2" },
        ],
        competition_rules: [{ name: "Điểm 10", category: "học tập", allowed_scope: "student", default_points: 5 }],
        settings: [{ key: "alert_thresholds", value: { watch: 30, medium: 50, high: 70, critical: 85 } }],
      },
    });
    if (error) throw error;
    return data as string;
  }

  it("creates a class transactionally and enforces cross-teacher isolation", async () => {
    const a = await makeTeacher(`hra_${Date.now()}@t.test`);
    const b = await makeTeacher(`hrb_${Date.now()}@t.test`);
    const classId = await createClassAs(a, "6A1");

    // A sees their class + roster; B (other org) sees nothing.
    const aClass = await a.client.from("homeroom_classes").select("*").eq("id", classId);
    const bClass = await b.client.from("homeroom_classes").select("*").eq("id", classId);
    expect(aClass.data?.length).toBe(1);
    expect(bClass.data?.length ?? 0).toBe(0);

    const aMembers = await a.client.from("homeroom_class_memberships").select("id, student_id").eq("class_id", classId);
    expect(aMembers.data?.length).toBe(2);
    const bMembers = await b.client.from("homeroom_class_memberships").select("id").eq("class_id", classId);
    expect(bMembers.data?.length ?? 0).toBe(0);

    // B cannot insert a membership into A's class (manage RLS denies).
    const bInsert = await b.client
      .from("homeroom_class_memberships")
      .insert({ class_id: classId, student_id: aMembers.data![0]!.student_id });
    expect(bInsert.error).not.toBeNull();
  });

  it("saves attendance idempotently (one session, records upserted)", async () => {
    const a = await makeTeacher(`hrc_${Date.now()}@t.test`);
    const classId = await createClassAs(a, "6A2");
    const { data: members } = await a.client.from("homeroom_class_memberships").select("student_id").eq("class_id", classId);
    const today = "2026-08-18";
    const records = members!.map((m) => ({ student_id: m.student_id, status: "present" }));

    const s1 = await a.client.rpc("homeroom_save_attendance", { p_class_id: classId, p_date: today, p_session_code: "day", p_records: records });
    expect(s1.error).toBeNull();
    // Second save with an updated status must not create a second session.
    const records2 = members!.map((m, i) => ({ student_id: m.student_id, status: i === 0 ? "late" : "present", late_minutes: i === 0 ? 5 : null }));
    const s2 = await a.client.rpc("homeroom_save_attendance", { p_class_id: classId, p_date: today, p_session_code: "day", p_records: records2 });
    expect(s2.error).toBeNull();
    expect(s2.data).toBe(s1.data); // same session id

    const { data: sessions } = await a.client.from("homeroom_attendance_sessions").select("id").eq("class_id", classId).eq("attendance_date", today);
    expect(sessions?.length).toBe(1);
    const { data: recs } = await a.client.from("homeroom_attendance_records").select("status").eq("session_id", s1.data as string);
    expect(recs?.length).toBe(members!.length);
    expect(recs?.some((r) => r.status === "late")).toBe(true);
  });

  it("records an event and reverses it on an append-only ledger", async () => {
    const a = await makeTeacher(`hrd_${Date.now()}@t.test`);
    const classId = await createClassAs(a, "6A3");
    const { data: members } = await a.client.from("homeroom_class_memberships").select("student_id").eq("class_id", classId);
    const studentId = members![0]!.student_id;

    const rec = await a.client.rpc("homeroom_record_event", {
      payload: { class_id: classId, category: "achievement", target_scope: "student", student_id: studentId, points_delta: 5, description: "Điểm 10" },
    });
    expect(rec.error).toBeNull();
    const eventId = rec.data as string;

    const rev = await a.client.rpc("homeroom_reverse_event", { p_event_id: eventId, p_reason: "Ghi nhầm" });
    expect(rev.error).toBeNull();

    const { data: events } = await a.client.from("homeroom_events").select("id, points_delta, reversed_event_id").eq("class_id", classId).order("created_at");
    expect(events?.length).toBe(2); // original + reversal, nothing deleted
    const reversal = events!.find((e) => e.reversed_event_id === eventId);
    expect(Number(reversal?.points_delta)).toBe(-5);
  });
});
