import type { SupabaseClient } from "@supabase/supabase-js";
import { summarizeAttendance, rankGroups, normalizeScore, type AttendanceStatus, type LedgerEntry } from "@soanday/domain";
import { HomeroomNotFoundError } from "./errors.js";
import { readGradeEntries } from "./paged-read.js";

/**
 * Weekly class meeting / Sinh hoạt lớp (docs/04 Screen 14, docs/07 §6).
 * The weekly summary is a deterministic aggregate; the meeting row
 * (homeroom_weekly_meetings, unique per class+week_start) stores the editable
 * agenda + checklist + status. The AI agenda is a draft applied into
 * agenda_content only after the teacher edits/approves.
 */

export interface WeeklySummaryEvent {
  id: string;
  description: string | null;
  category: string;
  occurred_at: string;
  points_delta: number | null;
  /** Tên em hoặc tên tổ được ghi nhận; `null` khi sự kiện ghi cho cả lớp. */
  who: string | null;
}

export interface WeeklySummary {
  attendance: ReturnType<typeof summarizeAttendance>;
  /** Class study average on the 0–10 scale over entered grade entries, or null. */
  studyAverage: number | null;
  competition: { total: number; group_ranking: Array<{ name: string; total: number }> };
  /** Net competition points recorded during the week. */
  competitionDelta: number;
  achievements: number;
  violations: number;
  /** Thành tích trong tuần, KÈM TÊN — buổi sinh hoạt là để đọc tên lên. */
  highlights: string[];
  /** Vi phạm và hành vi cần nhắc, kèm tên. */
  reminders: string[];
  events: WeeklySummaryEvent[];
  event_total: number;
}

/** Monday of the week containing `dateIso` (ISO date). */
export function weekBounds(dateIso: string): { start: string; end: string } {
  const d = new Date(`${dateIso}T00:00:00.000Z`);
  const day = d.getUTCDay(); // 0 Sun..6 Sat
  const diffToMonday = (day + 6) % 7;
  const start = new Date(d);
  start.setUTCDate(d.getUTCDate() - diffToMonday);
  const end = new Date(start);
  end.setUTCDate(start.getUTCDate() + 6);
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}

/** Monday (ISO date) of the week containing `dateIso`, defaulting to today. */
export function weekStartOf(dateIso?: string): string {
  const base = dateIso ?? new Date().toISOString().slice(0, 10);
  return weekBounds(base).start;
}

/** Sunday (ISO date) of the week that starts on `weekStartIso`. */
export function weekEndOf(weekStartIso: string): string {
  return weekBounds(weekStartIso).end;
}

/** Deterministic class study average over all entered grade entries (0–10), or null. */
async function classStudyAverage(db: SupabaseClient, classId: string): Promise<number | null> {
  const { data: gradebooks } = await db.from("homeroom_gradebooks").select("id").eq("class_id", classId);
  const gbIds = (gradebooks ?? []).map((g) => g.id as string);
  if (gbIds.length === 0) return null;
  const { data: columns } = await db.from("homeroom_grade_columns").select("id, max_score").in("gradebook_id", gbIds);
  const maxById = new Map((columns ?? []).map((c) => [c.id as string, Number(c.max_score)]));
  const colIds = [...maxById.keys()];
  if (colIds.length === 0) return null;
  // Đọc theo trang, không thì điểm trung bình lớp tính trên đúng 1.000 ô đầu.
  const entries = await readGradeEntries(db, colIds);
  const normalized: number[] = [];
  for (const e of entries) {
    const n = normalizeScore(e.score, maxById.get(e.grade_column_id) ?? 10);
    if (n !== null) normalized.push(n);
  }
  if (normalized.length === 0) return null;
  return Math.round((normalized.reduce((s, n) => s + n, 0) / normalized.length) * 100) / 100;
}

