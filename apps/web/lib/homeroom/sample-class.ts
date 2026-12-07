import type { SupabaseClient } from "@supabase/supabase-js";
import {
  DEFAULT_COMPETITION_RULES,
  DEFAULT_ALERT_THRESHOLDS,
  DEFAULT_EVENT_TYPES,
  DEFAULT_NOTIFICATION_TEMPLATES,
  DEFAULT_COMMENT_TEMPLATES,
} from "@soanday/domain/src/homeroom/defaults.js";

/**
 * Generates a fully-populated demo class in the caller's own workspace so a new
 * user can see every screen working like the mockups in one click. This is
 * REAL, editable data (the teacher can rename, edit or archive it) — not a
 * demo-only display. All writes go through the same RLS-bound client + RPCs the
 * normal flows use. Named "Lớp mẫu 6A1" and marked in metadata so it's
 * recognizably sample data.
 */

const HO = ["Nguyễn", "Trần", "Lê", "Phạm", "Hoàng", "Vũ", "Đặng", "Bùi", "Đỗ", "Hồ", "Ngô", "Dương", "Lý", "Phan", "Võ"];
const DEM = ["Văn", "Thị", "Hữu", "Đức", "Minh", "Gia", "Bảo", "Ngọc", "Quang", "Thanh", "Hải", "Anh"];
const TEN = ["An", "Bình", "Châu", "Dũng", "Giang", "Hà", "Hùng", "Khang", "Linh", "Mai", "Nam", "Phong", "Quân", "Sơn", "Trang", "Uyên", "Vy", "Yến", "Khánh", "Lan", "Long", "Ngân", "Phúc", "Quỳnh"];
const pick = (a: string[], i: number) => a[i % a.length];

const STUDENT_COUNT = 36;
const GROUPS = ["Tổ 1", "Tổ 2", "Tổ 3", "Tổ 4"];

