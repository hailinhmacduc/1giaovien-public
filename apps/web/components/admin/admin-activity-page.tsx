"use client";

import React, { useMemo, useState } from "react";
import { Activity, Search, ShieldCheck, SlidersHorizontal } from "../ui/icons.js";
import { Card } from "../ui/card.js";
import { AdminSurfaceFrame } from "./admin-surface-frame.js";
import type { AdminActivity } from "../../lib/admin/mock-data.js";

const SURFACES = ["Tài khoản", "Quota AI", "Tạo giáo án", "Kho học liệu", "Slide bài giảng", "Phiếu học tập", "Soạn giáo án", "Lớp học", "Xuất bản", "Quản trị", "Hệ thống", "Phần mềm"];

export function AdminActivityPage({ activities = [] }: { activities?: AdminActivity[] }): JSX.Element {
  const [query, setQuery] = useState("");
  const [surface, setSurface] = useState("all");
  const filteredActivities = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase();
    return activities.filter((item) => {
      const haystack = `${item.actor} ${item.action} ${item.surface} ${item.detail}`.toLocaleLowerCase();
      return (!normalized || haystack.includes(normalized)) && (surface === "all" || item.surface === surface);
    });
  }, [activities, query, surface]);
  const reset = () => { setQuery(""); setSurface("all"); };

  return (
    <AdminSurfaceFrame
      activeItem="settings"
      title="Nhật ký hệ thống"
      description="Tìm lại các hoạt động quan trọng của quản trị viên, người dùng và các tác vụ nền trong một dòng thời gian dễ đọc."
      actions={<span className="inline-flex items-center gap-2 rounded-full bg-jade-50 px-3 py-1.5 text-xs font-semibold text-jade-700"><span className="h-2 w-2 rounded-full bg-jade-500" aria-hidden="true" />Đang ghi nhận hoạt động</span>}
    >
      <div className="grid gap-4 sm:grid-cols-3"><Card><div className="flex items-center gap-3"><Activity className="h-5 w-5 text-brand-600" aria-hidden="true" /><div><p className="text-sm text-ink-500">Sự kiện đã ghi nhận</p><p className="mt-1 text-2xl font-semibold text-ink-900">{activities.length.toLocaleString("vi-VN")}</p></div></div></Card><Card><div className="flex items-center gap-3"><ShieldCheck className="h-5 w-5 text-jade-700" aria-hidden="true" /><div><p className="text-sm text-ink-500">Tác vụ quản trị</p><p className="mt-1 text-2xl font-semibold text-ink-900">{activities.filter((item) => item.surface === "Tài khoản").length.toLocaleString("vi-VN")}</p></div></div></Card><Card><div className="flex items-center gap-3"><SlidersHorizontal className="h-5 w-5 text-gold-700" aria-hidden="true" /><div><p className="text-sm text-ink-500">Tác vụ tự động</p><p className="mt-1 text-2xl font-semibold text-ink-900">{activities.filter((item) => item.actor === "Hệ thống").length.toLocaleString("vi-VN")}</p></div></div></Card></div>

      <Card className="mt-6" aria-labelledby="activity-log-title"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-700">Audit trail</p><h2 id="activity-log-title" className="mt-1 text-lg font-semibold text-ink-900">Hoạt động gần đây</h2></div><p className="text-sm text-ink-500">{filteredActivities.length} sự kiện</p></div><div className="mt-5 grid gap-3 md:grid-cols-[minmax(0,1fr)_auto_auto]"><label className="relative block"><span className="sr-only">Tìm trong nhật ký</span><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" aria-hidden="true" /><input aria-label="Tìm trong nhật ký" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Actor, hành động hoặc chi tiết" className="w-full rounded-xl border border-soft bg-canvas-50 py-2.5 pl-9 pr-3 text-sm outline-none placeholder:text-ink-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100" /></label><label className="text-sm font-medium text-ink-700"><span className="sr-only">Bề mặt hoạt động</span><select aria-label="Bề mặt hoạt động" value={surface} onChange={(event) => setSurface(event.target.value)} className="w-full rounded-xl border border-soft bg-canvas-50 px-3 py-2.5 text-sm outline-none focus:border-brand-500 sm:w-auto"><option value="all">Mọi bề mặt</option>{SURFACES.map((value) => <option key={value} value={value}>{value}</option>)}</select></label><button type="button" onClick={reset} className="rounded-xl border border-canvas-300 px-3 py-2.5 text-sm font-semibold text-ink-700 transition hover:bg-canvas-100 focus:outline-none focus:ring-2 focus:ring-brand-300 motion-reduce:transition-none" aria-label="Xóa bộ lọc nhật ký">Xóa bộ lọc</button></div>
        {filteredActivities.length ? <ol className="mt-6 divide-y divide-canvas-200" aria-label="Danh sách nhật ký hệ thống">{filteredActivities.map((item) => <li key={item.id} className="flex flex-col gap-2 py-4 first:pt-0 sm:flex-row sm:items-start sm:justify-between"><div className="flex min-w-0 gap-3"><span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-canvas-100 text-brand-600"><Activity className="h-4 w-4" aria-hidden="true" /></span><div className="min-w-0"><p className="text-sm font-semibold text-ink-900">{item.actor} <span className="font-normal text-ink-700">{item.action}</span></p><p className="mt-1 text-sm text-ink-500">{item.surface} · {item.detail}</p></div></div><time dateTime={item.at} className="shrink-0 pl-12 text-xs text-ink-400 sm:pl-0">{item.relativeTime}</time></li>)}</ol> : <div className="mt-6 rounded-xl border border-dashed border-soft px-5 py-12 text-center"><p className="font-semibold text-ink-900">Không có hoạt động phù hợp</p><p className="mt-1 text-sm text-ink-500">Thử thay đổi từ khóa hoặc bề mặt hoạt động.</p></div>}
      </Card>
    </AdminSurfaceFrame>
  );
}
