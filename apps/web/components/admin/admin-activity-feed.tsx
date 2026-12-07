import React from "react";
import { Activity } from "../ui/icons.js";
import { Card } from "../ui/card.js";
import type { AdminActivity } from "../../lib/admin/mock-data.js";

function formatActivityTime(value: string) {
  return new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Ho_Chi_Minh" }).format(new Date(value));
}

export function AdminActivityFeed({ activities }: { activities: AdminActivity[] }): JSX.Element {
  return (
    <Card aria-labelledby="admin-activity-title">
      <div className="flex items-center gap-2"><Activity className="h-5 w-5 text-brand-600" aria-hidden="true" /><div><p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-700">Nhật ký</p><h2 id="admin-activity-title" className="mt-1 text-lg font-semibold text-ink-900">Hoạt động hệ thống</h2></div></div>
      <ol className="mt-5 divide-y divide-canvas-200" aria-label="Hoạt động gần đây">
        {activities.slice(0, 5).map((activity) => <li key={activity.id} className="py-3 first:pt-0 last:pb-0"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="text-sm font-semibold text-ink-900">{activity.actor} <span className="font-normal text-ink-600">{activity.action}</span></p><p className="mt-1 truncate text-sm text-ink-500">{activity.surface} · {activity.detail}</p></div><time dateTime={activity.at} className="shrink-0 text-xs text-ink-400">{activity.relativeTime || formatActivityTime(activity.at)}</time></div></li>)}
        {!activities.length ? <li className="rounded-xl border border-dashed border-soft px-4 py-6 text-sm text-ink-500">Chưa có hoạt động thực tế được ghi nhận.</li> : null}
      </ol>
    </Card>
  );
}
