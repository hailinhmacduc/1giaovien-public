"use client";

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, TriangleAlert, X } from "../ui/icons.js";
import type { AdminUser } from "../../lib/admin/mock-data.js";
import type {
  AdminAccountPatch,
  AdminAccountRole,
  AdminSubscriptionPlan,
  AdminSubscriptionStatus,
} from "../../lib/admin/admin-account-service.js";
import { ADMIN_PLAN_LABEL } from "../../lib/admin/plan-labels.js";
import { SUBSCRIPTION_STATUS_LABEL, resolveSubscriptionStatus } from "../../lib/admin/subscription-status.js";
import {
  addMonthsToDateInput,
  describeDuration,
  describeRemaining,
  durationDays,
  renewalBaseDate,
  vnDateInput,
  vnDateLabel,
  vnDateToIso,
} from "../../lib/admin/subscription-dates.js";

const STATUS = {
  active: {
    label: "Đăng nhập bình thường",
    Icon: CheckCircle2,
    className: "text-jade-700",
  },
  pending: {
    label: "Chờ xác minh",
    Icon: TriangleAlert,
    className: "text-gold-700",
  },
  paused: {
    label: "Đã khóa đăng nhập",
    Icon: TriangleAlert,
    className: "text-ink-600",
  },
} as const;

const PLAN_LABEL: Record<AdminSubscriptionPlan, string> = ADMIN_PLAN_LABEL;

function formatTime(value: string) {
  return new Intl.DateTimeFormat("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Ho_Chi_Minh",
  }).format(new Date(value));
}

const BILLING_CYCLE_LABEL = { MONTHLY: "Theo tháng", ANNUAL: "Theo năm" } as const;
const ACTIVATION_SOURCE_LABEL = {
  PAYMENT: "Thanh toán",
  TRIAL: "Dùng thử",
  LEGACY_MIGRATION: "Chuyển từ hệ thống cũ",
  MANUAL: "Admin cấp / mã kích hoạt",
} as const;
const RENEWAL_MONTHS = [1, 3, 6, 12] as const;

function durationLabel(startDate: string, endDate: string): string | null {
  const label = describeDuration(startDate, endDate);
  const days = durationDays(startDate, endDate);
  return label && days ? `${label} (${days} ngày)` : null;
}

type DrawerProps = {
  user: AdminUser | null;
  onClose: () => void;
  onUpdate?: (userId: string, patch: AdminAccountPatch) => Promise<void>;
  onDelete?: (userId: string, confirmEmail: string) => Promise<void>;
  onRestore?: (userId: string) => Promise<void>;
  onPurge?: (userId: string, confirmEmail: string) => Promise<void>;
  initialAction?: "view" | "edit" | "delete";
};

function SubscriptionRow({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5">
      <dt className="text-ink-500">{term}</dt>
      <dd className="text-right font-semibold text-ink-900">{children}</dd>
    </div>
  );
}

