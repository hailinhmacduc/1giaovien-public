"use client";

import React, { useMemo, useState } from "react";
import { Laptop, LayoutGrid, Phone } from "../ui/icons.js";
import { Card } from "../ui/card.js";
import { AdminSurfaceFrame } from "./admin-surface-frame.js";
import { AdminTrafficChart } from "./admin-traffic-chart.js";
import { AdminAiQuota } from "./admin-ai-quota.js";
import { AdminFeatureUsage } from "./admin-feature-usage.js";
import type { AdminRange } from "../../lib/admin/mock-data.js";
import type { AdminLiveAnalytics } from "../../lib/admin/admin-live-types.js";
import { useAdminSummaryRange } from "./use-admin-summary-range.js";

const DEVICE_ICONS = { desktop: Laptop, mobile: Phone, tablet: LayoutGrid } as const;

const RANGE_NOUN: Record<AdminRange, string> = {
  today: "hôm nay",
  "7d": "7 ngày qua",
  "30d": "30 ngày qua",
  quarter: "quý này",
};

const PREVIOUS_LABEL: Record<AdminRange, string> = {
  today: "so với hôm qua",
  "7d": "so với 7 ngày trước đó",
  "30d": "so với 30 ngày trước đó",
  quarter: "so với quý trước",
};

const number = (value: number) => value.toLocaleString("vi-VN");

function changeText(current: number, previous: number | null | undefined): { label: string; tone: string } {
  if (previous == null) return { label: "Chưa có kỳ trước để so sánh", tone: "text-ink-500" };
  if (previous === 0) return { label: "Kỳ trước chưa có dữ liệu", tone: "text-ink-500" };
  const delta = Math.round(((current - previous) / previous) * 1000) / 10;
  return {
    label: `${delta >= 0 ? "+" : ""}${delta.toLocaleString("vi-VN")}% so với kỳ trước (${number(previous)})`,
    tone: delta >= 0 ? "text-jade-700" : "text-rose-700",
  };
}

function StatCard({ label, value, hint, tone = "text-ink-500" }: { label: string; value: string; hint: string; tone?: string }): JSX.Element {
  return (
    <Card>
      <p className="text-sm text-ink-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-ink-900">{value}</p>
      <p className={`mt-1 text-xs font-semibold ${tone}`}>{hint}</p>
    </Card>
  );
}

