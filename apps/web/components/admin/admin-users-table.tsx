"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, Eye, Pencil, Plus, Search, Trash2, TriangleAlert } from "../ui/icons.js";
import { Card } from "../ui/card.js";
import { filterAdminUsers } from "../../lib/admin/admin-user-filters.js";
import type { AdminPlan, AdminUser, AdminUserStatus } from "../../lib/admin/mock-data.js";
import { ADMIN_PLAN_LABEL, type LegacyAdminPlan } from "../../lib/admin/plan-labels.js";
import { SUBSCRIPTION_ALERT_LABEL, resolveSubscriptionStatus } from "../../lib/admin/subscription-status.js";

const STATUS: Record<AdminUserStatus, { label: string; className: string; Icon: typeof CheckCircle2 }> = {
  active: { label: "Đang hoạt động", className: "bg-jade-50 text-jade-700", Icon: CheckCircle2 },
  pending: { label: "Chờ xác minh", className: "bg-gold-50 text-gold-700", Icon: TriangleAlert },
  paused: { label: "Tạm dừng", className: "bg-canvas-200 text-ink-600", Icon: TriangleAlert },
};

const SUBSCRIPTION_ALERT: Record<"paused" | "expired", string> = {
  expired: "bg-red-50 text-red-700",
  paused: "bg-gold-50 text-gold-700",
};

/**
 * The row shows the sign-in state and the subscription state side by side: an
 * account can be perfectly able to sign in while its plan has already lapsed.
 */
function subscriptionAlert(user: AdminUser) {
  const account = user.account;
  if (!account) return null;
  const status = resolveSubscriptionStatus(account.subscriptionStatus, account.expiresAt);
  if (status === "active") return null;
  return { label: SUBSCRIPTION_ALERT_LABEL[status], className: SUBSCRIPTION_ALERT[status] };
}

function subscriptionPill(user: AdminUser) {
  const alert = subscriptionAlert(user);
  if (!alert) return null;
  return <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${alert.className}`}><TriangleAlert className="h-3.5 w-3.5" aria-hidden="true" />{alert.label}</span>;
}

function formatExpiry(value: string) {
  return new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Asia/Ho_Chi_Minh" }).format(new Date(value));
}

function daysUntil(value: string): number {
  return Math.max(0, Math.ceil((Date.parse(value) - Date.now()) / 86_400_000));
}

/** Checkbox that can show "some rows selected" as well as on/off. */
function SelectCheckbox({ checked, indeterminate = false, label, onChange }: { checked: boolean; indeterminate?: boolean; label: string; onChange: (checked: boolean) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <input
      ref={ref}
      type="checkbox"
      aria-label={label}
      checked={checked}
      onChange={(event) => onChange(event.target.checked)}
      className="h-4 w-4 shrink-0 cursor-pointer rounded border-canvas-300 text-brand-600 focus:ring-2 focus:ring-brand-300"
    />
  );
}

/**
 * Chờ xóa là trạng thái nặng nhất một dòng có thể mang, nên nó đứng trước mọi
 * huy hiệu khác.
 */
function deletionPill(user: AdminUser) {
  const purgeAfter = user.account?.purgeAfter;
  if (!purgeAfter) return null;
  return <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-1 text-xs font-semibold text-red-800"><TriangleAlert className="h-3.5 w-3.5" aria-hidden="true" />Chờ xóa · còn {daysUntil(purgeAfter)} ngày</span>;
}

function statusPill(status: AdminUserStatus) {
  const { label, className, Icon } = STATUS[status];
  return <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${className}`}><Icon className="h-3.5 w-3.5" aria-hidden="true" />{label}</span>;
}

function formatLastActive(value: string) {
  return new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Ho_Chi_Minh" }).format(new Date(value));
}

const PLAN_ORDER: readonly LegacyAdminPlan[] = ["free", "lite", "medium", "pro", "max"];

const PLAN_CHIP = "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 transition focus:outline-none focus:ring-2 focus:ring-brand-300 motion-reduce:transition-none";

/**
 * Whole-inventory counts, so an admin sees the shape of the user base without
 * paging through it. Each plan doubles as a filter — clicking the chip again
 * clears it. Hidden when the database predates the summary, because a row of
 * zeroes would read as a real answer.
 */
