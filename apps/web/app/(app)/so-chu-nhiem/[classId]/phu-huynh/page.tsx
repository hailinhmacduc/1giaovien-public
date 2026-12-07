import Link from "next/link";
import { Users } from "../../../../../components/ui/icons.js";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { listGuardiansForClass } from "../../../../../lib/homeroom/guardians.js";
import { listNotificationLogs } from "../../../../../lib/homeroom/notifications.js";
import { getAttendance } from "../../../../../lib/homeroom/attendance.js";
import { EmptyState } from "../../../../../components/homeroom/empty-state.js";
import { ParentsPanel } from "../../../../../components/homeroom/parents-panel.js";
import { buttonClassName } from "../../../../../components/ui/button.js";
import { compareVietnameseStudentName } from "@soanday/domain";
import { ScreenHeader } from "../../../../../components/homeroom/screen-header.js";

export const dynamic = "force-dynamic";

/** Parents & contacts (screen 08). Guardian directory + truthful notification log. */
export default async function ParentsPage({ params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const today = new Date().toISOString().slice(0, 10);
  const [guardians, logs, membersRes, attendance] = await Promise.all([
    listGuardiansForClass(supabase, classId),
    listNotificationLogs(supabase, classId),
    supabase
      .from("homeroom_class_memberships")
      .select("student_id, homeroom_students(id, full_name, gender)")
      .eq("class_id", classId)
      .eq("status", "active"),
    // Mẫu tin nghỉ học/đi muộn phải khớp sổ điểm danh, không điền mù.
    getAttendance(supabase, classId, today).catch(() => null),
  ]);

  const attendanceToday = {
    date: today.split("-").reverse().join("/"),
    byStudent: Object.fromEntries(
      (attendance?.rows ?? []).map((row) => [row.studentId, { status: row.status, reason: row.reason }]),
    ),
  };

  const students = (membersRes.data ?? [])
    .map((m: Record<string, unknown>) => {
      const s = m.homeroom_students as { id?: string; full_name?: string; gender?: string | null } | null;
      return s?.id ? { id: s.id, full_name: s.full_name ?? "Học sinh", gender: s.gender ?? null } : null;
    })
    .filter((x): x is { id: string; full_name: string; gender: string | null } => x !== null)
    .sort((a, b) => compareVietnameseStudentName(a.full_name, b.full_name));

  // A class with no students at all is the only true empty state — otherwise the
  // panel renders so the teacher can add guardians (docs/04 Screen 08).
  if (students.length === 0) {
    return (
      <EmptyState
        icon={<Users className="h-6 w-6" aria-hidden="true" />}
        title="Lớp chưa có học sinh"
        description="Thêm học sinh trước, rồi bổ sung phụ huynh cho từng em."
        action={<Link href={`/so-chu-nhiem/${classId}/hoc-sinh`} className={buttonClassName("primary")}>Thêm học sinh</Link>}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <ScreenHeader spot="spot-care" title="Phụ huynh & Liên lạc" description="Danh bạ gia đình, nhật ký trao đổi, soạn tin nhắn" />
      <ParentsPanel classId={classId} initialGuardians={guardians} initialLogs={logs} students={students} attendanceToday={attendanceToday} />
    </div>
  );
}
