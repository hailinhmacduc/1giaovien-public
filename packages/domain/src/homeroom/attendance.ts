/**
 * Attendance status rules (docs/04 Screen 03, docs/05 §3). One record per
 * (class, date/session, student). "late" requires a positive late_minutes;
 * excused absence requires a reason (or an approved leave request supplied by
 * the caller). These validators run before a batch save so the RPC receives
 * clean rows.
 */

export type AttendanceStatus =
  | "present"
  | "excused_absent"
  | "unexcused_absent"
  | "late"
  | "early_leave";

export const ATTENDANCE_STATUSES: AttendanceStatus[] = [
  "present",
  "excused_absent",
  "unexcused_absent",
  "late",
  "early_leave",
];

/**
 * Phiên điểm danh trong ngày. `homeroom_attendance_sessions` vốn đã khoá duy
 * nhất theo (lớp, ngày, session_code) nhưng cả ứng dụng chỉ ghi 'day', nên GVCN
 * dạy hai buổi không tách được buổi sáng với buổi chiều. Giữ 'day' làm mặc định
 * để mọi dữ liệu điểm danh cũ vẫn đúng chỗ.
 */
export const ATTENDANCE_SESSION_CODES: Array<{ code: string; label: string }> = [
  { code: "day", label: "Cả ngày" },
  { code: "morning", label: "Buổi sáng" },
  { code: "afternoon", label: "Buổi chiều" },
  { code: "p1", label: "Tiết 1" },
  { code: "p2", label: "Tiết 2" },
  { code: "p3", label: "Tiết 3" },
  { code: "p4", label: "Tiết 4" },
  { code: "p5", label: "Tiết 5" },
];

export function normalizeAttendanceSessionCode(value: unknown): string {
  const code = String(value ?? "").trim();
  return ATTENDANCE_SESSION_CODES.some((session) => session.code === code) ? code : "day";
}

export function attendanceSessionLabel(code: string): string {
  return ATTENDANCE_SESSION_CODES.find((session) => session.code === code)?.label ?? code;
}

export interface AttendanceInput {
  studentId: string;
  status: AttendanceStatus;
  lateMinutes?: number | null;
  reason?: string | null;
  hasApprovedLeave?: boolean;
}

export interface AttendanceValidationIssue {
  studentId: string;
  message: string;
}

/**
 * Returns the normalized rows plus any blocking issues. A "late" mark with
 * 0/blank minutes is downgraded to "present" (docs/05 §3). Excused absence
 * without a reason and without an approved leave is flagged.
 */
export function validateAttendanceBatch(rows: AttendanceInput[]): {
  normalized: AttendanceInput[];
  issues: AttendanceValidationIssue[];
} {
  const issues: AttendanceValidationIssue[] = [];
  const normalized: AttendanceInput[] = [];
  const seen = new Set<string>();

  for (const row of rows) {
    if (seen.has(row.studentId)) {
      issues.push({ studentId: row.studentId, message: "Trùng học sinh trong phiên điểm danh" });
      continue;
    }
    seen.add(row.studentId);

    if (!ATTENDANCE_STATUSES.includes(row.status)) {
      issues.push({ studentId: row.studentId, message: `Trạng thái không hợp lệ: ${row.status}` });
      continue;
    }

    const out: AttendanceInput = { ...row };

    if (row.status === "late") {
      const minutes = row.lateMinutes ?? 0;
      if (!(minutes > 0)) {
        // late without minutes is not a late — treat as present (docs/05 §3).
        out.status = "present";
        out.lateMinutes = null;
      }
    } else {
      out.lateMinutes = null;
    }

    if (out.status === "excused_absent" && !row.reason && !row.hasApprovedLeave) {
      issues.push({ studentId: row.studentId, message: "Nghỉ có phép cần lý do hoặc đơn xin nghỉ đã duyệt" });
    }

    normalized.push(out);
  }

  return { normalized, issues };
}

export interface AttendanceSummary {
  present: number;
  excusedAbsent: number;
  unexcusedAbsent: number;
  late: number;
  earlyLeave: number;
  total: number;
  presentRate: number; // 0–1
}

/** Rolls a set of records into counts + present rate for KPI cards. */
export function summarizeAttendance(statuses: AttendanceStatus[]): AttendanceSummary {
  const summary: AttendanceSummary = {
    present: 0,
    excusedAbsent: 0,
    unexcusedAbsent: 0,
    late: 0,
    earlyLeave: 0,
    total: statuses.length,
    presentRate: 0,
  };
  for (const s of statuses) {
    if (s === "present") summary.present += 1;
    else if (s === "excused_absent") summary.excusedAbsent += 1;
    else if (s === "unexcused_absent") summary.unexcusedAbsent += 1;
    else if (s === "late") summary.late += 1;
    else if (s === "early_leave") summary.earlyLeave += 1;
  }
  // "present" for rate purposes counts present + late + early_leave (they showed up).
  const attended = summary.present + summary.late + summary.earlyLeave;
  summary.presentRate = summary.total > 0 ? attended / summary.total : 0;
  return summary;
}
