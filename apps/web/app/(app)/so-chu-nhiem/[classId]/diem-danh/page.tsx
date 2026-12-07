import { ATTENDANCE_SESSION_CODES, normalizeAttendanceSessionCode } from "@soanday/domain";
import { Users } from "../../../../../components/ui/icons.js";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { getAttendance } from "../../../../../lib/homeroom/attendance.js";
import { AttendanceGrid } from "../../../../../components/homeroom/attendance-grid.js";
import { EmptyState } from "../../../../../components/homeroom/empty-state.js";
import { ScreenHeader } from "../../../../../components/homeroom/screen-header.js";

export const dynamic = "force-dynamic";

export default async function AttendancePage({
  params,
  searchParams,
}: {
  params: Promise<{ classId: string }>;
  searchParams: Promise<{ date?: string; session?: string }>;
}) {
  const { classId } = await params;
  const { date, session } = await searchParams;
  const dateIso = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : new Date().toISOString().slice(0, 10);

  const supabase = await createServerSupabase();
  const sessionCode = normalizeAttendanceSessionCode(session);
  const day = await getAttendance(supabase, classId, dateIso, sessionCode);

  return (
    <div className="flex flex-col gap-4">
      <ScreenHeader
        spot="spot-attendance"
        title={`Điểm danh ngày ${dateIso.split("-").reverse().join("/")}`}
        description="Bấm vào một em để đổi trạng thái. Em nào chưa bấm thì vẫn là có mặt."
        actions={
          <form method="get" className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-xs">
              <span className="font-medium text-ink-700">Ngày</span>
              <input type="date" name="date" defaultValue={dateIso} className="rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm" />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="font-medium text-ink-700">Buổi / tiết</span>
              <select name="session" defaultValue={sessionCode} className="rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm">
                {ATTENDANCE_SESSION_CODES.map((option) => <option key={option.code} value={option.code}>{option.label}</option>)}
              </select>
            </label>
            <button type="submit" className="hr-btn hr-btn-ghost">Xem</button>
          </form>
        }
      />

      {day.rows.length === 0 ? (
        <EmptyState
          icon={<Users className="h-6 w-6" aria-hidden="true" />}
          title="Lớp chưa có học sinh"
          description="Thêm học sinh để bắt đầu điểm danh."
        />
      ) : (
        <AttendanceGrid classId={classId} date={dateIso} sessionCode={sessionCode} initialRows={day.rows} initialLeaves={day.leaveRequests} />
      )}
    </div>
  );
}
