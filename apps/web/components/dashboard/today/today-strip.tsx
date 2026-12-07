import React from "react";
import { CalendarCheck, ListChecks, Users } from "../../ui/icons.js";
import type { DashboardTodayData } from "../../../lib/dashboard/today-model.js";

/** Ba con số của HÔM NAY — thay cho KPI trọn đời (giáo án đã tạo, thời gian tiết kiệm…). */
export function TodayStrip({ data }: { data: DashboardTodayData }) {
  const today = data.todaySessions.filter((session) => session.kind !== "other");
  const teaching = today.reduce((sum, session) => sum + session.periodSpan, 0);
  const others = data.todaySessions.length - today.length;
  const attendance = data.homeroom?.attendance ?? null;

  const cells: Array<{ key: string; icon: React.ReactNode; tile: string; label: string; value: React.ReactNode; hint: React.ReactNode }> = [
    {
      key: "sessions",
      icon: <CalendarCheck className="h-5 w-5" aria-hidden="true" />,
      tile: "bg-brand-50 text-brand-600",
      label: "Tiết dạy hôm nay",
      value: data.hasTimetable ? teaching : "—",
      hint: data.hasTimetable ? (others > 0 ? `thêm ${others} lịch khác` : `${data.week.totalPeriods} tiết cả tuần`) : "Chưa có thời khoá biểu",
    },
    {
      key: "todos",
      icon: <ListChecks className="h-5 w-5" aria-hidden="true" />,
      tile: "bg-gold-200 text-gold-800",
      label: "Việc đến hạn hôm nay",
      value: data.todoCounts.today,
      hint: data.todoCounts.overdue > 0
        ? <span className="font-semibold text-red-600">{data.todoCounts.overdue} việc quá hạn</span>
        : `${data.todoCounts.doneToday} việc đã xong`,
    },
    {
      key: "attendance",
      icon: <Users className="h-5 w-5" aria-hidden="true" />,
      tile: "bg-emerald-50 text-emerald-700",
      label: data.homeroom ? `Có mặt · lớp ${data.homeroom.name}` : "Lớp chủ nhiệm",
      value: attendance
        ? <>{attendance.present + attendance.late}<span className="text-sm font-semibold text-ink-500">/{attendance.total}</span></>
        : "—",
      hint: attendance
        ? `${attendance.excusedAbsent} có phép · ${attendance.unexcusedAbsent} không phép`
        : data.homeroom ? "Chưa điểm danh hôm nay" : "Chưa chủ nhiệm lớp nào",
    },
  ];

  return (
    <section aria-label="Số liệu hôm nay" className="grid grid-cols-1 overflow-hidden rounded-2xl border border-soft bg-canvas-50 shadow-card sm:grid-cols-3">
      {cells.map((cell, index) => (
        <div key={cell.key} className={`flex items-start gap-3 px-4 py-3.5 ${index > 0 ? "border-t border-canvas-200 sm:border-l sm:border-t-0" : ""}`}>
          <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${cell.tile}`}>{cell.icon}</span>
          <div className="min-w-0">
            <p className="truncate text-[12.5px] text-ink-500">{cell.label}</p>
            <p className="font-display text-2xl font-extrabold leading-tight tabular-nums text-ink-900">{cell.value}</p>
            <p className="text-xs leading-snug text-ink-500">{cell.hint}</p>
          </div>
        </div>
      ))}
    </section>
  );
}
