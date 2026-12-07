"use client";

import React, { useState, type FormEvent } from "react";
import type { StoreCategoryInput } from "../../../lib/store/types.js";
import { AdminSurfaceFrame } from "../admin-surface-frame.js";
import { AdminStoreNavigation } from "./admin-store-navigation.js";

export function emptyAdminStoreCategory(): StoreCategoryInput {
  return { id: null, key: "", name: "", description: null, iconKey: "folder", itemType: null, sortOrder: 0, isActive: true };
}

export function AdminStoreCategoriesPage({ initial, canManageStore }: { initial: StoreCategoryInput[]; canManageStore: boolean }): JSX.Element {
  const [categories, setCategories] = useState(initial);
  const [selected, setSelected] = useState<StoreCategoryInput>(() => initial[0] ?? emptyAdminStoreCategory());
  const [notice, setNotice] = useState<{ kind: "success" | "error"; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const update = <K extends keyof StoreCategoryInput>(key: K, value: StoreCategoryInput[K]) => setSelected((current) => ({ ...current, [key]: value }));

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setNotice(null);
    try {
      const response = await fetch("/api/admin/store/categories", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(selected) });
      if (!response.ok) throw new Error("save failed");
      try {
        const refreshed = await fetch("/api/admin/store/categories", { method: "GET", cache: "no-store" });
        const payload = await refreshed.json() as { categories?: StoreCategoryInput[] };
        if (!refreshed.ok || !Array.isArray(payload.categories)) throw new Error("refresh failed");
        setCategories(payload.categories);
        const retained = payload.categories.find((category) => category.id === selected.id || category.key === selected.key);
        if (retained) setSelected(retained);
        setNotice({ kind: "success", message: "Đã lưu danh mục." });
      } catch { setNotice({ kind: "success", message: "Đã lưu danh mục. Hãy tải lại trang để xem dữ liệu mới." }); }
    } catch { setNotice({ kind: "error", message: "Không thể lưu danh mục. Hãy thử lại." }); }
    finally { setBusy(false); }
  }

  return <AdminSurfaceFrame activeItem="store" eyebrow="STORE CMS" title="Danh mục Store" description="Tổ chức danh mục áp dụng cho sản phẩm và dịch vụ."><AdminStoreNavigation active="categories" />
    {notice ? <p role={notice.kind === "error" ? "alert" : "status"} className="mt-5 rounded-xl border border-canvas-200 bg-canvas-50 px-4 py-3 text-sm font-semibold text-ink-700">{notice.message}</p> : null}
    <div className="mt-5 grid min-w-0 gap-5 xl:grid-cols-[minmax(0,1fr)_24rem]"><section className="min-w-0 rounded-2xl border border-soft bg-canvas-50 p-5 shadow-card"><div className="flex items-center justify-between gap-3"><h2 className="text-lg font-semibold text-ink-900">Danh sách danh mục</h2>{canManageStore ? <button type="button" onClick={() => setSelected(emptyAdminStoreCategory())} className="rounded-xl border border-canvas-300 px-3 py-2 text-sm font-semibold text-brand-700">Tạo danh mục mới</button> : null}</div><div className="mt-4 grid gap-3 sm:grid-cols-2">{categories.map((category) => <button key={category.id ?? category.key} type="button" onClick={() => setSelected(category)} className={`rounded-xl border p-4 text-left ${selected.id === category.id && selected.key === category.key ? "border-brand-500 bg-brand-50" : "border-canvas-200 bg-white"}`}><p className="font-semibold text-ink-900">{category.name}</p><p className="mt-1 text-sm text-ink-600">{category.itemType ?? "Dùng cho mọi loại"}</p><p className="mt-1 text-xs text-ink-500">{category.isActive ? "Đang hoạt động" : "Đã tắt"} · Thứ tự {category.sortOrder}</p></button>)}</div></section>
      <form onSubmit={save} className="min-w-0 rounded-2xl border border-soft bg-canvas-50 p-5 shadow-card"><h2 className="text-lg font-semibold text-ink-900">Thông tin danh mục</h2><div className="mt-4 space-y-4"><Field label="Khoá danh mục"><input aria-label="Khoá danh mục" value={selected.key} disabled={!canManageStore || busy} onChange={(event) => update("key", event.target.value)} className={inputClass} /></Field><Field label="Tên danh mục"><input aria-label="Tên danh mục" value={selected.name} disabled={!canManageStore || busy} onChange={(event) => update("name", event.target.value)} className={inputClass} /></Field><Field label="Mô tả"><textarea aria-label="Mô tả" value={selected.description ?? ""} disabled={!canManageStore || busy} onChange={(event) => update("description", event.target.value || null)} className={inputClass} /></Field><Field label="Biểu tượng"><input aria-label="Biểu tượng" value={selected.iconKey} disabled={!canManageStore || busy} onChange={(event) => update("iconKey", event.target.value)} className={inputClass} /></Field><Field label="Loại áp dụng"><select aria-label="Loại áp dụng" value={selected.itemType ?? ""} disabled={!canManageStore || busy} onChange={(event) => update("itemType", event.target.value ? event.target.value as StoreCategoryInput["itemType"] : null)} className={inputClass}><option value="">Mọi loại</option><option value="MINI_APP">Mini Game</option><option value="TEMPLATE">Template</option><option value="RESOURCE">Phần mềm / tài nguyên</option><option value="SERVICE">Dịch vụ</option></select></Field><Field label="Thứ tự"><input aria-label="Thứ tự" type="number" value={selected.sortOrder} disabled={!canManageStore || busy} onChange={(event) => update("sortOrder", Number(event.target.value))} className={inputClass} /></Field><label className="flex items-center gap-2 text-sm font-semibold text-ink-700"><input aria-label="Đang hoạt động" type="checkbox" checked={selected.isActive} disabled={!canManageStore || busy} onChange={(event) => update("isActive", event.target.checked)} /> Đang hoạt động</label>{canManageStore ? <button type="submit" disabled={busy} className="w-full rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60">{busy ? "Đang lưu…" : "Lưu danh mục"}</button> : null}</div></form></div>
  </AdminSurfaceFrame>;
}

function Field({ label, children }: { label: string; children: React.ReactNode }): JSX.Element { return <label className="block text-sm font-semibold text-ink-800">{label}<span className="mt-1.5 block">{children}</span></label>; }
const inputClass = "w-full rounded-xl border border-canvas-300 bg-white px-3 py-2.5 text-sm text-ink-900 disabled:bg-canvas-100";
