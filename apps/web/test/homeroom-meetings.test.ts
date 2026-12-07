import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { summarizeMeetingAttendance, updateMeeting, type MeetingRosterRow, type ParentMeeting } from "../lib/homeroom/meetings.js";
import { HomeroomValidationError } from "../lib/homeroom/errors.js";

function stubDb() {
  let payload: Record<string, unknown> | null = null;
  const builder: Record<string, unknown> = {};
  builder.update = (value: Record<string, unknown>) => { payload = value; return builder; };
  builder.eq = () => Promise.resolve({ error: null });
  const db = {
    from: () => builder,
    auth: { getUser: async () => ({ data: { user: { id: "teacher-1" } } }) },
  } as unknown as SupabaseClient;
  return { db, getPayload: () => payload };
}

const roster: MeetingRosterRow[] = [
  { student_id: "s1", full_name: "Phạm Quang Vinh", student_code: null },
  { student_id: "s2", full_name: "Đỗ Thanh Tùng", student_code: null },
  { student_id: "s3", full_name: "Lê Minh An", student_code: null },
  { student_id: "s4", full_name: "Nguyễn Thu Hà", student_code: null },
];

const meeting: ParentMeeting = {
  id: "m1", meeting_date: "2026-09-10", title: "Họp đầu năm", agenda: null, minutes: null,
  attendance: { s1: "present", s2: "proxy", s3: "absent" },
};

describe("họp phụ huynh", () => {
  it("lưu biên bản không đụng tới điểm danh đã nhập", async () => {
    const { db, getPayload } = stubDb();
    await updateMeeting(db, "m1", { minutes: "Thống nhất mức quỹ lớp." });
    expect(getPayload()).toEqual({ minutes: "Thống nhất mức quỹ lớp." });
    expect(getPayload()).not.toHaveProperty("attendance_json");
  });

  it("bỏ qua giá trị điểm danh lạ thay vì ghi thẳng vào jsonb", async () => {
    const { db, getPayload } = stubDb();
    await updateMeeting(db, "m1", { attendance: { s1: "present", s2: "đi họp", s3: "proxy" } });
    expect(getPayload()?.attendance_json).toEqual({ s1: "present", s3: "proxy" });
  });

  it("từ chối ngày họp sai định dạng", async () => {
    const { db } = stubDb();
    await expect(updateMeeting(db, "m1", { meeting_date: "10/09/2026" })).rejects.toBeInstanceOf(HomeroomValidationError);
  });

  it('đếm "chưa điểm danh" tách khỏi "vắng"', () => {
    const summary = summarizeMeetingAttendance(meeting, roster);
    expect(summary).toEqual({ present: 1, proxy: 1, absent: 1, unrecorded: 1, total: 4 });
  });
});
