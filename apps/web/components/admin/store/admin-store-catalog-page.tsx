"use client";

import { IntentNavigationLink as Link } from "../../intent-navigation-link.js";
import React, { useEffect, useMemo, useRef, useState } from "react";
import type { AdminStorePageData } from "../../../lib/store/admin-service.js";
import { formatStorePriceVnd } from "../../../lib/store/public-presentation.js";
import type { StoreAdminCatalogDto } from "../../../lib/store/types.js";
import { Card } from "../../ui/card.js";
import { Eye, Pencil, Plus } from "../../ui/icons.js";
import { AdminSurfaceFrame } from "../admin-surface-frame.js";
import { ADMIN_STORE_LIFECYCLE_LABELS, ADMIN_STORE_PUBLISH_BLOCKER_LABELS, ADMIN_STORE_TYPE_LABELS, preferredPublishVersion, type AdminStoreItem } from "./admin-store-constants.js";
import { AdminStoreNavigation } from "./admin-store-navigation.js";

type LifecycleAction = "publish" | "hide" | "archive";
type Notice = { kind: "success" | "error"; message: string } | null;

const inputClass = "w-full min-w-0 rounded-xl border border-canvas-300 bg-canvas-50 px-3 py-2.5 text-sm text-ink-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

export function AdminStoreCatalogPage({ initial, initialPage, canManageStore }: { initial: StoreAdminCatalogDto; initialPage?: AdminStorePageData; canManageStore: boolean }): JSX.Element {
  const [catalog, setCatalog] = useState(initial);
  const [query, setQuery] = useState("");
  const [itemType, setItemType] = useState<"ALL" | AdminStoreItem["itemType"]>("ALL");
  const [categoryId, setCategoryId] = useState("ALL");
  const [lifecycleState, setLifecycleState] = useState<"ALL" | AdminStoreItem["lifecycleState"]>("ALL");
  const [notice, setNotice] = useState<Notice>(null);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [pagination, setPagination] = useState(initialPage);
  const [page, setPage] = useState(initialPage?.page ?? 1);
  const [readBusy, setReadBusy] = useState(false);
  const [readError, setReadError] = useState(false);
  const [revision, retry] = useState(0);
  const initialRead = useRef(true);
  const readSequence = useRef(0);
  const pageParams = new URLSearchParams({ page: String(page), pageSize: String(initialPage?.pageSize ?? 20), search: query, itemType, categoryId, lifecycleState }).toString();
  useEffect(() => {
    if (!initialPage) return;
    if (initialRead.current) { initialRead.current = false; return; }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setReadBusy(true); setReadError(false);
      void refresh(controller.signal).then(success => { if (!controller.signal.aborted) setReadError(!success); }).finally(() => { if (!controller.signal.aborted) setReadBusy(false); });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [initialPage, pageParams, revision]);

  const categories = useMemo(() => new Map(catalog.categories.map((category) => [category.id, category.name])), [catalog.categories]);
  const normalizedQuery = query.trim().toLocaleLowerCase("vi-VN");
  const filtered = useMemo(() => initialPage ? catalog.items : catalog.items.filter((item) => {
    if (itemType !== "ALL" && item.itemType !== itemType) return false;
    if (categoryId !== "ALL" && item.categoryId !== categoryId) return false;
    if (lifecycleState !== "ALL" && item.lifecycleState !== lifecycleState) return false;
    if (!normalizedQuery) return true;
    const searchable = [item.title, item.summary, item.slug, ...item.tags, categories.get(item.categoryId) ?? ""].join(" ").toLocaleLowerCase("vi-VN");
    return searchable.includes(normalizedQuery);
  }), [catalog.items, categories, categoryId, itemType, lifecycleState, normalizedQuery, initialPage]);

  async function refresh(signal?: AbortSignal): Promise<boolean> {
    const sequence = ++readSequence.current;
    try {
      const response = await fetch(initialPage ? `/api/admin/store/items?${pageParams}` : "/api/admin/store/items", { method: "GET", cache: "no-store", signal });
      const payload = await safeJson(response);
      if (!response.ok || !isCatalog(payload.store)) throw new Error("catalog refresh failed");
      if (!signal?.aborted && sequence === readSequence.current) {
        setCatalog(payload.store);
        if (initialPage && typeof payload.total === "number") setPagination(payload as unknown as AdminStorePageData);
      }
      return true;
    } catch {
      return false;
    }
  }

  async function updateLifecycle(item: AdminStoreItem, action: LifecycleAction): Promise<void> {
    const actionLabel = { publish: "xuất bản", hide: "ẩn", archive: "lưu trữ" }[action];
    if (!window.confirm(`Xác nhận ${actionLabel} “${item.title}”?`)) return;

    setBusyItemId(item.id);
    try {
      const version = action === "publish" ? preferredPublishVersion(item) : null;
      const response = await fetch(`/api/admin/store/items/${item.id}/${action}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: action === "publish" ? JSON.stringify({ versionId: version?.id ?? null }) : undefined,
      });
      if (!response.ok) throw new Error("lifecycle failed");
      const refreshed = await refresh();
      setNotice({ kind: "success", message: refreshed ? `Đã ${actionLabel} “${item.title}”.` : `Đã ${actionLabel} “${item.title}”. Hãy tải lại trang để xem dữ liệu mới.` });
    } catch {
      setNotice({ kind: "error", message: "Không thể đổi trạng thái sản phẩm. Hãy thử lại." });
    } finally {
      setBusyItemId(null);
    }
  }

  const summary = {
    total: pagination?.summary.total ?? catalog.items.length,
    published: pagination?.summary.published ?? catalog.items.filter((item) => item.lifecycleState === "PUBLISHED").length,
    needsCompletion: catalog.items.filter((item) => item.publishBlockers.length > 0).length,
    downloads: pagination?.summary.downloads ?? catalog.items.reduce((count, item) => count + item.stats.downloadCount, 0),
  };

  return <div className="min-w-0 max-w-full overflow-x-clip">
    <AdminSurfaceFrame
      activeItem="store"
      eyebrow="STORE CMS"
      title="Sản phẩm & dịch vụ"
      description="Tìm, kiểm tra và quản lý các sản phẩm, tài nguyên và dịch vụ trước khi hiển thị cho giáo viên."
      actions={canManageStore ? <Link href="/admin/store/new" className="inline-flex items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white outline-none transition hover:bg-brand-700 focus-visible:ring-2 focus-visible:ring-brand-500"><Plus className="h-4 w-4" aria-hidden="true" />Thêm sản phẩm</Link> : <span className="inline-flex rounded-full border border-canvas-300 bg-canvas-50 px-3 py-1.5 text-sm font-semibold text-ink-600">Chỉ xem</span>}
    >
      <AdminStoreNavigation active="catalog" />
      {notice ? <p role={notice.kind === "error" ? "alert" : "status"} className={`mt-5 rounded-xl border px-4 py-3 text-sm font-semibold ${notice.kind === "error" ? "border-red-200 bg-red-50 text-red-700" : "border-jade-200 bg-jade-50 text-jade-700"}`}>{notice.message}</p> : null}
      <section aria-label="Tổng quan Store" className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Tổng sản phẩm" value={summary.total} />
        <Metric label="Đã xuất bản" value={summary.published} />
        <Metric label={initialPage ? "Cần hoàn thiện · trang này" : "Cần hoàn thiện"} value={summary.needsCompletion} />
        <Metric label="Lượt tải" value={summary.downloads} />
      </section>
      <Card className="mt-5 min-w-0 p-4 sm:p-5">
        <div className="grid gap-3 lg:grid-cols-4">
          <label className="lg:col-span-2"><span className="sr-only">Tìm sản phẩm</span><input type="search" aria-label="Tìm sản phẩm" placeholder="Tìm tên, đường dẫn hoặc thẻ…" value={query} disabled={Boolean(busyItemId)} onChange={(event) => { setQuery(event.target.value); setPage(1); }} className={inputClass} /></label>
          <label><span className="sr-only">Lọc loại sản phẩm</span><select aria-label="Lọc loại sản phẩm" value={itemType} disabled={Boolean(busyItemId)} onChange={(event) => { setItemType(event.target.value as typeof itemType); setPage(1); }} className={inputClass}><option value="ALL">Tất cả loại</option>{Object.entries(ADMIN_STORE_TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label><span className="sr-only">Lọc danh mục</span><select aria-label="Lọc danh mục" value={categoryId} disabled={Boolean(busyItemId)} onChange={(event) => { setCategoryId(event.target.value); setPage(1); }} className={inputClass}><option value="ALL">Tất cả danh mục</option>{catalog.categories.map((category) => <option key={category.id ?? category.key} value={category.id ?? ""}>{category.name}</option>)}</select></label>
          <label><span className="sr-only">Lọc trạng thái</span><select aria-label="Lọc trạng thái" value={lifecycleState} disabled={Boolean(busyItemId)} onChange={(event) => { setLifecycleState(event.target.value as typeof lifecycleState); setPage(1); }} className={inputClass}><option value="ALL">Tất cả trạng thái</option>{Object.entries(ADMIN_STORE_LIFECYCLE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        </div>
        <div className="mt-5 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" data-admin-store-catalog>
          {filtered.map((item) => <CatalogCard key={item.id} item={item} categoryName={categories.get(item.categoryId) ?? "Chưa phân loại"} canManageStore={canManageStore} busy={busyItemId === item.id} onLifecycle={updateLifecycle} />)}
          {filtered.length === 0 ? <div className="rounded-xl border border-dashed border-canvas-300 p-7 text-center sm:col-span-2 lg:col-span-3 xl:col-span-4"><p className="font-semibold text-ink-900">Không có sản phẩm phù hợp</p><p className="mt-1 text-sm text-ink-500">Thử thay đổi từ khóa hoặc bộ lọc.</p></div> : null}
        </div>
        {pagination ? <div className="mt-4 flex flex-wrap items-center gap-3 text-sm" aria-busy={readBusy}><span>{readBusy ? "Đang tải sản phẩm…" : `Trang ${pagination.page} / ${Math.max(1, Math.ceil(pagination.total / pagination.pageSize))} · ${pagination.total} sản phẩm`}</span><button type="button" disabled={readBusy || Boolean(busyItemId) || page <= 1} onClick={() => setPage(value => value - 1)}>Trang trước</button><button type="button" disabled={readBusy || Boolean(busyItemId) || page * pagination.pageSize >= pagination.total} onClick={() => setPage(value => value + 1)}>Trang sau</button>{readError ? <p role="alert">Không tải được sản phẩm. <button type="button" onClick={() => retry(value => value + 1)}>Thử lại</button></p> : null}</div> : null}
      </Card>
    </AdminSurfaceFrame>
  </div>;
}

function CatalogCard({ item, categoryName, canManageStore, busy, onLifecycle }: { item: AdminStoreItem; categoryName: string; canManageStore: boolean; busy: boolean; onLifecycle: (item: AdminStoreItem, action: LifecycleAction) => Promise<void> }): JSX.Element {
  const canPublish = item.publishBlockers.length === 0 && (item.itemType === "SERVICE" || preferredPublishVersion(item) !== undefined);
  const lifecycleActions: LifecycleAction[] = item.lifecycleState === "DRAFT" ? (canPublish ? ["publish", "archive"] : ["archive"]) : item.lifecycleState === "PUBLISHED" ? ["hide", "archive"] : item.lifecycleState === "HIDDEN" ? (canPublish ? ["publish", "archive"] : ["archive"]) : [];
  const isPublic = item.lifecycleState === "PUBLISHED";
  return <article data-testid="admin-store-catalog-card" className="flex min-w-0 flex-col rounded-xl border border-canvas-200 bg-canvas-50 p-3 shadow-sm">
    <div className="flex min-w-0 gap-2.5">
      {item.assets.find((asset) => asset.id === item.primaryPreviewAssetId)?.publicUrl ? <img src={item.assets.find((asset) => asset.id === item.primaryPreviewAssetId)?.publicUrl ?? ""} alt="" className="h-11 w-11 shrink-0 rounded-lg border border-canvas-200 object-cover" /> : <div className="h-11 w-11 shrink-0 rounded-lg bg-canvas-100" aria-hidden="true" />}
      <div className="min-w-0 flex-1"><h2 className="truncate text-sm font-semibold text-ink-900">{item.title}</h2><p className="mt-0.5 line-clamp-2 text-xs leading-4 text-ink-600">{item.summary}</p></div>
    </div>
    {/* Danh mục thường trùng tên với loại sản phẩm ("Mini Game" / "Mini Game");
        in lại lần nữa chỉ tốn chỗ mà không nói thêm điều gì. */}
    <div className="mt-2.5 flex flex-wrap gap-1.5 text-[11px] font-semibold"><span className="rounded-full bg-brand-50 px-2 py-0.5 text-brand-700">{ADMIN_STORE_TYPE_LABELS[item.itemType]}</span>{categoryName !== ADMIN_STORE_TYPE_LABELS[item.itemType] ? <span className="rounded-full bg-canvas-100 px-2 py-0.5 text-ink-600">{categoryName}</span> : null}<span className="rounded-full bg-gold-50 px-2 py-0.5 text-gold-800">{ADMIN_STORE_LIFECYCLE_LABELS[item.lifecycleState]}</span></div>
    <div className="mt-2.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1"><span className="text-sm font-bold text-jade-800">{formatStorePriceVnd(item.priceAmount)}</span><span className="text-[11px] text-ink-500">{item.stats.downloadCount.toLocaleString("vi-VN")} lượt tải · Cập nhật {new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Asia/Ho_Chi_Minh" }).format(new Date(item.updatedAt))}</span></div>
    {item.publishBlockers.length ? <div className="mt-2.5 rounded-lg bg-gold-50 px-2.5 py-2 text-[11px] text-gold-900"><p className="font-semibold">Chưa thể xuất bản</p><ul className="mt-1 space-y-0.5">{item.publishBlockers.map((blocker) => <li key={blocker}>• {ADMIN_STORE_PUBLISH_BLOCKER_LABELS[blocker] ?? "Cần kiểm tra lại sản phẩm"}</li>)}</ul></div> : null}
    <div className="mt-auto flex flex-wrap gap-x-0.5 gap-y-1 border-t border-canvas-200 pt-2.5">{isPublic ? <Link href={`/store/${item.slug}`} className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1.5 text-xs font-semibold text-ink-700 hover:bg-canvas-100"><Eye className="h-3.5 w-3.5" aria-hidden="true" />Xem</Link> : canManageStore ? <Link href={`/admin/store/${item.id}/edit`} className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-50"><Pencil className="h-3.5 w-3.5" aria-hidden="true" />Mở bản nháp</Link> : <span className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1.5 text-xs font-semibold text-ink-500">Chưa xuất bản</span>}{isPublic && canManageStore ? <Link href={`/admin/store/${item.id}/edit`} className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-50"><Pencil className="h-3.5 w-3.5" aria-hidden="true" />Chỉnh sửa</Link> : null}{canManageStore ? lifecycleActions.map((action) => <button key={action} type="button" disabled={busy} onClick={() => void onLifecycle(item, action)} className="rounded-lg px-1.5 py-1.5 text-xs font-semibold text-ink-700 hover:bg-canvas-100 disabled:opacity-60">{{ publish: "Xuất bản", hide: "Ẩn", archive: "Lưu trữ" }[action]}</button>) : null}</div>
  </article>;
}

function Metric({ label, value }: { label: string; value: number }): JSX.Element {
  return <div className="rounded-xl border border-canvas-200 bg-canvas-50 p-4"><p className="text-sm font-medium text-ink-600">{label}</p><p className="mt-1 text-2xl font-semibold tracking-tight text-ink-900">{value.toLocaleString("vi-VN")}</p></div>;
}

function isCatalog(value: unknown): value is StoreAdminCatalogDto {
  if (!value || typeof value !== "object") return false;
  const catalog = value as Record<string, unknown>;
  return Array.isArray(catalog.items) && Array.isArray(catalog.assets) && Array.isArray(catalog.categories) && Array.isArray(catalog.collections) && Array.isArray(catalog.banners) && !!catalog.settings;
}

async function safeJson(response: Response): Promise<Record<string, unknown>> {
  try {
    const value: unknown = await response.json();
    return value && typeof value === "object" ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
}
