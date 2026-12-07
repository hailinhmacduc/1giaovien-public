import type { SupabaseClient } from "@supabase/supabase-js";
import { summarizeAttendance, rankGroups, type AttendanceStatus, type LedgerEntry } from "@soanday/domain";
import { getJournalSummary, type JournalWeekSummary } from "./journal.js";
import { pageAll } from "./paged-read.js";

/**
 * Report snapshots (screen 09). A snapshot is a deterministic, reproducible
 * aggregate of a period, computed server-side and stored in
 * homeroom_report_snapshots.snapshot_data so the exported file always matches
 * what was reviewed (docs/09). Export to CSV/Excel is produced from this
 * snapshot on the client; PDF/Word reuse the existing docx worker pattern
 * (documented adapter) — this service owns the reproducible data, not the
 * binary rendering.
 */

export type ReportPeriodType = "week" | "month" | "term" | "year";

export interface ReportSnapshotData {
  class: { period_start: string; period_end: string; report_type: ReportPeriodType };
  attendance: ReturnType<typeof summarizeAttendance>;
  competition: { total: number; group_ranking: Array<{ group_id: string; total: number }> };
  events: { achievements: number; violations: number; total: number };
  attention: { open_cases: number };
  /** Xếp loại tiết trong kỳ (sổ đầu bài); `null` khi chưa tiết nào được xếp loại. */
  journal: JournalWeekSummary | null;
  student_count: number;
}

/** Computes the reproducible snapshot for a class over a period. */
export async function buildReportSnapshot(
  db: SupabaseClient,
  classId: string,
  periodStart: string,
  periodEnd: string,
  reportType: ReportPeriodType,
): Promise<ReportSnapshotData> {
  const [membersRes, sessionsRes, eventsRes, casesRes, journal] = await Promise.all([
    db.from("homeroom_class_memberships").select("id", { count: "exact", head: true }).eq("class_id", classId).eq("status", "active"),
    db.from("homeroom_attendance_sessions").select("id").eq("class_id", classId).gte("attendance_date", periodStart).lte("attendance_date", periodEnd),
    db.from("homeroom_events").select("id, category, points_delta, group_id, student_id, target_scope, occurred_at, reversed_event_id").eq("class_id", classId).gte("occurred_at", periodStart).lte("occurred_at", `${periodEnd}T23:59:59`),
    db.from("homeroom_alert_cases").select("id").eq("class_id", classId).neq("status", "resolved"),
    getJournalSummary(db, classId, periodStart, periodEnd),
  ]);

  // Attendance across all sessions in the period.
  const sessionIds = (sessionsRes.data ?? []).map((s) => s.id as string);
  let attendanceStatuses: AttendanceStatus[] = [];
  if (sessionIds.length > 0) {
    // Báo cáo học kỳ/năm học đi qua hàng trăm buổi: 180 buổi × 38 em là gần
    // 7.000 hàng, quá xa mức 1.000 mà PostgREST trả về trong im lặng.
    const records = await pageAll<{ status: string }>((from, to) =>
      db.from("homeroom_attendance_records").select("status").in("session_id", sessionIds).order("id").range(from, to));
    attendanceStatuses = records.map((r) => r.status as AttendanceStatus);
  }

  const events = eventsRes.data ?? [];
  const ledger: LedgerEntry[] = events.map((e) => ({
    id: e.id as string,
    targetScope: e.target_scope as "student" | "group" | "class",
    studentId: (e.student_id as string) ?? null,
    groupId: (e.group_id as string) ?? null,
    pointsDelta: (e.points_delta as number) ?? null,
    occurredAt: e.occurred_at as string,
    reversedEventId: (e.reversed_event_id as string) ?? null,
  }));

  return {
    class: { period_start: periodStart, period_end: periodEnd, report_type: reportType },
    attendance: summarizeAttendance(attendanceStatuses),
    competition: {
      total: ledger.reduce((s, e) => s + (e.pointsDelta ?? 0), 0),
      group_ranking: rankGroups(ledger).map((r) => ({ group_id: r.id, total: r.total })),
    },
    events: {
      achievements: events.filter((e) => e.category === "achievement").length,
      violations: events.filter((e) => e.category === "violation").length,
      total: events.length,
    },
    attention: { open_cases: casesRes.data?.length ?? 0 },
    journal: journal.ratedPeriods > 0 ? journal : null,
    student_count: membersRes.count ?? 0,
  };
}

/** Persists a snapshot row and returns it. */
export async function createReportSnapshot(
  db: SupabaseClient,
  userId: string,
  classId: string,
  periodStart: string,
  periodEnd: string,
  reportType: ReportPeriodType,
  teacherComment?: string,
): Promise<{ id: string; snapshot_data: ReportSnapshotData }> {
  const snapshot = await buildReportSnapshot(db, classId, periodStart, periodEnd, reportType);
  const { data, error } = await db
    .from("homeroom_report_snapshots")
    .insert({
      class_id: classId,
      report_type: reportType,
      period_start: periodStart,
      period_end: periodEnd,
      snapshot_data: snapshot,
      teacher_comment: teacherComment ?? null,
      status: "ready",
      created_by: userId,
    })
    .select("id, snapshot_data")
    .single();
  if (error) throw error;
  return { id: data.id as string, snapshot_data: data.snapshot_data as ReportSnapshotData };
}

export async function listReportSnapshots(db: SupabaseClient, classId: string) {
  const { data, error } = await db
    .from("homeroom_report_snapshots")
    .select("id, report_type, period_start, period_end, status, created_at")
    .eq("class_id", classId)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) throw error;
  return data ?? [];
}

/**
 * Một báo cáo đã lưu, đọc lại đầy đủ để mở lại trên màn hình.
 *
 * Danh sách "Báo cáo đã lưu" trước đây chỉ là chữ: giáo viên nhìn thấy báo cáo
 * tháng trước mình đã tạo nhưng không mở lại được, phải bấm "Tạo báo cáo" để
 * dựng một ảnh chụp mới — mà số liệu lúc đó đã khác.
 */
export async function getReportSnapshot(
  db: SupabaseClient,
  classId: string,
  snapshotId: string,
): Promise<{ id: string; snapshot_data: ReportSnapshotData } | null> {
  const { data, error } = await db
    .from("homeroom_report_snapshots")
    .select("id, snapshot_data")
    .eq("class_id", classId)
    .eq("id", snapshotId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return { id: data.id as string, snapshot_data: data.snapshot_data as ReportSnapshotData };
}
