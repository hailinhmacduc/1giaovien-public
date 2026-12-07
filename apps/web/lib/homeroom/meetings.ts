import type { SupabaseClient } from "@supabase/supabase-js";
import { compareVietnameseStudentName } from "@soanday/domain";
import { HomeroomValidationError } from "./errors.js";

/**
 * Họp phụ huynh (khác `weekly-meeting.ts` là sinh hoạt lớp với học sinh).
 *
 * Điểm danh phụ huynh lưu trong một cột jsonb thay vì bảng con: mỗi năm chỉ
 * 2–3 buổi họp và không có truy vấn nào cần lọc chéo theo phụ huynh, nên bảng
 * con chỉ thêm join chứ không thêm khả năng nào.
 */

export type ParentAttendance = "present" | "absent" | "proxy";

export const PARENT_ATTENDANCE_OPTIONS: Array<{ value: ParentAttendance; label: string }> = [
  { value: "present", label: "Có mặt" },
  { value: "proxy", label: "Người khác đi thay" },
  { value: "absent", label: "Vắng" },
];

export interface ParentMeeting {
  id: string;
  meeting_date: string;
  title: string | null;
  agenda: string | null;
  minutes: string | null;
  attendance: Record<string, ParentAttendance>;
}

export interface MeetingRosterRow {
  student_id: string;
  full_name: string;
  student_code: string | null;
}

export interface MeetingsView {
  class_id: string;
  meetings: ParentMeeting[];
  roster: MeetingRosterRow[];
}

function isAttendance(value: unknown): value is ParentAttendance {
  return value === "present" || value === "absent" || value === "proxy";
}

function mapMeeting(row: Record<string, unknown>): ParentMeeting {
  const raw = (row.attendance_json ?? {}) as Record<string, unknown>;
  const attendance: Record<string, ParentAttendance> = {};
  for (const [studentId, value] of Object.entries(raw)) {
    if (isAttendance(value)) attendance[studentId] = value;
  }
  return {
    id: String(row.id),
    meeting_date: String(row.meeting_date),
    title: (row.title as string | null) ?? null,
    agenda: (row.agenda as string | null) ?? null,
    minutes: (row.minutes as string | null) ?? null,
    attendance,
  };
}

const SELECT = "id, meeting_date, title, agenda, minutes, attendance_json";

export async function getMeetings(db: SupabaseClient, classId: string): Promise<MeetingsView> {
  const [{ data: meetingRows, error: meetingError }, { data: members, error: memberError }] = await Promise.all([
    db.from("homeroom_parent_meetings").select(SELECT).eq("class_id", classId).order("meeting_date", { ascending: false }),
    db.from("homeroom_class_memberships")
      .select("homeroom_students(id, full_name, student_code)")
      .eq("class_id", classId).eq("status", "active"),
  ]);
  if (meetingError) throw meetingError;
  if (memberError) throw memberError;

  const roster: MeetingRosterRow[] = (members ?? [])
    .map((member: Record<string, unknown>) => member.homeroom_students as { id: string; full_name: string; student_code: string | null } | null)
    .filter((student): student is { id: string; full_name: string; student_code: string | null } => Boolean(student))
    .map((student) => ({ student_id: student.id, full_name: student.full_name, student_code: student.student_code }))
    .sort((a, b) => compareVietnameseStudentName(a.full_name, b.full_name, a.student_code, b.student_code));

  return { class_id: classId, meetings: (meetingRows ?? []).map((row) => mapMeeting(row as Record<string, unknown>)), roster };
}

export async function getMeeting(db: SupabaseClient, meetingId: string): Promise<ParentMeeting | null> {
  const { data, error } = await db.from("homeroom_parent_meetings").select(SELECT).eq("id", meetingId).maybeSingle();
  if (error) throw error;
  return data ? mapMeeting(data as Record<string, unknown>) : null;
}

export interface MeetingInput {
  meeting_date: string;
  title?: string | null;
  agenda?: string | null;
  minutes?: string | null;
  attendance?: Record<string, string>;
}

function sanitizeAttendance(raw: Record<string, string> | undefined): Record<string, ParentAttendance> {
  const attendance: Record<string, ParentAttendance> = {};
  for (const [studentId, value] of Object.entries(raw ?? {})) {
    if (isAttendance(value)) attendance[studentId] = value;
  }
  return attendance;
}

export async function createMeeting(db: SupabaseClient, classId: string, input: MeetingInput): Promise<string> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.meeting_date ?? "")) {
    throw new HomeroomValidationError([{ field: "meeting_date", message: "Ngày họp không hợp lệ" }]);
  }
  const { data: { user } } = await db.auth.getUser();
  const { data, error } = await db.from("homeroom_parent_meetings").insert({
    class_id: classId,
    meeting_date: input.meeting_date,
    title: input.title ?? null,
    agenda: input.agenda ?? null,
    minutes: input.minutes ?? null,
    attendance_json: sanitizeAttendance(input.attendance),
    created_by: user?.id ?? null,
  }).select("id").single();
  if (error) throw error;
  return String(data.id);
}

/** Cập nhật buổi họp. Chỉ ghi những trường được gửi lên, để lưu biên bản không xoá mất điểm danh. */
export async function updateMeeting(db: SupabaseClient, meetingId: string, input: Partial<MeetingInput>): Promise<void> {
  const payload: Record<string, unknown> = {};
  if (input.meeting_date !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.meeting_date)) {
      throw new HomeroomValidationError([{ field: "meeting_date", message: "Ngày họp không hợp lệ" }]);
    }
    payload.meeting_date = input.meeting_date;
  }
  if (input.title !== undefined) payload.title = input.title;
  if (input.agenda !== undefined) payload.agenda = input.agenda;
  if (input.minutes !== undefined) payload.minutes = input.minutes;
  if (input.attendance !== undefined) payload.attendance_json = sanitizeAttendance(input.attendance);
  if (Object.keys(payload).length === 0) return;

  const { error } = await db.from("homeroom_parent_meetings").update(payload).eq("id", meetingId);
  if (error) throw error;
}

export async function deleteMeeting(db: SupabaseClient, meetingId: string): Promise<void> {
  const { error } = await db.from("homeroom_parent_meetings").delete().eq("id", meetingId);
  if (error) throw error;
}

export interface MeetingAttendanceSummary {
  present: number;
  proxy: number;
  absent: number;
  /** Chưa điểm danh — khác với "vắng"; đừng gộp hai con số này vào nhau. */
  unrecorded: number;
  total: number;
}

export function summarizeMeetingAttendance(meeting: ParentMeeting, roster: MeetingRosterRow[]): MeetingAttendanceSummary {
  const summary: MeetingAttendanceSummary = { present: 0, proxy: 0, absent: 0, unrecorded: 0, total: roster.length };
  for (const student of roster) {
    const value = meeting.attendance[student.student_id];
    if (value === "present") summary.present += 1;
    else if (value === "proxy") summary.proxy += 1;
    else if (value === "absent") summary.absent += 1;
    else summary.unrecorded += 1;
  }
  return summary;
}
