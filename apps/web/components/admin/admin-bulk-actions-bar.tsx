"use client";

import React, { useEffect, useState } from "react";
import { Trash2 } from "../ui/icons.js";
import type { AdminUser } from "../../lib/admin/mock-data.js";
import type { AdminAccount } from "../../lib/admin/admin-account-service.js";
import {
  BULK_RENEW_MAX_ACCOUNTS,
  BULK_RENEW_MONTHS,
  bulkRenewPatch,
  type AdminBulkRenewInput,
  type AdminBulkRenewResult,
  type AdminBulkRenewSkipReason,
  type BulkRenewMonths,
} from "../../lib/admin/bulk-renew-plan.js";
import {
  BULK_DELETE_MAX_ACCOUNTS,
  isBulkDeleteConfirmation,
  type AdminBulkDeleteResult,
  type AdminBulkDeleteSkipReason,
} from "../../lib/admin/bulk-delete-plan.js";
import { vnDateInput, vnDateLabel, vnDateToIso } from "../../lib/admin/subscription-dates.js";

export type BulkRenewRule = { mode: "extend"; months: BulkRenewMonths } | { mode: "set"; expiresOn: string };
export type BulkDeleteResult = AdminBulkDeleteResult<AdminAccount>;

const RENEW_SKIP_LABEL: Record<AdminBulkRenewSkipReason, string> = {
  not_found: "Không còn tài khoản",
  free_plan: "Chưa kích hoạt gói",
  pending_deletion: "Đang chờ xóa",
  expiry_before_start: "Ngày hết hạn không sau ngày kích hoạt",
};

const DELETE_SKIP_LABEL: Record<AdminBulkDeleteSkipReason, string> = {
  not_found: "Không còn tài khoản",
  already_pending: "Đã nằm trong hàng chờ xóa",
  primary_admin: "Tài khoản quản trị viên cao nhất",
};

const BULK_MAX_ACCOUNTS = Math.min(BULK_RENEW_MAX_ACCOUNTS, BULK_DELETE_MAX_ACCOUNTS);
const PREVIEW_LIMIT = 5;
const DELETE_LIST_LIMIT = 8;

function monthsLabel(months: number): string {
  return months === 12 ? "1 năm" : `${months} tháng`;
}

function ruleLabel(rule: BulkRenewRule): string {
  return rule.mode === "extend" ? `thêm ${monthsLabel(rule.months)}` : `đến hết ngày ${vnDateLabel(vnDateToIso(rule.expiresOn, "end"))}`;
}

type Pending = { kind: "renew"; rule: BulkRenewRule } | { kind: "delete" };
type Outcome =
  | { kind: "renew"; results: AdminBulkRenewResult[] }
  | { kind: "delete"; results: BulkDeleteResult[] };

type Props = {
  selectedIds: ReadonlySet<string>;
  /** Accounts already loaded in the page, used only to preview the batch. */
  loadedUsers: AdminUser[];
  matchingTotal: number | null;
  selectingAll: boolean;
  onSelectAllMatching: () => void;
  onClear: () => void;
  onRenew: (rule: BulkRenewRule) => Promise<AdminBulkRenewResult[]>;
  onDelete: (confirmation: string) => Promise<BulkDeleteResult[]>;
};

/**
 * Actions for many selected accounts at once. Every action goes through a
 * confirmation that says exactly what will happen, and the outcome is
 * reported per account because a batch can partly skip.
 */