function PlanBreakdown({
  planSummary,
  pendingDeletionCount,
  plan,
  onPlanChange,
}: {
  planSummary?: Partial<Record<LegacyAdminPlan, number>>;
  pendingDeletionCount?: number;
  plan: AdminPlan | "all";
  onPlanChange: (plan: AdminPlan | "all") => void;
}): JSX.Element | null {
  if (!planSummary) return null;
  return (
    <div role="group" aria-label="Tài khoản theo gói" className="mt-4 flex flex-wrap gap-2">
      {PLAN_ORDER.map((key) => {
        const label = ADMIN_PLAN_LABEL[key];
        const selected = plan === label;
        return (
          <button
            key={key}
            type="button"
            aria-label={`Lọc theo gói ${label}`}
            aria-pressed={selected}
            onClick={() => onPlanChange(selected ? "all" : label)}
            className={`${PLAN_CHIP} ${selected ? "border-brand-600 bg-brand-600 text-white" : "border-canvas-200 bg-canvas-100 text-ink-600 hover:bg-canvas-200"}`}
          >
            <span className="text-xs font-medium">{label}</span>
            <span className={`text-xs font-bold ${selected ? "text-white" : "text-ink-900"}`}>{planSummary[key] ?? 0}</span>
          </button>
        );
      })}
      {pendingDeletionCount === undefined ? null : (
        <span className={`${PLAN_CHIP} border-red-200 bg-red-50`}>
          <span className="text-xs font-medium text-red-700">Chờ xóa</span>
          <span className="text-xs font-bold text-red-800">{pendingDeletionCount}</span>
        </span>
      )}
    </div>
  );
}

type AdminUsersTableBaseProps = {
  users: AdminUser[];
  serverFiltered?: boolean;
  total?: number;
  planSummary?: Partial<Record<LegacyAdminPlan, number>>;
  pendingDeletionCount?: number;
  onSelect: (user: AdminUser) => void;
  onSelectTrigger?: (trigger: HTMLButtonElement) => void;
  onManage?: (user: AdminUser, action: "edit" | "delete") => void;
  onAddAccount?: () => void;
  /** Row checkboxes appear only when a parent owns a selection (bulk actions). */
  selectedIds?: ReadonlySet<string>;
  onToggleSelected?: (userIds: string[], selected: boolean) => void;
  /** Rendered between the filters and the rows, e.g. the bulk action bar. */
  selectionToolbar?: React.ReactNode;
};

type AdminUsersTableControlledProps = {
  query: string;
  status: AdminUserStatus | "all";
  plan: AdminPlan | "all";
  onQueryChange: (query: string) => void;
  onStatusChange: (status: AdminUserStatus | "all") => void;
  onPlanChange: (plan: AdminPlan | "all") => void;
};

type AdminUsersTableUncontrolledProps = {
  query?: never;
  status?: never;
  plan?: never;
  onQueryChange?: never;
  onStatusChange?: never;
  onPlanChange?: never;
};

type AdminUsersTableProps = AdminUsersTableBaseProps & (AdminUsersTableControlledProps | AdminUsersTableUncontrolledProps);