export async function getWeeklyClassSummary(db: SupabaseClient, classId: string, weekStartIso: string): Promise<WeeklySummary> {
  const { end } = weekBounds(weekStartIso);
  const [sessionsRes, eventsRes, groupsRes, studyAverage] = await Promise.all([
    db.from("homeroom_attendance_sessions").select("id").eq("class_id", classId).gte("attendance_date", weekStartIso).lte("attendance_date", end),
    db.from("homeroom_events").select("id, category, description, points_delta, group_id, student_id, target_scope, occurred_at, reversed_event_id").eq("class_id", classId).gte("occurred_at", `${weekStartIso}T00:00:00.000Z`).lte("occurred_at", `${end}T23:59:59.999Z`).order("occurred_at", { ascending: false }),
    db.from("homeroom_groups").select("id, name").eq("class_id", classId),
    classStudyAverage(db, classId),
  ]);

  // Tên học sinh cho các sự kiện trong tuần. Thiếu bước này thì ô "Khen thưởng"
  // in ra sáu dòng "Phát biểu" giống hệt nhau — đúng số lượng nhưng vô dụng
  // trong buổi sinh hoạt, vì GVCN cần đọc tên em nào.
  const eventStudentIds = [...new Set((eventsRes.data ?? [])
    .map((e) => e.student_id as string | null)
    .filter((id): id is string => !!id))];
  const studentNameById = new Map<string, string>();
  if (eventStudentIds.length > 0) {
    const { data: studentRows } = await db
      .from("homeroom_students").select("id, full_name").in("id", eventStudentIds);
    for (const row of studentRows ?? []) studentNameById.set(String(row.id), String(row.full_name));
  }

  const sessionIds = (sessionsRes.data ?? []).map((s) => s.id as string);
  let statuses: AttendanceStatus[] = [];
  if (sessionIds.length > 0) {
    const { data: recs } = await db.from("homeroom_attendance_records").select("status").in("session_id", sessionIds);
    statuses = (recs ?? []).map((r) => r.status as AttendanceStatus);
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
  const groupNameById = new Map((groupsRes.data ?? []).map((g) => [g.id as string, g.name as string]));
  const competitionDelta = ledger.reduce((s, e) => s + (e.pointsDelta ?? 0), 0);

  const whoOf = (e: Record<string, unknown>): string | null =>
    studentNameById.get(String(e.student_id ?? "")) ?? groupNameById.get(String(e.group_id ?? "")) ?? null;
  const labelWithWho = (e: Record<string, unknown>): string => {
    const who = whoOf(e);
    return who ? `${e.description as string} — ${who}` : (e.description as string);
  };
  const highlights = events
    .filter((e) => e.category === "achievement" && e.description)
    .map((e) => labelWithWho(e as Record<string, unknown>));
  // "reminder" là một loại sự kiện chưa bao giờ được ghi: mọi lỗi nề nếp vào sổ
  // dưới dạng `violation` hoặc `behavior`. Lọc đúng một chữ "reminder" nên ô
  // Nhắc nhở luôn trống kể cả tuần có tám lượt ồn ào và bốn lượt đi muộn.
  const reminders = events
    .filter((e) => (e.category === "violation" || e.category === "behavior" || e.category === "reminder") && e.description)
    .map((e) => labelWithWho(e as Record<string, unknown>));

  return {
    attendance: summarizeAttendance(statuses),
    studyAverage,
    competition: {
      total: competitionDelta,
      group_ranking: rankGroups(ledger).map((r) => ({ name: groupNameById.get(r.id) ?? "Tổ", total: r.total })),
    },
    competitionDelta,
    achievements: events.filter((e) => e.category === "achievement").length,
    violations: events.filter((e) => e.category === "violation").length,
    highlights,
    reminders,
    events: events.map((e) => ({
      id: e.id as string,
      description: (e.description as string) ?? null,
      category: e.category as string,
      occurred_at: e.occurred_at as string,
      points_delta: (e.points_delta as number) ?? null,
      who: whoOf(e as Record<string, unknown>),
    })),
    event_total: events.length,
  };
}

/** Returns the meeting row for a week, creating a draft if none exists. */
export async function getOrCreateMeeting(db: SupabaseClient, classId: string, weekStartIso: string) {
  const { start, end } = weekBounds(weekStartIso);
  const { data: existing, error } = await db
    .from("homeroom_weekly_meetings")
    .select("*")
    .eq("class_id", classId)
    .eq("week_start", start)
    .maybeSingle();
  if (error) throw error;
  if (existing) return existing;

  const summary = await getWeeklyClassSummary(db, classId, start);
  const { data: created, error: insErr } = await db
    .from("homeroom_weekly_meetings")
    .insert({ class_id: classId, week_start: start, week_end: end, status: "draft", summary_data: summary })
    .select("*")
    .single();
  if (insErr) throw insErr;
  return created;
}

export async function saveWeeklyMeetingDraft(
  db: SupabaseClient,
  meetingId: string,
  patch: { agenda_content?: unknown; checklist?: unknown; summary_data?: unknown; generated_by_ai?: boolean },
) {
  const { data: { user } } = await db.auth.getUser();
  const { error } = await db
    .from("homeroom_weekly_meetings")
    .update({ ...patch, updated_by: user?.id ?? null })
    .eq("id", meetingId);
  if (error) throw error;
}

export async function publishWeeklyMeeting(db: SupabaseClient, meetingId: string, status: "draft" | "approved" | "published") {
  const { data: { user } } = await db.auth.getUser();
  const { data, error } = await db
    .from("homeroom_weekly_meetings")
    .update({ status, updated_by: user?.id ?? null })
    .eq("id", meetingId)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new HomeroomNotFoundError("Không tìm thấy buổi sinh hoạt");
}

/** Aliases used by the route handlers (same behavior, consumer-friendly names). */
export const saveMeetingDraft = saveWeeklyMeetingDraft;
export const setMeetingStatus = publishWeeklyMeeting;