export function AdminBulkActionsBar({ selectedIds, loadedUsers, matchingTotal, selectingAll, onSelectAllMatching, onClear, onRenew, onDelete }: Props): JSX.Element | null {
  const [expiresOn, setExpiresOn] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  useEffect(() => {
    if (!pending) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) setPending(null);
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [pending, busy]);

  const count = selectedIds.size;
  if (count === 0 && !outcome) return null;

  const tooMany = count > BULK_MAX_ACCOUNTS;
  const today = vnDateInput(new Date().toISOString());
  const ask = (next: Pending) => {
    setError(null);
    setOutcome(null);
    setConfirmation("");
    setPending(next);
  };
  const confirm = async () => {
    if (!pending) return;
    setBusy(true);
    setError(null);
    try {
      if (pending.kind === "renew") setOutcome({ kind: "renew", results: await onRenew(pending.rule) });
      else setOutcome({ kind: "delete", results: await onDelete(confirmation) });
      setPending(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Chưa thực hiện được. Vui lòng thử lại.");
    } finally {
      setBusy(false);
    }
  };

  const selectedLoaded = loadedUsers.filter((user) => selectedIds.has(user.id));
  const renewInput: AdminBulkRenewInput | null = pending?.kind === "renew"
    ? pending.rule.mode === "extend"
      ? { userIds: [], mode: "extend", months: pending.rule.months }
      : { userIds: [], mode: "set", expiresOn: pending.rule.expiresOn }
    : null;
  const renewPreview = renewInput
    ? selectedLoaded.filter((user) => user.account).slice(0, PREVIEW_LIMIT).map((user) => ({ user, patch: bulkRenewPatch(user.account!, renewInput) }))
    : [];
  const payingLoaded = selectedLoaded.filter((user) => {
    const account = user.account;
    return Boolean(account && account.plan !== "free" && account.expiresAt && Date.parse(account.expiresAt) > Date.now());
  }).length;
  const hiddenFromList = count - Math.min(selectedLoaded.length, DELETE_LIST_LIMIT);

  let summary: { headline: string; items: Array<{ key: string; label: string; failed?: boolean }>; skipped: number; failed: number } | null = null;
  if (outcome) {
    const skippedItems = outcome.kind === "renew"
      ? outcome.results.flatMap((result) => (result.status === "skipped" ? [{ key: result.userId, label: `${result.email ?? result.userId}: ${RENEW_SKIP_LABEL[result.reason]}` }] : []))
      : outcome.results.flatMap((result) => (result.status === "skipped" ? [{ key: result.userId, label: `${result.email ?? result.userId}: ${DELETE_SKIP_LABEL[result.reason]}` }] : []));
    const failedItems = outcome.results.flatMap((result) => (result.status === "failed"
      ? [{ key: result.userId, label: `${result.email ?? result.userId}: lỗi khi lưu, hãy thử lại riêng tài khoản này`, failed: true }]
      : []));
    const done = outcome.results.length - skippedItems.length - failedItems.length;
    summary = {
      headline: outcome.kind === "renew" ? `Đã gia hạn ${done} tài khoản` : `Đã chuyển ${done} tài khoản vào hàng chờ xóa`,
      items: [...skippedItems, ...failedItems],
      skipped: skippedItems.length,
      failed: failedItems.length,
    };
  }

  return (
    <section aria-label="Thao tác hàng loạt" className="mt-4 rounded-xl border border-brand-200 bg-canvas-100 p-4">
      {count > 0 ? (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <p className="font-semibold text-ink-900">Đã chọn {count} tài khoản</p>
            {matchingTotal !== null && matchingTotal > count ? (
              <button type="button" disabled={selectingAll} onClick={onSelectAllMatching} className="font-semibold text-brand-700 hover:text-brand-800 disabled:opacity-60">
                {selectingAll ? "Đang chọn…" : `Chọn tất cả ${matchingTotal} tài khoản theo bộ lọc`}
              </button>
            ) : null}
            <button type="button" onClick={onClear} className="font-medium text-ink-500 hover:text-ink-800">Bỏ chọn</button>
          </div>
          {tooMany ? (
            <p role="alert" className="mt-2 text-sm font-medium text-red-700">Mỗi lần thao tác tối đa {BULK_MAX_ACCOUNTS} tài khoản. Hãy lọc hẹp hơn hoặc bỏ chọn bớt.</p>
          ) : null}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="w-full text-xs font-medium text-ink-500 sm:w-auto">Gia hạn nhanh:</span>
            {BULK_RENEW_MONTHS.map((months) => (
              <button
                key={months}
                type="button"
                disabled={tooMany || busy}
                onClick={() => ask({ kind: "renew", rule: { mode: "extend", months } })}
                className="rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm font-semibold text-ink-700 hover:border-brand-500 hover:text-brand-700 disabled:opacity-50"
              >
                +{monthsLabel(months)}
              </button>
            ))}
            <span className="hidden text-xs text-ink-400 sm:inline">hoặc</span>
            <input
              aria-label="Ngày hết hạn chung"
              type="date"
              min={today}
              value={expiresOn}
              onChange={(event) => setExpiresOn(event.target.value)}
              className="rounded-lg border border-soft bg-canvas-50 px-3 py-2 text-sm outline-none focus:border-brand-500"
            />
            <button
              type="button"
              disabled={tooMany || busy || !expiresOn}
              onClick={() => ask({ kind: "renew", rule: { mode: "set", expiresOn } })}
              className="rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
            >
              Đặt ngày hết hạn
            </button>
            <button
              type="button"
              disabled={tooMany || busy}
              onClick={() => ask({ kind: "delete" })}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm font-semibold text-red-800 hover:bg-red-100 disabled:opacity-50 sm:ml-auto"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Xóa {count} tài khoản
            </button>
          </div>
        </>
      ) : null}

      {summary ? (
        <div role="status" className={`${count > 0 ? "mt-3 " : ""}rounded-lg border border-canvas-200 bg-canvas-50 p-3 text-sm`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold text-ink-900">
              {summary.headline}
              {summary.skipped ? ` · Bỏ qua ${summary.skipped}` : ""}
              {summary.failed ? ` · Lỗi ${summary.failed}` : ""}
            </p>
            <button type="button" onClick={() => setOutcome(null)} className="text-xs font-medium text-ink-500 hover:text-ink-800">Đóng</button>
          </div>
          {outcome?.kind === "delete" ? (
            <p className="mt-1 text-xs text-ink-500">Các tài khoản này đã bị khóa đăng nhập và sẽ bị xóa hẳn sau 7 ngày. Mở từng tài khoản để khôi phục nếu cần.</p>
          ) : null}
          {summary.items.length ? (
            <ul className="mt-2 space-y-1 text-xs text-ink-600">
              {summary.items.map((item) => <li key={item.key} className={item.failed ? "text-red-700" : undefined}>{item.label}</li>)}
            </ul>
          ) : null}
        </div>
      ) : null}

      {pending ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/30 p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !busy) setPending(null);
          }}
        >
          {pending.kind === "renew" ? (
            <div role="dialog" aria-modal="true" aria-labelledby="bulk-renew-title" className="max-h-full w-full max-w-lg overflow-y-auto rounded-2xl bg-canvas-50 p-5 shadow-2xl">
              <h3 id="bulk-renew-title" className="text-lg font-semibold text-ink-900">
                Gia hạn {count} tài khoản {ruleLabel(pending.rule)}?
              </h3>
              <ul className="mt-3 list-disc space-y-1 pl-5 text-sm leading-6 text-ink-600">
                {pending.rule.mode === "extend" ? <li>Cộng từ ngày hết hạn hiện tại của từng tài khoản.</li> : <li>Mọi tài khoản đã chọn sẽ hết hạn cùng một ngày.</li>}
                <li>Gói đã hết hạn được kích hoạt lại từ hôm nay và bắt đầu tháng hạn mức mới.</li>
                <li>Tài khoản chưa kích hoạt gói hoặc đang chờ xóa sẽ được bỏ qua.</li>
              </ul>
              {renewPreview.length ? (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="text-ink-500">
                      <tr><th className="py-1 pr-2 font-semibold">Ví dụ</th><th className="py-1 pr-2 font-semibold">Hết hạn hiện tại</th><th className="py-1 font-semibold">Sau khi gia hạn</th></tr>
                    </thead>
                    <tbody className="divide-y divide-canvas-200">
                      {renewPreview.map(({ user, patch }) => (
                        <tr key={user.id}>
                          <td className="max-w-[10rem] truncate py-1.5 pr-2 text-ink-800">{user.name}</td>
                          <td className="py-1.5 pr-2 text-ink-600">{vnDateLabel(user.account!.expiresAt)}</td>
                          <td className="py-1.5 font-semibold text-ink-900">
                            {typeof patch === "string" ? <span className="font-normal text-ink-500">Bỏ qua · {RENEW_SKIP_LABEL[patch]}</span> : vnDateLabel(patch.expiresAt)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
              {error ? <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800">{error}</p> : null}
              <div className="mt-5 flex justify-end gap-2">
                <button type="button" disabled={busy} onClick={() => setPending(null)} className="rounded-lg border border-canvas-300 px-3 py-2 text-sm font-semibold text-ink-700 disabled:opacity-60">Hủy</button>
                <button type="button" disabled={busy} onClick={() => void confirm()} className="rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60">
                  {busy ? `Đang gia hạn ${count} tài khoản…` : "Xác nhận gia hạn"}
                </button>
              </div>
            </div>
          ) : (
            <div role="dialog" aria-modal="true" aria-labelledby="bulk-delete-title" className="max-h-full w-full max-w-lg overflow-y-auto rounded-2xl bg-canvas-50 p-5 shadow-2xl">
              <h3 id="bulk-delete-title" className="text-lg font-semibold text-red-900">
                Xóa {count} tài khoản?
              </h3>
              <ul className="mt-3 list-disc space-y-1 pl-5 text-sm leading-6 text-ink-600">
                <li>Các tài khoản bị <strong className="text-ink-900">khóa đăng nhập ngay</strong> và vào hàng chờ xóa.</li>
                <li>Sau 7 ngày, tài khoản và toàn bộ dữ liệu bị xóa hẳn. Trước đó có thể khôi phục từng tài khoản.</li>
                <li>Tài khoản quản trị viên cao nhất và tài khoản đã chờ xóa sẽ được bỏ qua.</li>
              </ul>
              {payingLoaded > 0 ? (
                <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">
                  Có {payingLoaded} tài khoản đang có gói còn hạn trong danh sách đang xem. Họ sẽ mất quyền sử dụng ngay.
                </p>
              ) : null}
              {selectedLoaded.length ? (
                <ul aria-label="Tài khoản sẽ bị xóa" className="mt-3 max-h-40 space-y-0.5 overflow-y-auto rounded-lg border border-canvas-200 px-3 py-2 text-xs text-ink-700">
                  {selectedLoaded.slice(0, DELETE_LIST_LIMIT).map((user) => <li key={user.id} className="truncate">{user.name} · {user.email}</li>)}
                  {hiddenFromList > 0 ? <li className="text-ink-500">và {hiddenFromList} tài khoản khác</li> : null}
                </ul>
              ) : null}
              <label className="mt-4 block text-sm font-medium text-red-900">
                Gõ <span className="font-bold">XOA</span> để xác nhận
                <input
                  aria-label="Gõ XOA để xác nhận xóa hàng loạt"
                  value={confirmation}
                  autoComplete="off"
                  onChange={(event) => setConfirmation(event.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-red-200 bg-canvas-50 px-3 py-2 text-sm outline-none focus:border-red-500"
                />
              </label>
              {error ? <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800">{error}</p> : null}
              <div className="mt-5 flex justify-end gap-2">
                <button type="button" disabled={busy} onClick={() => setPending(null)} className="rounded-lg border border-canvas-300 px-3 py-2 text-sm font-semibold text-ink-700 disabled:opacity-60">Hủy</button>
                <button type="button" disabled={busy || !isBulkDeleteConfirmation(confirmation)} onClick={() => void confirm()} className="rounded-lg bg-red-700 px-3 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50">
                  {busy ? `Đang xóa ${count} tài khoản…` : `Xác nhận xóa ${count} tài khoản`}
                </button>
              </div>
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}
