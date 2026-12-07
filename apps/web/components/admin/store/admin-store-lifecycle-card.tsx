"use client";

import React, { useMemo, useState } from "react";
import type { StorePublishBlocker } from "../../../lib/store/types.js";
import { ADMIN_STORE_LIFECYCLE_LABELS, ADMIN_STORE_PUBLISH_BLOCKER_LABELS, type AdminStoreItem } from "./admin-store-constants.js";

type LifecycleAction = "publish" | "hide" | "archive";

export function AdminStoreLifecycleCard({ item, disabled = false, fetcher = fetch, onRefresh }: { item: AdminStoreItem; disabled?: boolean; fetcher?: typeof fetch; onRefresh: () => Promise<void> | void }): JSX.Element {
  const eligibleVersions = useMemo(() => item.versions.filter((version) => (version.status === "DRAFT" || version.status === "PUBLISHED") && version.validationState !== "INVALID"), [item.versions]);
  const [versionId, setVersionId] = useState(eligibleVersions[0]?.id ?? "");
  const [busy, setBusy] = useState<LifecycleAction | null>(null);
  const [notice, setNotice] = useState<{ kind: "success" | "error"; message: string } | null>(null);
  const archived = item.lifecycleState === "ARCHIVED";
  const canPublish = item.publishBlockers.length === 0 && (item.itemType === "SERVICE" || eligibleVersions.length > 0);
  const actions: LifecycleAction[] = archived ? [] : item.lifecycleState === "PUBLISHED" ? ["hide", "archive"] : canPublish ? ["publish", "archive"] : ["archive"];

  async function run(action: LifecycleAction) {
    const actionLabel = { publish: "xuất bản", hide: "ẩn", archive: "lưu trữ" }[action];
    if (!window.confirm(`Xác nhận ${actionLabel} “${item.title}”?`)) return;
    setBusy(action);
    try {
      const response = await fetcher(`/api/admin/store/items/${item.id}/${action}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: action === "publish" ? JSON.stringify({ versionId: item.itemType === "SERVICE" ? null : versionId }) : undefined,
      });
      if (!response.ok) throw new Error("lifecycle failed");
      await onRefresh();
      setNotice({ kind: "success", message: `Đã ${actionLabel} “${item.title}”.` });
    } catch {
      setNotice({ kind: "error", message: "Không thể đổi trạng thái sản phẩm. Hãy thử lại." });
    } finally {
      setBusy(null);
    }
  }

  return <section className="mt-5 rounded-2xl border border-soft bg-canvas-50 p-5 shadow-card" aria-labelledby="admin-store-lifecycle-title">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-[0.14em] text-gold-700">Phát hành</p><h2 id="admin-store-lifecycle-title" className="mt-1 text-lg font-semibold text-ink-900">Vòng đời sản phẩm</h2></div><span className="rounded-full bg-gold-50 px-3 py-1.5 text-sm font-semibold text-gold-800">{ADMIN_STORE_LIFECYCLE_LABELS[item.lifecycleState]}</span></div>
    {notice ? <p role={notice.kind === "error" ? "alert" : "status"} className={`mt-4 rounded-xl border px-3 py-2 text-sm ${notice.kind === "error" ? "border-red-200 bg-red-50 text-red-700" : "border-jade-200 bg-jade-50 text-jade-700"}`}>{notice.message}</p> : null}
    {item.publishBlockers.length ? <div className="mt-4 rounded-xl bg-canvas-100 p-3"><p className="text-sm font-semibold text-ink-800">Cần hoàn thiện trước khi xuất bản</p><ul className="mt-2 space-y-1 text-sm text-ink-600">{item.publishBlockers.map((blocker) => <li key={blocker}>• {ADMIN_STORE_PUBLISH_BLOCKER_LABELS[blocker as StorePublishBlocker] ?? "Cần kiểm tra lại sản phẩm"}</li>)}</ul></div> : null}
    {!archived ? <div className="mt-5 flex flex-wrap items-end gap-3">
      {item.itemType !== "SERVICE" ? <label className="min-w-0 flex-1 text-sm font-semibold text-ink-800">Phiên bản xuất bản<select aria-label="Phiên bản xuất bản" value={versionId} disabled={disabled || busy !== null || !eligibleVersions.length} onChange={(event) => setVersionId(event.target.value)} className="mt-1.5 w-full rounded-xl border border-canvas-300 bg-white px-3 py-2.5 text-sm text-ink-900"><option value="">Chọn phiên bản hợp lệ</option>{eligibleVersions.map((version) => <option key={version.id} value={version.id}>{version.versionLabel} — {version.status}</option>)}</select></label> : <p className="text-sm text-ink-600">Dịch vụ không cần phiên bản tải về để xuất bản.</p>}
      <div className="flex flex-wrap gap-2">{actions.map((action) => <button key={action} type="button" disabled={disabled || busy !== null || (action === "publish" && !canPublish)} onClick={() => void run(action)} className="rounded-xl border border-canvas-300 px-4 py-2.5 text-sm font-semibold text-ink-700 hover:bg-canvas-100 disabled:cursor-not-allowed disabled:opacity-60">{{ publish: "Xuất bản", hide: "Ẩn", archive: "Lưu trữ" }[action]}</button>)}</div>
    </div> : <p className="mt-4 text-sm leading-6 text-ink-600">Mục đã lưu trữ chỉ giữ lịch sử phiên bản và không thể chỉnh sửa hoặc phát hành.</p>}
    <div className="mt-5 border-t border-canvas-200 pt-4"><h3 className="text-sm font-semibold text-ink-900">Lịch sử phiên bản</h3>{item.versions.length ? <ul className="mt-3 space-y-2">{item.versions.map((version) => <li key={version.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-canvas-100 px-3 py-2 text-sm"><span className="font-semibold text-ink-800">{version.versionLabel}</span><span className="text-ink-600">{version.status}{version.validationState ? ` · ${version.validationState}` : ""}</span></li>)}</ul> : <p className="mt-2 text-sm text-ink-500">Chưa có phiên bản tải về.</p>}</div>
  </section>;
}