export function AdminTrafficPage({ analytics: suppliedAnalytics, aiQuota: suppliedAiQuota, featureUsage: suppliedFeatureUsage, generatedAt: suppliedGeneratedAt, initial }: { analytics?: AdminLiveAnalytics["traffic"]; aiQuota?: AdminLiveAnalytics["aiQuota"]; featureUsage?: AdminLiveAnalytics["featureUsage"]; generatedAt?: string; initial?: AdminLiveAnalytics }): JSX.Element {
  const remote = useAdminSummaryRange("traffic", initial, Boolean(initial));
  const { range, setRange } = remote;
  const analytics = remote.data?.traffic ?? suppliedAnalytics;
  const aiQuota = remote.data?.aiQuota ?? suppliedAiQuota;
  const featureUsage = remote.data?.featureUsage ?? suppliedFeatureUsage ?? [];
  const generatedAt = remote.data?.generatedAt ?? suppliedGeneratedAt;
  const [source, setSource] = useState("all");
  const points = analytics?.points ?? { today: [], "7d": [], "30d": [], quarter: [] };
  const sourceData = analytics?.sources ?? { today: [], "7d": [], "30d": [], quarter: [] };
  const devices = analytics?.devices ?? [];
  const topPages = analytics?.topPages ?? [];
  const engagement = analytics?.engagement ?? null;
  const previousTotals = analytics?.previousTotals ?? null;
  const sources = useMemo(
    () => sourceData[range].filter((item) => source === "all" || item.id === source),
    [range, source, sourceData],
  );
  const totalSessions = analytics?.totals[range]?.sessions ?? points[range].reduce((sum, item) => sum + item.sessions, 0);
  const totalUsers = analytics?.totals[range]?.users ?? points[range].reduce((sum, item) => sum + item.users, 0);
  const averageDuration = analytics?.averageSessionSeconds == null ? "—" : `${Math.floor(analytics.averageSessionSeconds / 60)}m ${String(analytics.averageSessionSeconds % 60).padStart(2, "0")}s`;
  const sessionChange = changeText(totalSessions, previousTotals?.sessions);
  const userChange = changeText(totalUsers, previousTotals?.users);

  return (
    <AdminSurfaceFrame
      activeItem="activity"
      title="Traffic & hiệu suất"
      description="Theo dõi lưu lượng, nguồn truy cập, thiết bị, trang được xem nhiều và mức dùng token AI để biết hệ thống đang được sử dụng như thế nào."
      actions={(
        <>
          <label className="text-sm font-medium text-ink-700">
            <span className="sr-only">Khoảng thời gian traffic</span>
            <select aria-label="Khoảng thời gian traffic" value={remote.requestedRange} onChange={(event) => { setRange(event.target.value as AdminRange); setSource("all"); }} className="w-full rounded-xl border border-soft bg-canvas-50 px-3 py-2.5 text-sm text-ink-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100 sm:w-auto">
              <option value="today">Hôm nay · GMT+7</option>
              <option value="7d">7 ngày qua</option>
              <option value="30d">30 ngày qua</option>
              <option value="quarter">Quý này</option>
            </select>
          </label>
          <span role="status" className="text-sm text-ink-500">{generatedAt ? `Theo giờ Việt Nam · cập nhật lúc ${new Intl.DateTimeFormat("vi-VN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Ho_Chi_Minh" }).format(new Date(generatedAt))}` : "Theo giờ Việt Nam · dữ liệu page view thực tế"}</span>
        </>
      )}
    >
      {remote.loading ? <p role="status">Đang tải khoảng thời gian…</p> : null}
      {remote.error ? <p role="alert">Không tải được dữ liệu. <button type="button" onClick={remote.retry}>Thử lại</button></p> : null}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-busy={remote.loading}>
        <StatCard label="Tổng phiên" value={number(totalSessions)} hint={sessionChange.label} tone={sessionChange.tone} />
        <StatCard label="Người dùng duy nhất" value={number(totalUsers)} hint={userChange.label} tone={userChange.tone} />
        <StatCard label="Lượt xem trang" value={engagement ? number(engagement.pageViews) : "—"} hint={engagement ? `${engagement.pagesPerSession.toLocaleString("vi-VN")} trang mỗi phiên` : "Từ các page view đã ghi nhận"} />
        <StatCard label="Thời lượng phiên TB" value={averageDuration} hint="Từ các page view đã ghi nhận" />
      </div>

      <div className="mt-6">
        <AdminTrafficChart range={range} points={points[range]} />
      </div>

      <section className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)]" aria-label="Chất lượng phiên và thiết bị">
        <Card aria-labelledby="traffic-engagement-title" className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-700">Chất lượng phiên</p>
          <h2 id="traffic-engagement-title" className="mt-1 text-lg font-semibold text-ink-900">Người dùng tương tác ra sao</h2>
          {engagement ? (
            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-canvas-200 bg-canvas-50 p-3">
                <p className="text-xs text-ink-500">Chỉ xem 1 trang rồi rời đi</p>
                <p className="mt-1 text-xl font-semibold text-ink-900">{engagement.singlePageShare.toLocaleString("vi-VN")}%</p>
                <p className="mt-1 text-xs text-ink-500">{number(engagement.singlePageSessions)} / {number(totalSessions)} phiên</p>
              </div>
              <div className="rounded-xl border border-canvas-200 bg-canvas-50 p-3">
                <p className="text-xs text-ink-500">Phiên đã đăng nhập</p>
                <p className="mt-1 text-xl font-semibold text-ink-900">{number(engagement.signedInSessions)}</p>
                <p className="mt-1 text-xs text-ink-500">{number(engagement.guestSessions)} phiên khách chưa đăng nhập</p>
              </div>
              <div className="rounded-xl border border-canvas-200 bg-canvas-50 p-3">
                <p className="text-xs text-ink-500">Người dùng quay lại</p>
                <p className="mt-1 text-xl font-semibold text-ink-900">{number(engagement.returningUsers)}</p>
                <p className="mt-1 text-xs text-ink-500">có mặt cả ở kỳ trước</p>
              </div>
              <div className="rounded-xl border border-canvas-200 bg-canvas-50 p-3">
                <p className="text-xs text-ink-500">Người dùng mới trong kỳ</p>
                <p className="mt-1 text-xl font-semibold text-ink-900">{number(engagement.newUsers)}</p>
                <p className="mt-1 text-xs text-ink-500">{PREVIOUS_LABEL[range]}</p>
              </div>
            </div>
          ) : (
            <p className="mt-5 rounded-xl border border-dashed border-soft px-4 py-6 text-sm text-ink-500">Chưa có dữ liệu tương tác trong kỳ.</p>
          )}
        </Card>

        <Card aria-labelledby="traffic-device-title">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-700">Thiết bị</p>
          <h2 id="traffic-device-title" className="mt-1 text-lg font-semibold text-ink-900">Thiết bị truy cập</h2>
          <ul className="mt-5 space-y-4" aria-label="Tỷ trọng theo thiết bị">{devices.length ? devices.map((device) => { const Icon = DEVICE_ICONS[device.id as keyof typeof DEVICE_ICONS] ?? Laptop; return <li key={device.id}><div className="flex items-center justify-between gap-3 text-sm"><span className="flex items-center gap-2 font-medium text-ink-800"><Icon className="h-4 w-4 text-brand-600" aria-hidden="true" />{device.name}</span><span className="font-semibold text-ink-700">{device.share.toLocaleString("vi-VN")}%</span></div><div className="mt-2 h-2.5 overflow-hidden rounded-full bg-canvas-200"><div className="h-full rounded-full bg-brand-500" style={{ width: `${device.share}%` }} /></div><p className="mt-1 text-xs text-ink-500">{device.sessions.toLocaleString("vi-VN")} phiên</p></li>; }) : <li className="rounded-xl border border-dashed border-soft px-4 py-6 text-sm text-ink-500">Chưa có dữ liệu thiết bị.</li>}</ul>
        </Card>
      </section>

      <section className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)]" aria-label="Phân tích nguồn và trang">
        <Card aria-labelledby="traffic-source-title" className="min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-700">Nguồn</p><h2 id="traffic-source-title" className="mt-1 text-lg font-semibold text-ink-900">Nguồn truy cập</h2></div>
            <label className="text-sm font-medium text-ink-700"><span className="sr-only">Nguồn truy cập</span><select aria-label="Nguồn truy cập" value={source} onChange={(event) => setSource(event.target.value)} className="rounded-xl border border-soft bg-canvas-50 px-3 py-2 text-sm outline-none focus:border-brand-500"><option value="all">Tất cả nguồn</option>{sourceData[range].map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          </div>
          <div className="mt-5 overflow-visible"><table className="w-full text-left text-sm" aria-label="Nguồn truy cập theo phiên"><thead className="hidden border-b border-canvas-200 text-xs uppercase tracking-wide text-ink-500 sm:table-header-group"><tr><th className="px-3 py-3 font-semibold">Nguồn</th><th className="px-3 py-3 font-semibold">Phiên</th><th className="px-3 py-3 font-semibold">Người dùng</th><th className="px-3 py-3 text-right font-semibold">Tỷ trọng</th><th className="px-3 py-3 text-right font-semibold">So kỳ trước</th></tr></thead><tbody className="block space-y-3 sm:table-row-group sm:divide-y sm:divide-canvas-200">{sources.map((item) => <tr key={item.id} className="block rounded-xl border border-canvas-200 bg-canvas-50 p-3 sm:table-row sm:rounded-none sm:border-0 sm:bg-transparent sm:p-0"><td className="block px-0 py-1 font-semibold text-ink-900 sm:table-cell sm:px-3 sm:py-3">{item.name}</td><td className="block px-0 py-1 text-ink-600 sm:table-cell sm:px-3 sm:py-3"><span className="mr-2 text-xs font-semibold uppercase tracking-wide text-ink-400 sm:hidden">Phiên</span>{item.sessions.toLocaleString("vi-VN")}</td><td className="block px-0 py-1 text-ink-600 sm:table-cell sm:px-3 sm:py-3"><span className="mr-2 text-xs font-semibold uppercase tracking-wide text-ink-400 sm:hidden">Người dùng</span>{item.users.toLocaleString("vi-VN")}</td><td className="block px-0 py-1 text-right font-semibold text-ink-700 sm:table-cell sm:px-3 sm:py-3"><span className="float-left text-xs font-semibold uppercase tracking-wide text-ink-400 sm:hidden">Tỷ trọng</span>{item.share.toLocaleString("vi-VN")}%</td><td className={`block px-0 py-1 text-right font-semibold sm:table-cell sm:px-3 sm:py-3 ${item.change == null ? "text-ink-400" : item.change >= 0 ? "text-jade-700" : "text-rose-700"}`}><span className="float-left text-xs font-semibold uppercase tracking-wide text-ink-400 sm:hidden">So kỳ trước</span>{item.change == null ? "—" : `${item.change >= 0 ? "+" : ""}${item.change.toLocaleString("vi-VN")}%`}</td></tr>)}{!sources.length ? <tr><td colSpan={5} className="px-3 py-8 text-center text-sm text-ink-500">Chưa có page view trong kỳ.</td></tr> : null}</tbody></table></div>
        </Card>

        <Card aria-labelledby="traffic-pages-title" className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-700">Nội dung</p>
          <h2 id="traffic-pages-title" className="mt-1 text-lg font-semibold text-ink-900">Trang được xem nhiều</h2>
          <ol className="mt-5 space-y-4" aria-label="Trang được xem nhiều nhất">
            {topPages.length ? topPages.map((page, index) => (
              <li key={page.path}>
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <p className="min-w-0 truncate font-medium text-ink-900" title={page.path}><span className="mr-2 text-xs font-semibold text-ink-400">{index + 1}</span>{page.path}</p>
                  <p className="shrink-0 font-semibold text-ink-700">{page.share.toLocaleString("vi-VN")}%</p>
                </div>
                <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-canvas-200">
                  <div className="h-full rounded-full bg-brand-500" style={{ width: `${Math.min(100, Math.max(0, page.share))}%` }} />
                </div>
                <p className="mt-1 text-xs text-ink-500">{number(page.views)} lượt xem · {number(page.sessions)} phiên</p>
              </li>
            )) : <li className="rounded-xl border border-dashed border-soft px-4 py-6 text-sm text-ink-500">Chưa có lượt xem trang trong kỳ.</li>}
          </ol>
        </Card>
      </section>

      <section className="mt-6" aria-label="Quota AI">
        <AdminAiQuota snapshot={aiQuota?.[range]} rangeLabel={RANGE_NOUN[range]} freshnessLabel={`Theo kỳ ${RANGE_NOUN[range]}`} />
      </section>

      <section className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1.35fr)_minmax(18rem,1fr)]" aria-label="Chi phí AI và tính năng">
        <Card aria-labelledby="ai-quota-note-title">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-700">Theo dõi hạn mức</p>
          <h2 id="ai-quota-note-title" className="mt-1 text-lg font-semibold text-ink-900">Kiểm soát chi phí AI</h2>
          <p className="mt-2 text-sm leading-6 text-ink-600">Dùng bảng token theo người dùng để phát hiện tài khoản có mức sử dụng bất thường, sau đó điều chỉnh gói subscription hoặc quota tương ứng.</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl bg-canvas-100 p-3"><p className="text-xs text-ink-500">Chu kỳ đo</p><p className="mt-1 font-semibold text-ink-900">{RANGE_NOUN[range]}</p></div>
            <div className="rounded-xl bg-canvas-100 p-3"><p className="text-xs text-ink-500">Múi giờ</p><p className="mt-1 font-semibold text-ink-900">GMT+7</p></div>
            <div className="rounded-xl bg-canvas-100 p-3"><p className="text-xs text-ink-500">Nguồn dữ liệu</p><p className="mt-1 font-semibold text-ink-900">ai_usage_events</p></div>
          </div>
        </Card>
        <AdminFeatureUsage features={featureUsage} />
      </section>
    </AdminSurfaceFrame>
  );
}