export function AdminUserDrawer({
  user,
  onClose,
  onUpdate,
  onDelete,
  onRestore,
  onPurge,
  initialAction = "view",
}: DrawerProps): JSX.Element | null {
  const dialogRef = useRef<HTMLDivElement>(null);
  const deleteSectionRef = useRef<HTMLElement>(null);
  const account = user?.account;
  const isPrimaryAdmin = account?.role === "Quản trị viên cao nhất";
  const [editing, setEditing] = useState(false);
  const [fullName, setFullName] = useState("");
  const [school, setSchool] = useState("");
  const [role, setRole] = useState<AdminAccountRole>("teacher");
  const [plan, setPlan] = useState<AdminSubscriptionPlan>("free");
  const [subscriptionStatus, setSubscriptionStatus] =
    useState<AdminSubscriptionStatus>("active");
  const [startsAt, setStartsAt] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [purgeOpen, setPurgeOpen] = useState(false);
  const [confirmEmail, setConfirmEmail] = useState("");
  const [busy, setBusy] = useState<
    "profile" | "role" | "subscription" | "access" | "delete" | null
  >(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    setEditing(initialAction === "edit");
    setDeleteOpen(initialAction === "delete");
    setPurgeOpen(false);
    setConfirmEmail("");
    setError(null);
    setFullName(account?.fullName ?? user.name);
    setSchool(account?.school ?? "");
    setRole(account?.role === "Kiểm duyệt viên" ? "content_reviewer" : "teacher");
    setPlan(account?.plan ?? "free");
    setSubscriptionStatus(
      account ? resolveSubscriptionStatus(account.subscriptionStatus, account.expiresAt) : "active",
    );
    setStartsAt(vnDateInput(account?.startsAt));
    setExpiresAt(vnDateInput(account?.expiresAt));
  }, [
    user?.id,
    account?.fullName,
    account?.school,
    account?.role,
    account?.plan,
    account?.subscriptionStatus,
    account?.startsAt,
    account?.expiresAt,
    initialAction,
  ]);

  useEffect(() => {
    if (!user || initialAction !== "delete") return;
    const timeout = window.setTimeout(
      () => deleteSectionRef.current?.scrollIntoView?.({ block: "start" }),
      0,
    );
    return () => window.clearTimeout(timeout);
  }, [user, initialAction]);

  const trapFocus = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab") return;
    const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
      "button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])",
    );
    if (!focusable?.length) return;
    event.preventDefault();
    const activeIndex = Array.from(focusable).indexOf(
      document.activeElement as HTMLElement,
    );
    const nextIndex = event.shiftKey
      ? activeIndex <= 0
        ? focusable.length - 1
        : activeIndex - 1
      : (activeIndex + 1) % focusable.length;
    focusable[nextIndex]?.focus();
  };

  useEffect(() => {
    if (!user) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", closeOnEscape);
    dialogRef.current?.focus();
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [user, onClose]);

  if (!user || typeof document === "undefined") return null;
  const health = STATUS[user.status];
  const HealthIcon = health.Icon;
  // Sign-in health and subscription health are independent: an account that can
  // still sign in may have a lapsed plan, so the drawer states both.
  const effectiveSubscriptionStatus = account
    ? resolveSubscriptionStatus(account.subscriptionStatus, account.expiresAt)
    : null;
  const canManage = Boolean(account && onUpdate && onDelete);
  const runUpdate = async (
    kind: NonNullable<typeof busy>,
    patch: AdminAccountPatch,
  ) => {
    if (!account || !onUpdate) return;
    setError(null);
    setBusy(kind);
    try {
      await onUpdate(account.id, patch);
      if (kind === "profile") setEditing(false);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Không thể cập nhật tài khoản. Vui lòng thử lại.",
      );
    } finally {
      setBusy(null);
    }
  };
  const submitProfile = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void runUpdate("profile", { fullName, school: school.trim() || null });
  };
  const submitRole = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void runUpdate("role", { role });
  };
  const submitSubscription = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!account) return;
    if (startsAt && expiresAt && expiresAt <= startsAt) {
      setError("Ngày hết hạn phải sau ngày kích hoạt.");
      return;
    }
    const patch: AdminAccountPatch = { plan, subscriptionStatus };
    // Untouched days keep their exact stored instant; only an edited day is
    // rewritten, as the start or the end of that Vietnamese calendar day.
    if (startsAt && startsAt !== vnDateInput(account.startsAt)) {
      patch.startsAt = vnDateToIso(startsAt, "start") ?? undefined;
    }
    if (expiresAt !== vnDateInput(account.expiresAt)) {
      patch.expiresAt = expiresAt ? vnDateToIso(expiresAt, "end") : null;
    }
    void runUpdate("subscription", patch);
  };
  const renew = (months: number) => {
    const today = vnDateInput(new Date().toISOString());
    const base = renewalBaseDate(expiresAt);
    setExpiresAt(addMonthsToDateInput(base, months));
    // Renewing a lapsed plan re-activates it today (same rule as bulk renew),
    // so its monthly quota restarts instead of anchoring on an old day.
    if (!startsAt || base === today) setStartsAt(today);
    if (plan === "free") setPlan(account?.plan && account.plan !== "free" ? account.plan : "pro");
    setSubscriptionStatus("active");
  };
  const currentStartDate = vnDateInput(account?.startsAt);
  const currentEndDate = vnDateInput(account?.expiresAt);
  const currentDuration = currentStartDate && currentEndDate ? durationLabel(currentStartDate, currentEndDate) : null;
  const draftDuration = startsAt && expiresAt ? durationLabel(startsAt, expiresAt) : null;
  const startsNewQuotaPeriod = Boolean(account && startsAt && startsAt !== currentStartDate);
  const submitDelete = async () => {
    if (!account || !onDelete) return;
    setError(null);
    setBusy("delete");
    try {
      await onDelete(account.id, confirmEmail);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Chưa thể xóa tài khoản. Vui lòng thử lại.",
      );
    } finally {
      setBusy(null);
    }
  };
  const runRestore = async () => {
    if (!account || !onRestore) return;
    setError(null);
    setBusy("delete");
    try {
      await onRestore(account.id);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Chưa thể khôi phục tài khoản. Vui lòng thử lại.",
      );
    } finally {
      setBusy(null);
    }
  };
  const submitPurge = async () => {
    if (!account || !onPurge) return;
    setError(null);
    setBusy("delete");
    try {
      await onPurge(account.id, confirmEmail);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Chưa thể xóa tài khoản. Vui lòng thử lại.",
      );
    } finally {
      setBusy(null);
    }
  };
  const confirmationMatches =
    confirmEmail.trim().toLocaleLowerCase() ===
    account?.email.toLocaleLowerCase();
  const content = (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-ink-900/30"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="admin-user-drawer-title"
        tabIndex={-1}
        onKeyDown={trapFocus}
        className="flex h-full w-full max-w-xl flex-col overflow-y-auto bg-canvas-50 shadow-2xl outline-none"
      >
        <div className="flex items-start justify-between border-b border-canvas-200 px-6 py-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-700">
              {canManage ? "Quản trị tài khoản" : "Chỉ xem"}
            </p>
            <h2
              id="admin-user-drawer-title"
              className="mt-1 text-xl font-semibold text-ink-900"
            >
              Chi tiết tài khoản
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng chi tiết tài khoản"
            className="rounded-lg p-2 text-ink-500 hover:bg-canvas-100 hover:text-ink-900 focus:outline-none focus:ring-2 focus:ring-brand-300"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        <div className="space-y-7 px-6 py-6">
          {error ? (
            <p
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
            >
              {error}
            </p>
          ) : null}
          <section aria-labelledby="user-summary-title">
            <div className="flex items-start justify-between gap-3">
              <h3
                id="user-summary-title"
                className="text-sm font-semibold text-ink-900"
              >
                Tổng quan
              </h3>
              {canManage ? (
                <button
                  type="button"
                  onClick={() => setEditing((value) => !value)}
                  className="text-sm font-semibold text-brand-700 hover:text-brand-800"
                >
                  {editing ? "Hủy chỉnh sửa" : "Sửa thông tin"}
                </button>
              ) : null}
            </div>
            <div className="mt-3 rounded-xl bg-canvas-100 p-4">
              <p className="text-lg font-semibold text-ink-900">{user.name}</p>
              <p className="mt-1 text-sm text-ink-500">{user.email}</p>
              <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
                <div>
                  <dt className="text-ink-500">Vai trò</dt>
                  <dd className="mt-1 font-semibold text-ink-900">
                    {user.role}
                  </dd>
                </div>
                <div>
                  <dt className="text-ink-500">Gói</dt>
                  <dd className="mt-1 font-semibold text-ink-900">
                    {account ? PLAN_LABEL[account.plan] : user.plan}
                  </dd>
                </div>
                {account?.school ? (
                  <div className="col-span-2">
                    <dt className="text-ink-500">Trường học</dt>
                    <dd className="mt-1 font-semibold text-ink-900">
                      {account.school}
                    </dd>
                  </div>
                ) : null}
              </dl>
            </div>
            {editing && account ? (
              <div className="mt-4 grid gap-3">
                <form
                  onSubmit={submitProfile}
                  className="grid gap-3 rounded-xl border border-canvas-200 p-4"
                >
                  <label className="text-sm font-medium text-ink-700">
                    Họ và tên
                    <input
                      aria-label="Họ và tên"
                      required
                      value={fullName}
                      onChange={(event) => setFullName(event.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-soft bg-canvas-50 px-3 py-2 text-sm outline-none focus:border-brand-500"
                    />
                  </label>
                  <label className="text-sm font-medium text-ink-700">
                    Trường học
                    <input
                      aria-label="Trường học"
                      value={school}
                      onChange={(event) => setSchool(event.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-soft bg-canvas-50 px-3 py-2 text-sm outline-none focus:border-brand-500"
                    />
                  </label>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={busy !== null}
                      className="rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-60"
                    >
                      {busy === "profile" ? "Đang lưu…" : "Lưu thông tin"}
                    </button>
                  </div>
                </form>
                {isPrimaryAdmin ? (
                  <p className="rounded-xl border border-gold-200 bg-gold-50/40 p-4 text-sm leading-6 text-ink-700">
                    Đây là tài khoản quản trị viên cao nhất. Vai trò này được bảo
                    vệ và không thể hạ quyền hoặc chuyển cho tài khoản khác.
                  </p>
                ) : (
                  <form
                    onSubmit={submitRole}
                    className="grid gap-3 rounded-xl border border-gold-200 bg-gold-50/40 p-4"
                  >
                    <label className="text-sm font-medium text-ink-700">
                      Vai trò tài khoản
                      <select
                        aria-label="Vai trò tài khoản"
                        value={role}
                        onChange={(event) =>
                          setRole(event.target.value as AdminAccountRole)
                        }
                        className="mt-1.5 w-full rounded-lg border border-soft bg-canvas-50 px-3 py-2 text-sm outline-none focus:border-brand-500"
                      >
                        <option value="teacher">Giáo viên</option>
                        <option value="content_reviewer">Kiểm duyệt viên</option>
                      </select>
                      <span className="mt-1.5 block text-xs font-normal leading-5 text-ink-500">
                        Kiểm duyệt viên được xem toàn bộ Admin Console nhưng
                        không được tạo, xóa tài khoản hoặc thay đổi vai trò.
                      </span>
                    </label>
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={busy !== null}
                        className="rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-60"
                      >
                        {busy === "role" ? "Đang lưu…" : "Lưu vai trò"}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            ) : null}
          </section>
          <section aria-labelledby="user-health-title">
            <h3
              id="user-health-title"
              className="text-sm font-semibold text-ink-900"
            >
              Sức khỏe tài khoản
            </h3>
            <p
              className={`mt-3 flex items-center gap-2 text-sm font-semibold ${health.className}`}
            >
              <HealthIcon className="h-4 w-4" aria-hidden="true" />
              {health.label}
            </p>
            {account && effectiveSubscriptionStatus ? (
              <p
                className={`mt-1 text-sm font-semibold ${effectiveSubscriptionStatus === "active" ? "text-ink-600" : "text-red-700"}`}
              >
                Gói {PLAN_LABEL[account.plan]} ·{" "}
                {SUBSCRIPTION_STATUS_LABEL[effectiveSubscriptionStatus]}
                {account.expiresAt
                  ? ` ${effectiveSubscriptionStatus === "expired" ? "từ" : "đến"} ${formatTime(account.expiresAt)}`
                  : ""}
              </p>
            ) : null}
            <p className="mt-1 text-sm text-ink-500">
              Hoạt động gần nhất: {formatTime(user.lastActive)}
            </p>
            {canManage && account && !isPrimaryAdmin ? (
              <button
                type="button"
                disabled={busy !== null || account.accountStatus === "pending"}
                onClick={() =>
                  void runUpdate("access", {
                    accountStatus:
                      account.accountStatus === "locked" ? "active" : "locked",
                  })
                }
                className="mt-4 rounded-lg border border-canvas-300 px-3 py-2 text-sm font-semibold text-ink-700 disabled:opacity-60"
              >
                {account.accountStatus === "locked"
                  ? "Mở khóa đăng nhập"
                  : "Khóa đăng nhập"}
              </button>
            ) : null}
          </section>
          {account && effectiveSubscriptionStatus ? (
            <section aria-labelledby="subscription-current-title">
              <h3
                id="subscription-current-title"
                className="text-sm font-semibold text-ink-900"
              >
                Gói đang sử dụng
              </h3>
              <dl className="mt-3 divide-y divide-canvas-200 rounded-xl border border-canvas-200 px-4 text-sm">
                <SubscriptionRow term="Gói">{PLAN_LABEL[account.plan]}</SubscriptionRow>
                <SubscriptionRow term="Trạng thái">
                  <span className={effectiveSubscriptionStatus === "active" ? "text-emerald-700" : "text-red-700"}>
                    {SUBSCRIPTION_STATUS_LABEL[effectiveSubscriptionStatus]}
                  </span>
                </SubscriptionRow>
                <SubscriptionRow term="Ngày kích hoạt">{vnDateLabel(account.startsAt)}</SubscriptionRow>
                <SubscriptionRow term="Ngày hết hạn">
                  {account.plan === "free" ? "—" : vnDateLabel(account.expiresAt)}
                </SubscriptionRow>
                <SubscriptionRow term="Thời hạn">{currentDuration ?? "—"}</SubscriptionRow>
                {account.plan !== "free" && account.expiresAt ? (
                  <SubscriptionRow term="Còn lại">
                    <span className={effectiveSubscriptionStatus === "active" ? "text-ink-900" : "text-red-700"}>
                      {describeRemaining(account.expiresAt)}
                    </span>
                  </SubscriptionRow>
                ) : null}
                {account.billingCycle ? (
                  <SubscriptionRow term="Chu kỳ">{BILLING_CYCLE_LABEL[account.billingCycle]}</SubscriptionRow>
                ) : null}
                {account.activationSource ? (
                  <SubscriptionRow term="Nguồn kích hoạt">{ACTIVATION_SOURCE_LABEL[account.activationSource]}</SubscriptionRow>
                ) : null}
              </dl>
            </section>
          ) : null}
          {canManage && account ? (
            <section aria-labelledby="subscription-title">
              <h3
                id="subscription-title"
                className="text-sm font-semibold text-ink-900"
              >
                Sửa gói / gia hạn
              </h3>
              <p className="mt-1 text-xs leading-5 text-ink-500">
                Thay đổi quyền sử dụng trực tiếp, không tạo thanh toán hoặc thay
                đổi vai trò.
              </p>
              <form
                onSubmit={submitSubscription}
                className="mt-3 grid gap-3 rounded-xl border border-canvas-200 p-4"
              >
                <label className="text-sm font-medium text-ink-700">
                  Gói thuê bao
                  <select
                    aria-label="Gói thuê bao"
                    value={plan}
                    onChange={(event) =>
                      setPlan(event.target.value as AdminSubscriptionPlan)
                    }
                    className="mt-1.5 w-full rounded-lg border border-soft bg-canvas-50 px-3 py-2 text-sm outline-none focus:border-brand-500"
                  >
                    <option value="free">{PLAN_LABEL.free}</option>
                    <option value="lite">Lite</option>
                    <option value="medium">Standard</option>
                    <option value="pro">Pro</option>
                    <option value="max">Team</option>
                  </select>
                </label>
                <label className="text-sm font-medium text-ink-700">
                  Trạng thái thuê bao
                  <select
                    aria-label="Trạng thái thuê bao"
                    value={subscriptionStatus}
                    onChange={(event) =>
                      setSubscriptionStatus(
                        event.target.value as AdminSubscriptionStatus,
                      )
                    }
                    className="mt-1.5 w-full rounded-lg border border-soft bg-canvas-50 px-3 py-2 text-sm outline-none focus:border-brand-500"
                  >
                    <option value="active">Đang hoạt động</option>
                    <option value="paused">Tạm dừng</option>
                    <option value="expired">Đã hết hạn</option>
                  </select>
                </label>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="text-sm font-medium text-ink-700">
                    Ngày kích hoạt
                    <input
                      aria-label="Ngày kích hoạt"
                      type="date"
                      value={startsAt}
                      onChange={(event) => setStartsAt(event.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-soft bg-canvas-50 px-3 py-2 text-sm outline-none focus:border-brand-500"
                    />
                  </label>
                  <label className="text-sm font-medium text-ink-700">
                    Ngày hết hạn
                    <input
                      aria-label="Ngày hết hạn"
                      type="date"
                      required={plan !== "free"}
                      min={startsAt || undefined}
                      value={expiresAt}
                      onChange={(event) => setExpiresAt(event.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-soft bg-canvas-50 px-3 py-2 text-sm outline-none focus:border-brand-500"
                    />
                  </label>
                </div>
                <div>
                  <p className="text-xs font-medium text-ink-500">
                    Gia hạn nhanh (cộng từ ngày hết hạn, hoặc từ hôm nay nếu đã hết hạn)
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-2">
                    {RENEWAL_MONTHS.map((months) => (
                      <button
                        key={months}
                        type="button"
                        onClick={() => renew(months)}
                        className="rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-1.5 text-xs font-semibold text-ink-700 hover:border-brand-500 hover:text-brand-700"
                      >
                        {months === 12 ? "+1 năm" : `+${months} tháng`}
                      </button>
                    ))}
                  </div>
                </div>
                <p className="text-xs leading-5 text-ink-500">
                  Thời hạn sau khi lưu:{" "}
                  <span className="font-semibold text-ink-900">
                    {plan === "free" ? "—" : draftDuration ?? "chưa hợp lệ"}
                  </span>
                </p>
                {startsNewQuotaPeriod ? (
                  <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-800">
                    Hạn mức làm mới hằng tháng tính từ ngày kích hoạt. Đổi ngày
                    kích hoạt sẽ bắt đầu lại tháng hạn mức: số giáo án/slide đã
                    dùng trong tháng này được tính lại từ 0.
                  </p>
                ) : null}
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={busy !== null}
                    className="rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-60"
                  >
                    {busy === "subscription"
                      ? "Đang cập nhật…"
                      : "Cập nhật gói"}
                  </button>
                </div>
              </form>
            </section>
          ) : null}
          <section aria-labelledby="user-events-title">
            <h3
              id="user-events-title"
              className="text-sm font-semibold text-ink-900"
            >
              5 sự kiện gần nhất
            </h3>
            <ol className="mt-3 divide-y divide-canvas-200">
              {user.events.slice(0, 5).map((event) => (
                <li key={event.id} className="py-3 first:pt-0">
                  <p className="text-sm font-semibold text-ink-900">
                    {event.action}
                  </p>
                  <p className="mt-1 text-xs text-ink-500">
                    {event.surface} · {event.device} · {formatTime(event.at)}
                  </p>
                </li>
              ))}
            </ol>
          </section>
          <section aria-labelledby="user-features-title">
            <h3
              id="user-features-title"
              className="text-sm font-semibold text-ink-900"
            >
              Tính năng dùng nhiều
            </h3>
            <ul className="mt-3 space-y-2">
              {user.topFeatures.map((feature) => (
                <li
                  key={feature.name}
                  className="flex justify-between gap-3 text-sm"
                >
                  <span className="text-ink-700">{feature.name}</span>
                  <span className="font-semibold text-ink-900">
                    {feature.sessions} phiên
                  </span>
                </li>
              ))}
            </ul>
          </section>
          {account?.purgeAfter ? (
            <section
              aria-labelledby="pending-purge-title"
              className="rounded-xl border border-red-200 bg-red-50 p-4"
            >
              <h3 id="pending-purge-title" className="text-sm font-semibold text-red-900">
                Đang chờ xóa
              </h3>
              <p className="mt-1 text-sm leading-5 text-red-800">
                Sẽ xóa vĩnh viễn lúc {formatTime(account.purgeAfter)}. Khôi phục
                trước thời điểm đó thì dữ liệu còn nguyên.
              </p>
              {canManage && onRestore ? (
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void runRestore()}
                  className="mt-3 rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
                >
                  Khôi phục tài khoản
                </button>
              ) : null}
              {canManage && onPurge && !isPrimaryAdmin ? (
                <div className="mt-3 border-t border-red-200 pt-3">
                  <p className="text-sm leading-5 text-red-800">
                    Không muốn chờ hết 7 ngày? Xóa ngay sẽ xóa tài khoản và toàn
                    bộ dữ liệu lập tức, không khôi phục được nữa.
                  </p>
                  {purgeOpen ? (
                    <div className="mt-3 space-y-3">
                      <label className="block text-sm font-medium text-red-900">
                        Nhập email để xác nhận xóa ngay
                        <input
                          aria-label="Nhập email để xác nhận xóa ngay"
                          value={confirmEmail}
                          onChange={(event) => setConfirmEmail(event.target.value)}
                          className="mt-1.5 w-full rounded-lg border border-red-200 bg-canvas-50 px-3 py-2 text-sm outline-none focus:border-red-500"
                        />
                      </label>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setPurgeOpen(false);
                            setConfirmEmail("");
                          }}
                          className="rounded-lg border border-red-200 px-3 py-2 text-sm font-semibold text-red-800"
                        >
                          Hủy
                        </button>
                        <button
                          type="button"
                          disabled={!confirmationMatches || busy !== null}
                          onClick={() => void submitPurge()}
                          className="rounded-lg bg-red-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
                        >
                          {busy === "delete" ? "Đang xóa…" : "Xác nhận xóa ngay"}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => setPurgeOpen(true)}
                      className="mt-3 rounded-lg border border-red-300 px-3 py-2 text-sm font-semibold text-red-800 disabled:opacity-60"
                    >
                      Xóa ngay vĩnh viễn
                    </button>
                  )}
                </div>
              ) : null}
            </section>
          ) : canManage && account && !isPrimaryAdmin ? (
            <section
              ref={deleteSectionRef}
              aria-labelledby="delete-title"
              className="rounded-xl border border-red-200 bg-red-50/60 p-4"
            >
              <h3
                id="delete-title"
                className="text-sm font-semibold text-red-900"
              >
                Vùng nguy hiểm
              </h3>
              <p className="mt-1 text-sm leading-5 text-red-800">
                Xóa vĩnh viễn chỉ được thực hiện khi nhập đúng email. Dữ liệu
                được giữ 7 ngày để khôi phục, sau đó xóa hẳn.
              </p>
              {deleteOpen ? (
                <div className="mt-3 space-y-3">
                  <label className="block text-sm font-medium text-red-900">
                    Nhập email để xác nhận
                    <input
                      aria-label="Nhập email để xác nhận"
                      value={confirmEmail}
                      onChange={(event) => setConfirmEmail(event.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-red-200 bg-canvas-50 px-3 py-2 text-sm outline-none focus:border-red-500"
                    />
                  </label>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setDeleteOpen(false);
                        setConfirmEmail("");
                      }}
                      className="rounded-lg border border-red-200 px-3 py-2 text-sm font-semibold text-red-800"
                    >
                      Hủy
                    </button>
                    <button
                      type="button"
                      disabled={!confirmationMatches || busy !== null}
                      onClick={() => void submitDelete()}
                      className="rounded-lg bg-red-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
                    >
                      {busy === "delete"
                        ? "Đang xóa…"
                        : "Xác nhận xóa vĩnh viễn"}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setDeleteOpen(true)}
                  className="mt-3 rounded-lg border border-red-300 px-3 py-2 text-sm font-semibold text-red-800"
                >
                  Xóa vĩnh viễn
                </button>
              )}
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
  return createPortal(content, document.body);
}