export function AdminUsersTable({
  users,
  serverFiltered = false,
  total,
  planSummary,
  pendingDeletionCount,
  onSelect,
  onSelectTrigger,
  onManage,
  onAddAccount,
  selectedIds,
  onToggleSelected,
  selectionToolbar,
  query: controlledQuery,
  status: controlledStatus,
  plan: controlledPlan,
  onQueryChange,
  onStatusChange,
  onPlanChange,
}: AdminUsersTableProps): JSX.Element {
  const [internalQuery, setInternalQuery] = useState("");
  const [internalStatus, setInternalStatus] = useState<AdminUserStatus | "all">("all");
  const [internalPlan, setInternalPlan] = useState<AdminPlan | "all">("all");
  const query = controlledQuery ?? internalQuery;
  const status = controlledStatus ?? internalStatus;
  const plan = controlledPlan ?? internalPlan;
  const updateQuery = onQueryChange ?? setInternalQuery;
  const updateStatus = onStatusChange ?? setInternalStatus;
  const updatePlan = onPlanChange ?? setInternalPlan;
  const filteredUsers = useMemo(() => serverFiltered ? users : filterAdminUsers(users, query, status, plan), [users, query, status, plan, serverFiltered]);
  const resetFilters = () => { updateQuery(""); updateStatus("all"); updatePlan("all"); };
  const selectable = Boolean(selectedIds && onToggleSelected);
  const pageIds = filteredUsers.map((user) => user.id);
  const selectedOnPage = selectable ? pageIds.filter((id) => selectedIds!.has(id)).length : 0;
  const togglePage = (checked: boolean) => onToggleSelected?.(pageIds, checked);

  return (
    <Card className="min-w-0" aria-labelledby="admin-users-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-700">Tài khoản</p>
          <h2 id="admin-users-title" className="mt-1 text-lg font-semibold text-ink-900">Người dùng</h2>
        </div>
        <p className="text-sm text-ink-500">{total ?? filteredUsers.length} tài khoản</p>
      </div>

      <PlanBreakdown planSummary={planSummary} pendingDeletionCount={pendingDeletionCount} plan={plan} onPlanChange={updatePlan} />

      {onAddAccount ? <div data-mobile-account-toolbar className="mt-4 grid grid-cols-1 gap-2 sm:hidden"><button type="button" onClick={onAddAccount} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-brand-200 bg-brand-50 px-3 py-2.5 text-sm font-semibold text-brand-700 hover:bg-brand-100 focus:outline-none focus:ring-2 focus:ring-brand-300"><Plus className="h-4 w-4" aria-hidden="true" />Tạo tài khoản</button></div> : null}

      <div className="mt-5 grid gap-3 md:grid-cols-[minmax(0,1fr)_auto_auto]">
        <label className="relative block">
          <span className="sr-only">Tìm tài khoản</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" aria-hidden="true" />
          <input aria-label="Tìm tài khoản" type="search" value={query} onChange={(event) => updateQuery(event.target.value)} placeholder="Tên hoặc email" className="w-full rounded-xl border border-soft bg-canvas-50 py-2.5 pl-9 pr-3 text-sm text-ink-900 outline-none placeholder:text-ink-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
        </label>
        <label className="text-sm font-medium text-ink-700"><span className="sr-only">Trạng thái</span><select aria-label="Trạng thái" value={status} onChange={(event) => updateStatus(event.target.value as AdminUserStatus | "all")} className="w-full rounded-xl border border-soft bg-canvas-50 px-3 py-2.5 text-sm outline-none focus:border-brand-500"><option value="all">Mọi trạng thái</option><option value="active">Đang hoạt động</option><option value="pending">Chờ xác minh</option><option value="paused">Tạm dừng</option></select></label>
        <label className="text-sm font-medium text-ink-700"><span className="sr-only">Gói dịch vụ</span><select aria-label="Gói dịch vụ" value={plan} onChange={(event) => updatePlan(event.target.value as AdminPlan | "all")} className="w-full rounded-xl border border-soft bg-canvas-50 px-3 py-2.5 text-sm outline-none focus:border-brand-500"><option value="all">Mọi gói</option><option value={ADMIN_PLAN_LABEL.free}>{ADMIN_PLAN_LABEL.free}</option><option value="Lite">Lite</option><option value="Standard">Standard</option><option value="Pro">Pro</option><option value="Team">Team</option></select></label>
      </div>

      {selectionToolbar}

      <div className="mt-5 overflow-visible">
        {selectable && filteredUsers.length ? (
          <label className="mb-3 flex items-center gap-2 text-sm font-medium text-ink-700 sm:hidden">
            <SelectCheckbox checked={selectedOnPage === pageIds.length} indeterminate={selectedOnPage > 0 && selectedOnPage < pageIds.length} label="Chọn cả trang" onChange={togglePage} />
            Chọn cả trang
          </label>
        ) : null}
        {filteredUsers.length ? (
          <table className="w-full text-left text-sm">
            <thead className="hidden border-b border-canvas-200 text-xs uppercase tracking-wide text-ink-500 sm:table-header-group"><tr><th className="px-3 py-3 font-semibold">{selectable ? <span className="flex items-center gap-3"><SelectCheckbox checked={selectedOnPage === pageIds.length} indeterminate={selectedOnPage > 0 && selectedOnPage < pageIds.length} label="Chọn tất cả tài khoản trên trang" onChange={togglePage} />Tài khoản</span> : "Tài khoản"}</th><th className="px-3 py-3 font-semibold">Vai trò</th><th className="px-3 py-3 font-semibold">Gói</th><th className="px-3 py-3 font-semibold">Trạng thái</th><th className="px-3 py-3 font-semibold">Hoạt động gần nhất</th><th className="px-3 py-3"><span className="sr-only">Xem hồ sơ</span></th></tr></thead>
            <tbody className="block space-y-3 sm:table-row-group sm:divide-y sm:divide-canvas-200" data-mobile-account-list="true">
              {filteredUsers.map((user) => <tr key={user.id} className="block rounded-xl border border-canvas-200 bg-canvas-50 p-3.5 text-ink-700 shadow-sm sm:table-row sm:rounded-none sm:border-0 sm:bg-transparent sm:p-0 sm:shadow-none">
                <td className="block px-0 py-1 sm:table-cell sm:px-3 sm:py-3">
                  <div className="flex min-w-0 items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      {selectable ? <SelectCheckbox checked={selectedIds!.has(user.id)} label={`Chọn tài khoản: ${user.name}`} onChange={(checked) => onToggleSelected!([user.id], checked)} /> : null}
                      <span aria-label={`Ảnh đại diện ${user.name}`} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-100 text-xs font-bold text-brand-700">{user.initials}</span>
                      <div className="min-w-0"><p className="truncate font-semibold text-ink-900">{user.name}</p><p className="mt-0.5 max-w-full truncate text-xs text-ink-500">{user.email}</p></div>
                    </div>
                  </div>
                </td>
                <td data-mobile-account-meta="role" className="block px-0 py-1 text-sm sm:table-cell sm:px-3 sm:py-3"><span className="grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-2 sm:block"><span className="text-xs font-semibold uppercase tracking-wide text-ink-400 sm:hidden">Vai trò</span><span>{user.role}</span></span></td>
                <td data-mobile-account-meta="plan" className="block px-0 py-1 sm:table-cell sm:px-3 sm:py-3"><span className="grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-2 sm:block"><span className="text-xs font-semibold uppercase tracking-wide text-ink-400 sm:hidden">Gói</span><span className="grid gap-1"><span><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${subscriptionAlert(user) ? "bg-canvas-200 text-ink-600" : "bg-brand-50 text-brand-700"}`}>{user.plan}</span></span>{user.account?.expiresAt && subscriptionAlert(user) ? <span className="text-xs text-ink-500">Hết hạn {formatExpiry(user.account.expiresAt)}</span> : null}</span></span></td>
                <td data-mobile-account-meta="status" className="block px-0 py-1 sm:table-cell sm:px-3 sm:py-3"><span className="grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-2 sm:block"><span className="text-xs font-semibold uppercase tracking-wide text-ink-400 sm:hidden">Trạng thái</span><span className="grid justify-items-start gap-1">{deletionPill(user)}{statusPill(user.status)}{subscriptionPill(user)}</span></span></td>
                <td data-mobile-account-meta="last-active" className="block px-0 py-1 text-ink-500 sm:table-cell sm:px-3 sm:py-3"><span className="grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-2 sm:block"><span className="text-xs font-semibold uppercase tracking-wide text-ink-400 sm:hidden">Hoạt động</span><span>{formatLastActive(user.lastActive)}</span></span></td>
                <td className="block border-t border-canvas-200 px-0 pt-3 sm:hidden" data-mobile-account-actions><div className="grid gap-2"><button type="button" data-mobile-account-action onClick={(event) => { onSelectTrigger?.(event.currentTarget); onSelect(user); }} aria-label={`Xem chi tiết: ${user.name}`} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-100 focus:outline-none focus:ring-2 focus:ring-brand-300"><Eye className="h-4 w-4" aria-hidden="true" />Xem chi tiết</button>{onManage ? <div className="grid grid-cols-2 gap-2"><button type="button" data-mobile-account-edit onClick={(event) => { onSelectTrigger?.(event.currentTarget); onManage(user, "edit"); }} aria-label={`Sửa tài khoản: ${user.name}`} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm font-semibold text-ink-800 hover:bg-canvas-100 focus:outline-none focus:ring-2 focus:ring-brand-300"><Pencil className="h-4 w-4" aria-hidden="true" />Sửa</button><button type="button" data-mobile-account-delete onClick={(event) => { onSelectTrigger?.(event.currentTarget); onManage(user, "delete"); }} aria-label={`Xóa tài khoản: ${user.name}`} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-800 hover:bg-red-100 focus:outline-none focus:ring-2 focus:ring-red-300"><Trash2 className="h-4 w-4" aria-hidden="true" />Xóa</button></div> : null}</div></td>
                <td className="hidden px-0 pt-2 text-right sm:table-cell sm:px-3 sm:py-3"><button type="button" onClick={(event) => { onSelectTrigger?.(event.currentTarget); onSelect(user); }} aria-label={`Xem hồ sơ: ${user.name}`} className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm font-semibold text-brand-700 hover:bg-brand-50 focus:outline-none focus:ring-2 focus:ring-brand-300"><Eye className="h-4 w-4" aria-hidden="true" />Xem</button></td>
              </tr>)}
            </tbody>
          </table>
        ) : (
          <div className="rounded-xl border border-dashed border-soft px-5 py-10 text-center"><p className="font-semibold text-ink-900">Không có tài khoản phù hợp</p><p className="mt-1 text-sm text-ink-500">Thử thay đổi từ khóa hoặc bộ lọc của bạn.</p><button type="button" onClick={resetFilters} className="mt-4 rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-300">Xóa bộ lọc</button></div>
        )}
      </div>
    </Card>
  );
}
