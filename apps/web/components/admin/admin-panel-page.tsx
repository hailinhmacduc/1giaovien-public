"use client";

import React, { useEffect, useRef, useState } from "react";
import { Download } from "../ui/icons.js";
import { AdminActivityFeed } from "./admin-activity-feed.js";
import { AdminAiQuota } from "./admin-ai-quota.js";
import { AdminFeatureUsage } from "./admin-feature-usage.js";
import { AdminInsights, type AdminInsight } from "./admin-insights.js";
import { AdminKpiRow } from "./admin-kpi-row.js";
import { AdminTrafficChart } from "./admin-traffic-chart.js";
import { AdminUserDrawer } from "./admin-user-drawer.js";
import { AdminUsersTable } from "./admin-users-table.js";
import { buildAdminReportCsv } from "../../lib/admin/admin-report.js";
import type {
  AdminRange,
  AdminPlan,
  AdminUser,
  AdminUserStatus,
} from "../../lib/admin/mock-data.js";
import type {
  AdminAccount,
  AdminAccountPatch,
} from "../../lib/admin/admin-account-service.js";
import type { AdminLiveAnalytics } from "../../lib/admin/admin-live-types.js";
import { ADMIN_PLAN_LABEL } from "../../lib/admin/plan-labels.js";
import { useAdminSummaryRange } from "./use-admin-summary-range.js";
import { IntentNavigationLink } from "../intent-navigation-link.js";

const EMPTY_POINTS = {
  today: [],
  "7d": [],
  "30d": [],
  quarter: [],
} as AdminLiveAnalytics["traffic"]["points"];
const PLAN_LABEL: Record<AdminAccount["plan"], AdminPlan> = ADMIN_PLAN_LABEL;

function initials(value: string): string {
  return (
    value
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(-2)
      .map((part) => part[0])
      .join("")
      .toLocaleUpperCase() || "TK"
  );
}

function accountToUser(account: AdminAccount): AdminUser {
  const name =
    account.fullName.trim() || account.email || "Tài khoản chưa đặt tên";
  return {
    id: account.id,
    initials: initials(name),
    name,
    email: account.email,
    role: account.role,
    plan: PLAN_LABEL[account.plan],
    status:
      account.accountStatus === "locked" ? "paused" : account.accountStatus,
    lastActive: account.lastSignInAt ?? account.createdAt,
    events: [],
    topFeatures: [],
    account,
  };
}

function apiErrorMessage(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== "object") return fallback;
  const error = (payload as { error?: unknown }).error;
  if (error === "dependency_conflict") {
    const detail = (payload as { detail?: unknown }).detail;
    const blockers = typeof detail === "string" && detail.trim() ? ` Tài khoản còn ${detail}.` : "";
    return `Tài khoản còn nội dung nên chưa thể xóa.${blockers} Hãy xóa nội dung đó trước, hoặc dùng "Khóa đăng nhập" nếu chỉ cần ngăn truy cập.`;
  }
  if (error === "self_delete")
    return "Bạn không thể xóa chính tài khoản quản trị đang đăng nhập.";
  if (error === "primary_admin_protected")
    return "Không thể xóa tài khoản quản trị cao nhất.";
  if (error === "confirmation_mismatch") return "Email xác nhận chưa khớp.";
  if (error === "invalid_input") return "Thông tin cập nhật chưa hợp lệ.";
  return fallback;
}

