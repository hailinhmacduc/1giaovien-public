import React from "react";
import { LayoutGrid } from "../../ui/icons.js";
import type { DashboardTodayData } from "../../../lib/dashboard/today-model.js";

const SHORT: Record<number, string> = { 2: "T2", 3: "T3", 4: "T4", 5: "T5", 6: "T6", 7: "T7", 8: "CN" };
const BAR_HEIGHT = 88;

/**
 * Tải tiết cả tuần + chấm hạn chót. Thang cột cố định theo ngày nhiều tiết
 * nhất (tối thiểu 5) để hai tuần nhìn so được với nhau, và mọi cột dùng cùng
 * thang đó.
 */
export function WeekCard({ data }: { data: DashboardTodayData }) {
  const max = Math.max(5, ...data.week.days.map((day) => day.periods));
  const first = data.week.days[0]?.date ?? data.weekStart;
  const last = data.week.days[6]?.date ?? data.weekStart;
  return (
    <section aria-label="Tuần này" className="rounded-2xl border border-soft bg-canvas-50 shadow-card">
      <div className="flex items-center gap-2.5 px-5 pb-2 pt-4">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-50 text-brand-600"><LayoutGrid className="h-4 w-4" aria-hidden="true" /></span>
        <h2 className="font-display text-base font-bold text-ink-900">Tuần này</h2>
        <span className="text-[12.5px] text-ink-500">{first.slice(8, 10)}/{first.slice(5, 7)} – {last.slice(8, 10)}/{last.slice(5, 7)}</span>
        <span className="ml-auto rounded-full bg-ink-100 px-2 py-0.5 text-xs font-semibold tabular-nums text-ink-700">{data.week.totalPeriods} tiết</span>
      </div>
      <div className="px-5 pb-4">
        <div className="grid grid-cols-7 items-end gap-1.5 pt-1" role="list">
          {data.week.days.map((day) => {
            const isToday = day.date === data.today;
            const height = day.periods === 0 ? 0 : Math.max(8, (day.periods / max) * BAR_HEIGHT);
            return (
              <div key={day.date} role="listitem" className="flex flex-col items-center gap-1"
                aria-label={`${SHORT[day.dayOfWeek]}: ${day.periods} tiết, ${day.dueOpen} việc đến hạn`}>
                <span className="h-4 text-xs font-bold tabular-nums text-ink-700">{day.periods || ""}</span>
                <div className="flex w-full max-w-[34px] flex-col justify-end" style={{ height: BAR_HEIGHT }}>
                  <span className={`block rounded-t-md rounded-b-sm ${isToday ? "bg-brand-600" : "bg-brand-200"}`} style={{ height }} />
                </div>
                <span className={`text-xs font-semibold ${isToday ? "text-brand-700" : "text-ink-500"}`}>{SHORT[day.dayOfWeek]}</span>
                <span className="flex h-2 gap-0.5" aria-hidden="true">
                  {Array.from({ length: Math.min(4, day.dueOpen) }, (_, index) => (
                    <span key={index} className={`h-1.5 w-1.5 rounded-full ${index < day.dueOverdue ? "bg-red-600" : "bg-gold-600"}`} />
                  ))}
                </span>
              </div>
            );
          })}
        </div>
        <div className="mt-3 flex flex-wrap gap-3 text-xs text-ink-500">
          <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-brand-200" aria-hidden="true" />Số tiết dạy</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-gold-600" aria-hidden="true" />Việc đến hạn</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-red-600" aria-hidden="true" />Quá hạn</span>
        </div>
        {data.week.cancelled.length > 0 ? (
          <p className="mt-3 border-t border-canvas-200 pt-3 text-[12.5px] text-ink-500">
            Nghỉ: {data.week.cancelled.map((item) => `${item.label} (${SHORT[new Date(`${item.date}T00:00:00Z`).getUTCDay() === 0 ? 8 : new Date(`${item.date}T00:00:00Z`).getUTCDay() + 1]})`).join(" · ")}
          </p>
        ) : null}
      </div>
    </section>
  );
}
