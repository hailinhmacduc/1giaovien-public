import type { SupabaseClient } from "@supabase/supabase-js";
import type { HomeroomAttentionItem, HomeroomSummary } from "./today-model.js";

/**
 * Tóm tắt lớp chủ nhiệm cho dashboard.
 *
 * Cố ý KHÔNG dùng `getClassOverview` (trang Tổng quan lớp): hàm đó đọc 300 sự
 * kiện thi đua và toàn bộ sổ điểm để tính điểm trung bình — quá nặng cho một
 * trang mở mỗi sáng. Ở đây chỉ lấy đúng những con số thẻ dashboard hiển thị,
 * và "hôm nay" là ngày Việt Nam (overview.ts dùng ngày UTC).
 */

type Row = Record<string, unknown>;

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const last = parts[parts.length - 1] ?? "";
  const previous = parts.length > 1 ? parts[parts.length - 2] ?? "" : "";
  return `${previous.charAt(0)}${last.charAt(0)}`.toUpperCase() || "HS";
}

function unwrap<T>(result: { data: T | null; error: unknown }): T | null {
  if (result.error) throw result.error;
  return result.data;
}

export async function listTeacherHomeroomClasses(
  db: SupabaseClient, userId: string,
): Promise<Array<{ id: string; name: string; room: string | null; schoolYear: string }>> {
  const rows = unwrap(await db
    .from("homeroom_classes").select("id, name, room, school_year")
    .eq("homeroom_teacher_id", userId).eq("status", "active")
    .order("created_at", { ascending: true })) as Row[] | null;
  return (rows ?? []).map((row) => ({
    id: String(row.id),
    name: String(row.name ?? ""),
    room: typeof row.room === "string" && row.room ? row.room : null,
    schoolYear: String(row.school_year ?? ""),
  }));
}

export async function loadHomeroomSummary(
  db: SupabaseClient,
  klass: { id: string; name: string; room: string | null; schoolYear: string },
  options: { today: string; weekStartUtc: string },
): Promise<HomeroomSummary> {
  const classId = klass.id;
  const [members, session, cases, casesCount, meeting, fundItem, groups, events] = await Promise.all([
    db.from("homeroom_class_memberships").select("student_id").eq("class_id", classId).eq("status", "active"),
    db.from("homeroom_attendance_sessions").select("id")
      .eq("class_id", classId).eq("attendance_date", options.today).eq("session_code", "day").maybeSingle(),
    db.from("homeroom_alert_cases").select("id, student_id, risk_level, risk_score, reasons")
      .eq("class_id", classId).neq("status", "resolved").order("risk_score", { ascending: false }).limit(3),
    db.from("homeroom_alert_cases").select("id", { count: "exact", head: true })
      .eq("class_id", classId).neq("status", "resolved"),
    db.from("homeroom_parent_meetings").select("meeting_date, title")
      .eq("class_id", classId).gte("meeting_date", options.today).order("meeting_date", { ascending: true }).limit(1),
    db.from("homeroom_fund_items").select("id, name, amount, homeroom_fund_payments(paid_amount)")
      .eq("class_id", classId).order("created_at", { ascending: false }).limit(1),
    db.from("homeroom_groups").select("id, name").eq("class_id", classId),
    db.from("homeroom_events").select("group_id, points_delta")
      .eq("class_id", classId).gte("occurred_at", options.weekStartUtc).not("group_id", "is", null).limit(1000),
  ]);

  const studentIds = ((unwrap(members) as Row[] | null) ?? []).map((row) => String(row.student_id));
  const caseRows = (unwrap(cases) as Row[] | null) ?? [];
  if (casesCount.error) throw casesCount.error;

  let attendanceRows: Row[] = [];
  const sessionRow = unwrap(session) as Row | null;
  if (sessionRow?.id) {
    attendanceRows = (unwrap(await db
      .from("homeroom_attendance_records").select("student_id, status")
      .eq("session_id", String(sessionRow.id))) as Row[] | null) ?? [];
  }

  const absentRows = attendanceRows.filter((row) => row.status === "excused_absent" || row.status === "unexcused_absent");
  const nameIds = [...new Set([...absentRows, ...caseRows].map((row) => String(row.student_id)))];
  const nameById = new Map<string, string>();
  if (nameIds.length > 0) {
    const students = (unwrap(await db.from("homeroom_students").select("id, full_name").in("id", nameIds)) as Row[] | null) ?? [];
    for (const student of students) nameById.set(String(student.id), String(student.full_name ?? "Học sinh"));
  }

  const attendance = attendanceRows.length === 0 ? null : {
    present: attendanceRows.filter((row) => row.status === "present" || row.status === "early_leave").length,
    late: attendanceRows.filter((row) => row.status === "late").length,
    excusedAbsent: attendanceRows.filter((row) => row.status === "excused_absent").length,
    unexcusedAbsent: attendanceRows.filter((row) => row.status === "unexcused_absent").length,
    total: attendanceRows.length,
    absentees: absentRows.map((row) => ({
      name: nameById.get(String(row.student_id)) ?? "Học sinh",
      excused: row.status === "excused_absent",
    })),
  };

  const attention: HomeroomAttentionItem[] = caseRows.map((row) => {
    const reasons = Array.isArray(row.reasons) ? row.reasons as Array<{ detail?: unknown }> : [];
    const name = nameById.get(String(row.student_id)) ?? "Học sinh";
    return {
      id: String(row.id),
      studentName: name,
      initials: initialsOf(name),
      reason: typeof reasons[0]?.detail === "string" ? reasons[0].detail : "Cần theo dõi thêm",
      riskLevel: String(row.risk_level ?? "low"),
    };
  });

  const meetingRow = ((unwrap(meeting) as Row[] | null) ?? [])[0];
  const fundRow = ((unwrap(fundItem) as Row[] | null) ?? [])[0];
  let fund: HomeroomSummary["fund"] = null;
  if (fundRow) {
    const amount = Number(fundRow.amount ?? 0);
    const payments = (fundRow.homeroom_fund_payments as Array<{ paid_amount?: unknown }> | null) ?? [];
    // Khoản thu không đặt số tiền (amount = 0): cứ có bản ghi nộp là tính đã nộp.
    const paid = payments.filter((payment) => amount <= 0 || Number(payment.paid_amount ?? 0) >= amount).length;
    fund = { name: String(fundRow.name ?? "Quỹ lớp"), paid, total: studentIds.length };
  }

  const groupName = new Map(((unwrap(groups) as Row[] | null) ?? []).map((row) => [String(row.id), String(row.name ?? "Tổ")]));
  const totals = new Map<string, number>();
  for (const event of (unwrap(events) as Row[] | null) ?? []) {
    const groupId = String(event.group_id);
    totals.set(groupId, (totals.get(groupId) ?? 0) + Number(event.points_delta ?? 0));
  }
  const leader = [...totals.entries()].sort((left, right) => right[1] - left[1])[0];

  return {
    classId,
    name: klass.name,
    room: klass.room,
    schoolYear: klass.schoolYear,
    studentCount: studentIds.length,
    attendance,
    attention,
    attentionTotal: casesCount.count ?? attention.length,
    nextParentMeeting: meetingRow
      ? { date: String(meetingRow.meeting_date), title: typeof meetingRow.title === "string" && meetingRow.title ? meetingRow.title : null }
      : null,
    fund,
    leadingGroup: leader && leader[1] !== 0 ? { name: groupName.get(leader[0]) ?? "Tổ", points: Math.round(leader[1] * 10) / 10 } : null,
  };
}
