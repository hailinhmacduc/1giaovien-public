import React from "react";
import type { WeekSummary } from "@soanday/domain";
import { BarChart3, BookOpen, CalendarCheck, Clock, Users } from "../ui/icons.js";

export function WeekSummaryCard({ summary }: { summary: WeekSummary }) {
  const rows = [
    { icon: CalendarCheck, label: "Tổng số tiết dạy", value: String(summary.totalPeriods) },
    { icon: BookOpen, label: "Số lớp đang dạy", value: String(summary.classCount) },
    { icon: Users, label: "Số môn học", value: String(summary.subjectCount) },
    { icon: Clock, label: "Tiết dạy trung bình/ngày", value: summary.averagePerTeachingDay.toFixed(1) },
  ];
  return (
    <section className="rounded-2xl border border-soft bg-white p-4 shadow-card">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-ink-900">
        <BarChart3 className="h-4 w-4 text-brand-600" aria-hidden="true" /> Tổng quan tuần này
      </h2>
      <dl className="mt-3 space-y-2.5">
        {rows.map((row) => (
          <div key={row.label} className="flex items-center justify-between gap-3">
            <dt className="flex items-center gap-2 text-sm text-ink-700">
              <row.icon className="h-4 w-4 text-ink-300" aria-hidden="true" /> {row.label}
            </dt>
            <dd className="font-display text-lg font-bold text-ink-900">{row.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