export function AdminPanelPage({
  analytics: initialAnalytics,
  remoteRanges = false,
  canManagePlatform = false,
}: {
  analytics?: AdminLiveAnalytics;
  remoteRanges?: boolean;
  canManagePlatform?: boolean;
}): JSX.Element {
  const remote = useAdminSummaryRange("overview", initialAnalytics, remoteRanges);
  const { range, setRange } = remote;
  const analytics = remote.data;
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<AdminUserStatus | "all">("all");
  const [plan, setPlan] = useState<AdminPlan | "all">("all");
  const [users, setUsers] = useState<AdminUser[]>(() => analytics?.users ?? []);
  const [selectedUser, setSelectedUser] = useState<AdminUser | null>(null);
  const [drawerAction, setDrawerAction] = useState<"view" | "edit" | "delete">(
    "view",
  );
  const [reportStatus, setReportStatus] = useState<string | null>(null);
  const drawerTriggerRef = useRef<HTMLButtonElement | null>(null);
  const points = analytics?.traffic.points ?? EMPTY_POINTS;
  useEffect(() => {
    setUsers(analytics?.users ?? []);
  }, [analytics]);
  const insights: AdminInsight[] = [
    {
      title: "Khung giờ cao điểm",
      detail: points[range]?.length
        ? "Khoảng có nhiều session nhất trong dữ liệu page view của kỳ đã chọn."
        : "Chưa có page view trong kỳ để xác định thời điểm cao điểm.",
      value: points[range]?.length
        ? points[range].reduce(
            (peak, point) => (point.sessions > peak.sessions ? point : peak),
            points[range][0]!,
          ).label
        : undefined,
      targetId: "traffic-chart-title",
    },
    {
      title: "Tính năng nổi bật",
      detail: analytics?.featureUsage.length
        ? "Xếp hạng theo session thực tế từ telemetry."
        : "Chưa có page view tính năng trong kỳ.",
      value: analytics?.featureUsage[0]?.name,
      targetId: "feature-usage-title",
    },
    {
      title: "Theo dõi tài khoản",
      detail: analytics
        ? "Danh sách lấy trực tiếp từ Supabase Auth."
        : "Chưa tải được dữ liệu tài khoản.",
      value: analytics
        ? `${(analytics.accountsTotal ?? users.length).toLocaleString("vi-VN")} tài khoản`
        : undefined,
      targetId: "active-accounts-title",
    },
  ];

  const closeDrawer = () => {
    drawerTriggerRef.current?.focus();
    setSelectedUser(null);
    setDrawerAction("view");
  };

  const selectUser = (
    user: AdminUser,
    action: "view" | "edit" | "delete" = "view",
  ) => {
    setDrawerAction(action);
    setSelectedUser(user);
  };

  const updateAccount = async (
    userId: string,
    patch: AdminAccountPatch,
  ): Promise<void> => {
    const response = await fetch(`/api/admin/accounts/${userId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    const payload: unknown = await response.json().catch(() => null);
    if (
      !response.ok ||
      !payload ||
      typeof payload !== "object" ||
      !("account" in payload)
    )
      throw new Error(
        apiErrorMessage(
          payload,
          "Không thể cập nhật tài khoản. Vui lòng thử lại.",
        ),
      );
    remote.refresh();
    applyAccount(userId, (payload as { account: AdminAccount }).account);
  };

  const applyAccount = (userId: string, account: AdminAccount): void => {
    const next = accountToUser(account);
    setUsers((current) => current.map((user) => (user.id === userId ? next : user)));
    setSelectedUser((current) => (current?.id === userId ? next : current));
  };

  const deleteAccount = async (
    userId: string,
    confirmEmail: string,
  ): Promise<void> => {
    const response = await fetch(`/api/admin/accounts/${userId}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirmEmail }),
    });
    const payload: unknown =
      response.status === 204 ? null : await response.json().catch(() => null);
    if (!response.ok)
      throw new Error(
        apiErrorMessage(payload, "Chưa thể xóa tài khoản. Vui lòng thử lại."),
      );
    // Tài khoản không biến mất nữa: nó chuyển sang trạng thái chờ xóa 7 ngày.
    remote.refresh();
    const queued = (payload as { account?: AdminAccount } | null)?.account;
    if (queued) applyAccount(userId, queued);
    closeDrawer();
  };

  const purgeAccount = async (userId: string, confirmEmail: string): Promise<void> => {
    const response = await fetch(`/api/admin/accounts/${userId}/purge`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirmEmail }),
    });
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok)
      throw new Error(
        apiErrorMessage(payload, "Chưa thể xóa tài khoản. Vui lòng thử lại."),
      );
    // Tài khoản không còn tồn tại: bỏ khỏi danh sách đang hiển thị rồi đọc lại.
    setUsers((current) => current.filter((user) => user.id !== userId));
    remote.refresh();
    closeDrawer();
  };

  const restoreAccount = async (userId: string): Promise<void> => {
    const response = await fetch(`/api/admin/accounts/${userId}/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok)
      throw new Error(
        apiErrorMessage(payload, "Chưa thể khôi phục tài khoản. Vui lòng thử lại."),
      );
    remote.refresh();
    const restored = (payload as { account?: AdminAccount } | null)?.account;
    if (restored) applyAccount(userId, restored);
  };

  const showInsightDetail = (insight: AdminInsight) => {
    if (!insight.targetId) return;
    const target = document.getElementById(insight.targetId);
    if (!target) return;
    const prefersReducedMotion =
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
        : false;
    target.scrollIntoView?.({
      behavior: prefersReducedMotion ? "auto" : "smooth",
      block: "center",
    });
    if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
    target.focus({ preventScroll: true });
  };

  const exportReport = () => {
    const csv = buildAdminReportCsv(range, analytics?.kpis ?? []);
    if (
      typeof document === "undefined" ||
      typeof URL === "undefined" ||
      typeof URL.createObjectURL !== "function"
    ) {
      setReportStatus(`Báo cáo ${range} đã sẵn sàng.`);
      return;
    }

    const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" });
    const href = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = href;
    anchor.download = `1giaovien-admin-${range}.csv`;
    anchor.click();
    URL.revokeObjectURL(href);
    setReportStatus(`Báo cáo ${range} đã sẵn sàng.`);
  };

  return (
    <div className="min-w-0 max-w-full overflow-x-clip">
      <div className="min-w-0" aria-labelledby="admin-panel-title">
          <header className="flex flex-col gap-4 border-b border-canvas-200 pb-5 sm:gap-5 sm:pb-6 xl:flex-row xl:items-end xl:justify-between">
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gold-700">
                ADMIN CONSOLE
              </p>
              <h1
                id="admin-panel-title"
                className="mt-2 text-2xl font-semibold tracking-tight text-ink-900 sm:text-4xl"
              >
                Tổng quan quản trị
              </h1>
              <p className="mt-3 max-w-2xl text-sm leading-6 text-ink-600 sm:text-base">
                Theo dõi sức khỏe tài khoản, lưu lượng và cách người dùng đang
                sử dụng 1giaovien.
              </p>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center xl:justify-end">
              <label className="min-w-0 text-sm font-medium text-ink-700">
                <span className="sr-only">Khoảng thời gian</span>
                <select
                  aria-label="Khoảng thời gian"
                  value={remote.requestedRange}
                  onChange={(event) =>
                    setRange(event.target.value as AdminRange)
                  }
                  className="w-full rounded-xl border border-soft bg-canvas-50 px-3 py-2.5 text-sm text-ink-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100 sm:w-auto"
                >
                  <option value="today">Hôm nay · GMT+7</option>
                  <option value="7d">7 ngày qua</option>
                  <option value="30d">30 ngày qua</option>
                  <option value="quarter">Quý này</option>
                </select>
              </label>
              <p className="text-sm text-ink-500" role="status">
                {analytics
                  ? `Cập nhật lúc ${new Intl.DateTimeFormat("vi-VN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Ho_Chi_Minh" }).format(new Date(analytics.generatedAt))}`
                  : "Chưa có dữ liệu"}
              </p>
              <button
                type="button"
                onClick={exportReport}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-canvas-300 bg-canvas-50 px-4 py-2.5 text-sm font-semibold text-ink-900 transition hover:bg-canvas-100 focus:outline-none focus:ring-2 focus:ring-brand-300 motion-reduce:transition-none"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                Xuất báo cáo
              </button>
              {reportStatus ? (
                <p
                  role="status"
                  aria-label="Trạng thái báo cáo"
                  className="text-xs font-semibold text-jade-700"
                >
                  {reportStatus}
                </p>
              ) : null}
            </div>
          </header>

          <div className="mt-6">
            {remote.loading ? <p role="status">Đang tải khoảng thời gian…</p> : null}
            {remote.error ? <p role="alert">Không tải được dữ liệu. <button type="button" onClick={remote.retry}>Thử lại</button></p> : null}
            <AdminKpiRow kpis={analytics?.kpis ?? []} />
          </div>

          <section
            className="mt-6 grid min-w-0 gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)]"
            aria-label="Lưu lượng và điểm nhấn"
          >
            <AdminTrafficChart range={range} points={points[range]} />
            <AdminInsights insights={insights} onDetail={showInsightDetail} />
          </section>

          <section
            className="mt-6 grid min-w-0 gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(18rem,2fr)]"
            aria-label="Quota AI và tính năng"
          >
            <AdminAiQuota snapshot={analytics?.aiQuota.today} />
            <AdminFeatureUsage features={analytics?.featureUsage ?? []} />
          </section>

          <section
            className="mt-8 min-w-0"
            aria-labelledby="active-accounts-title"
          >
            <div className="mb-4">
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-700">
                Vận hành tài khoản
              </p>
              <h2
                id="active-accounts-title"
                className="mt-1 text-xl font-semibold text-ink-900"
              >
                Tài khoản hoạt động gần đây
              </h2>
            </div>
            {remoteRanges ? <p className="mb-3 text-sm text-ink-600">{users.length} tài khoản hoạt động gần nhất · <IntentNavigationLink href="/admin/accounts" className="font-semibold text-brand-700">Xem và tìm trong tất cả {analytics?.accountsTotal ?? 0} tài khoản</IntentNavigationLink></p> : null}
            <div className="grid min-w-0 grid-cols-1 gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)] xl:items-start">
              <AdminUsersTable
                users={users}
                query={query}
                status={status}
                plan={plan}
                onQueryChange={setQuery}
                onStatusChange={setStatus}
                onPlanChange={setPlan}
                onSelect={(user) => selectUser(user)}
                onManage={
                  canManagePlatform
                    ? (user, action) => selectUser(user, action)
                    : undefined
                }
                onSelectTrigger={(trigger) => {
                  drawerTriggerRef.current = trigger;
                }}
              />
              <AdminActivityFeed activities={analytics?.activities ?? []} />
            </div>
          </section>
        </div>
      <AdminUserDrawer
        user={selectedUser}
        initialAction={drawerAction}
        onClose={closeDrawer}
        onUpdate={canManagePlatform ? updateAccount : undefined}
        onDelete={canManagePlatform ? deleteAccount : undefined}
        onRestore={canManagePlatform ? restoreAccount : undefined}
        onPurge={canManagePlatform ? purgeAccount : undefined}
      />
    </div>
  );
}