export async function createSampleClass(db: SupabaseClient): Promise<string> {
  const stamp = Date.now().toString().slice(-4);
  const students = Array.from({ length: STUDENT_COUNT }, (_, i) => ({
    full_name: `${pick(HO, i * 7 + 1)} ${pick(DEM, i * 3 + 2)} ${pick(TEN, i * 5 + 3)}`,
    student_code: `HM${stamp}${String(i + 1).padStart(2, "0")}`,
    gender: i % 2 === 0 ? "male" : "female",
    group: GROUPS[i % 4],
    role_code: i === 0 ? "lop_truong" : i === 1 ? "lop_pho_hoc_tap" : undefined,
  }));

  const payload = {
    name: "6A1 (mẫu)",
    grade_level: "6",
    education_level: "LOWER_SECONDARY",
    school_year: "2026-2027",
    room: "A2.05",
    notes: "Lớp mẫu do hệ thống tạo để minh họa. Bạn có thể chỉnh sửa hoặc lưu trữ.",
    status: "active",
    groups: GROUPS.map((name, i) => ({ name, color_token: ["brand", "teal", "amber", "violet"][i], sort_order: i })),
    students,
    competition_rules: DEFAULT_COMPETITION_RULES.map((r) => ({ name: r.name, category: r.category, allowed_scope: r.allowedScope, default_points: r.defaultPoints })),
    settings: [
      { key: "alert_thresholds", value: DEFAULT_ALERT_THRESHOLDS },
      { key: "event_types", value: DEFAULT_EVENT_TYPES },
      { key: "notification_templates", value: DEFAULT_NOTIFICATION_TEMPLATES },
      { key: "comment_templates", value: DEFAULT_COMMENT_TEMPLATES },
      { key: "is_sample", value: true },
    ],
  };

  const { data: classId, error } = await db.rpc("homeroom_create_class", { payload });
  if (error) throw error;
  const cls = classId as string;

  // Resolve created students (id + code) to attach dynamic data.
  const { data: memberships } = await db
    .from("homeroom_class_memberships")
    .select("student_id, homeroom_students(id, full_name)")
    .eq("class_id", cls);
  const studentIds = (memberships ?? []).map((m) => m.student_id as string);

  // Attendance: last 3 school days, mostly present with a few absences/late.
  const today = new Date();
  for (let d = 2; d >= 0; d--) {
    const day = new Date(today);
    day.setDate(today.getDate() - d);
    const dateIso = day.toISOString().slice(0, 10);
    const records = studentIds.map((id, i) => {
      const roll = (i + d * 7) % 30;
      const status = roll === 0 ? "unexcused_absent" : roll === 1 ? "excused_absent" : roll === 2 ? "late" : "present";
      // Nghỉ có phép phải có lý do (luật của attendance.ts). Thiếu nó thì lần
      // đầu giáo viên bấm lưu điểm danh trên lớp mẫu sẽ bị từ chối cả buổi.
      return {
        student_id: id,
        status,
        late_minutes: status === "late" ? 5 : null,
        reason: status === "excused_absent" ? "Ốm, có đơn của phụ huynh" : null,
      };
    });
    await db.rpc("homeroom_save_attendance", { p_class_id: cls, p_date: dateIso, p_session_code: "day", p_records: records });
  }

  // Gradebook (Toán / HK1) with policy columns + entries.
  const { data: gb } = await db
    .from("homeroom_gradebooks")
    .insert({ class_id: cls, subject_id: "11111111-1111-1111-1111-111111111111", school_year: "2026-2027", term: "HK1", engine: "SECONDARY_NUMERIC", assessment_mode: "NUMERIC", assessment_policy_version: "VN-MOET-TT27-TT22-2026-08" })
    .select("id")
    .single();
  if (gb?.id) {
    // Policy: TX ×1, giữa kỳ ×2, cuối kỳ ×3.
    const cols = [
      { name: "TX1", assessment_type: "regular", weight: 1, sort_order: 0, kind: "REGULAR", sequence_no: 1, source_type: "ORAL" },
      { name: "TX2", assessment_type: "regular", weight: 1, sort_order: 1, kind: "REGULAR", sequence_no: 2, source_type: "WRITTEN" },
      { name: "GK", assessment_type: "midterm", weight: 2, sort_order: 2, kind: "MIDTERM", sequence_no: null, source_type: null },
      { name: "CK", assessment_type: "final", weight: 3, sort_order: 3, kind: "FINAL", sequence_no: null, source_type: null },
    ].map((c) => ({ ...c, gradebook_id: gb.id, max_score: 10 }));
    const { data: insertedCols } = await db.from("homeroom_grade_columns").insert(cols).select("id, sort_order");
    const entries: Array<{ grade_column_id: string; student_id: string; score: number }> = [];
    for (const col of insertedCols ?? []) {
      studentIds.forEach((sid, i) => {
        const base = 5 + ((i * 3 + (col.sort_order as number) * 2) % 5);
        entries.push({ grade_column_id: col.id as string, student_id: sid, score: Math.max(3, Math.min(10, base)) });
      });
    }
    if (entries.length) await db.from("homeroom_grade_entries").insert(entries);
  }

  // Event ledger (competition + development), via the record-event RPC.
  const evTypes = [
    { category: "achievement", subtype: "Điểm 10", scope: "student", pts: 5 },
    { category: "achievement", subtype: "Phát biểu", scope: "student", pts: 2 },
    { category: "violation", subtype: "Đi muộn", scope: "student", pts: -2 },
    { category: "achievement", subtype: "Vệ sinh tốt", scope: "group", pts: 5 },
    { category: "behavior", subtype: "Ồn ào", scope: "group", pts: -3 },
  ];
  const { data: groups } = await db.from("homeroom_groups").select("id").eq("class_id", cls).order("sort_order");
  const groupIds = (groups ?? []).map((g) => g.id as string);
  for (let k = 0; k < 40; k++) {
    const t = evTypes[k % evTypes.length]!;
    const day = new Date(today);
    day.setDate(today.getDate() - (k % 10));
    await db.rpc("homeroom_record_event", {
      payload: {
        class_id: cls,
        category: t.category,
        subtype: t.subtype,
        target_scope: t.scope,
        student_id: t.scope === "student" ? studentIds[(k * 5) % studentIds.length] : null,
        group_id: t.scope === "group" ? groupIds[k % groupIds.length] : null,
        points_delta: t.pts,
        description: t.subtype,
        occurred_at: day.toISOString(),
      },
    });
  }

  // Two attention cases.
  const orgRow = await db.from("homeroom_classes").select("organization_id").eq("id", cls).single();
  const orgId = orgRow.data?.organization_id as string;
  if (orgId) {
    await db.from("homeroom_alert_cases").insert([
      { organization_id: orgId, class_id: cls, student_id: studentIds[0], risk_score: 72, risk_level: "high", status: "monitoring", reasons: [{ factor: "attendance", points: 18, detail: "Nghỉ nhiều buổi" }, { factor: "academic", points: 24, detail: "Điểm TB thấp" }] },
      { organization_id: orgId, class_id: cls, student_id: studentIds[5], risk_score: 48, risk_level: "watch", status: "detected", reasons: [{ factor: "behavior", points: 12, detail: "Vi phạm nề nếp nhiều lần" }] },
    ]);
  }

  // Seating layout (5x8) filled in roster order.
  const { data: layout } = await db
    .from("homeroom_seating_layouts")
    .insert({ class_id: cls, school_year: "2026-2027", term: "HK1", name: "Sơ đồ mặc định" })
    .select("id")
    .single();
  if (layout?.id) {
    const seats: Array<{ layout_id: string; row_no: number; col_no: number; seat_label: string; student_id: string | null }> = [];
    let si = 0;
    for (let row = 1; row <= 5; row++) {
      for (let col = 1; col <= 8; col++) {
        seats.push({ layout_id: layout.id as string, row_no: row, col_no: col, seat_label: `${row}-${col}`, student_id: studentIds[si] ?? null });
        si++;
      }
    }
    await db.from("homeroom_seats").insert(seats);
  }

  return cls;
}
