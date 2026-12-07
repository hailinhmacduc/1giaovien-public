import type { SupabaseClient } from "@supabase/supabase-js";
import { compareVietnameseStudentName, normalizeAttendanceSessionCode, type AttendanceInput, type AttendanceStatus, validateAttendanceBatch } from "@soanday/domain";
import { HomeroomValidationError } from "./errors.js";

/**
 * Attendance service (screen 03). Reads the class roster merged with the day's
 * saved records (defaulting to "present"), and saves a batch idempotently
 * through the homeroom_save_attendance RPC (one session per class+date). Rows
 * are validated with the shared domain validator before the RPC runs.
 */

export interface AttendanceRow {
  studentId: string;
  studentCode: string | null;
  fullName: string;
  /** Để ảnh vẽ tay đúng giới tính; cùng một em phải ra cùng một ảnh ở mọi màn. */
  gender: string | null;
  status: AttendanceStatus;
  lateMinutes: number | null;
  reason: string | null;
  note: string | null;
}

export interface LeaveRequestRow {
  id: string;
  student_id: string;
  student_name: string;
  start_at: string;
  end_at: string;
  reason: string | null;
  status: string;
}

export interface AttendanceDay {
  date: string;
  sessionCode: string;
  sessionStatus: string | null;
  rows: AttendanceRow[];
  leaveRequests: LeaveRequestRow[];
}

export async function getAttendance(db: SupabaseClient, classId: string, dateIso: string, sessionCode = "day"): Promise<AttendanceDay> {
  const { data: memberships, error: mErr } = await db
    .from("homeroom_class_memberships")
    .select("student_id, homeroom_students(id, student_code, full_name, gender)")
    .eq("class_id", classId)
    .eq("status", "active");
  if (mErr) throw mErr;

  const { data: session } = await db
    .from("homeroom_attendance_sessions")
    .select("id, status")
    .eq("class_id", classId)
    .eq("attendance_date", dateIso)
    .eq("session_code", normalizeAttendanceSessionCode(sessionCode))
    .maybeSingle();

  const recordByStudent = new Map<string, { status: AttendanceStatus; late_minutes: number | null; reason: string | null; note: string | null }>();
  if (session?.id) {
    const { data: records } = await db
      .from("homeroom_attendance_records")
      .select("student_id, status, late_minutes, reason, note")
      .eq("session_id", session.id);
    for (const r of records ?? []) {
      recordByStudent.set(r.student_id as string, {
        status: r.status as AttendanceStatus,
        late_minutes: (r.late_minutes as number) ?? null,
        reason: (r.reason as string) ?? null,
        note: (r.note as string) ?? null,
      });
    }
  }

  const rows: AttendanceRow[] = (memberships ?? []).map((m) => {
    const student = (m as Record<string, unknown>).homeroom_students as { id: string; student_code: string | null; full_name: string; gender: string | null } | null;
    const rec = recordByStudent.get(m.student_id as string);
    return {
      studentId: m.student_id as string,
      studentCode: student?.student_code ?? null,
      fullName: student?.full_name ?? "Học sinh",
      gender: student?.gender ?? null,
      status: rec?.status ?? "present",
      lateMinutes: rec?.late_minutes ?? null,
      reason: rec?.reason ?? null,
      note: rec?.note ?? null,
    };
  });
  rows.sort((a, b) => compareVietnameseStudentName(a.fullName, b.fullName, a.studentCode, b.studentCode));

  const leaveRequests = await listLeaveRequests(db, classId);

  return { date: dateIso, sessionCode: normalizeAttendanceSessionCode(sessionCode), sessionStatus: session?.status ?? null, rows, leaveRequests };
}

export async function saveAttendanceBatch(
  db: SupabaseClient,
  classId: string,
  dateIso: string,
  records: AttendanceInput[],
  sessionCode = "day",
): Promise<string> {
  const { normalized, issues } = validateAttendanceBatch(records);
  if (issues.length > 0) throw new HomeroomValidationError(issues);
  const { data, error } = await db.rpc("homeroom_save_attendance", {
    p_class_id: classId,
    p_date: dateIso,
    p_session_code: normalizeAttendanceSessionCode(sessionCode),
    p_records: normalized.map((r) => ({
      student_id: r.studentId,
      status: r.status,
      late_minutes: r.lateMinutes ?? null,
      reason: r.reason ?? null,
    })),
  });
  if (error) throw error;
  return data as string;
}

export async function listLeaveRequests(db: SupabaseClient, classId: string): Promise<LeaveRequestRow[]> {
  const { data, error } = await db
    .from("homeroom_leave_requests")
    .select("id, student_id, start_at, end_at, reason, status, homeroom_students(full_name)")
    .eq("class_id", classId)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) throw error;
  return (data ?? []).map((r) => ({
    id: r.id as string,
    student_id: r.student_id as string,
    student_name: ((r as Record<string, unknown>).homeroom_students as { full_name: string } | null)?.full_name ?? "Học sinh",
    start_at: r.start_at as string,
    end_at: r.end_at as string,
    reason: (r.reason as string) ?? null,
    status: r.status as string,
  }));
}

export async function reviewLeaveRequest(db: SupabaseClient, userId: string, requestId: string, decision: "approved" | "rejected"): Promise<void> {
  const { error } = await db
    .from("homeroom_leave_requests")
    .update({ status: decision, reviewed_by: userId, reviewed_at: new Date().toISOString() })
    .eq("id", requestId);
  if (error) throw error;
}
