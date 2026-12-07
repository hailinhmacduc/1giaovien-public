"use client";

import React, { useState } from "react";
import type { StoreAdminCatalogDto, StoreBannerInput, StoreCollectionInput, StoreFinalizeUploadDto } from "../../../lib/store/types.js";
import { AdminSurfaceFrame } from "../admin-surface-frame.js";
import { AdminStoreNavigation } from "./admin-store-navigation.js";
import { uploadAdminStoreAsset } from "./admin-store-upload.js";

const control = "mt-1 w-full rounded-xl border border-canvas-300 bg-white px-3 py-2 text-sm text-ink-900 disabled:cursor-not-allowed disabled:bg-canvas-100";
const primary = "rounded-xl bg-brand-600 px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50";
const secondary = "rounded-lg border border-canvas-300 px-3 py-1.5 text-sm text-ink-800 disabled:cursor-not-allowed disabled:opacity-50";

/**
 * Only these three keys are read by the Store home rail, so a new collection
 * picks one of them instead of a free-text key that would render nowhere.
 */
const RAIL_COLLECTIONS = [
  { key: "WEEKLY", title: "Nổi bật tuần này" },
  { key: "FREE_FOR_PRO", title: "Miễn phí cho Pro" },
  { key: "POPULAR_SERVICE", title: "Dịch vụ được quan tâm" },
] as const;

function newCollection(key: string = RAIL_COLLECTIONS[0].key): StoreCollectionInput {
  const preset = RAIL_COLLECTIONS.find((entry) => entry.key === key) ?? RAIL_COLLECTIONS[0];
  return { id: null, key: preset.key, title: preset.title, isActive: true, activeFrom: null, activeUntil: null, itemIds: [] };
}

function newBanner(): StoreBannerInput {
  return { id: null, name: "", headline: "", subheadline: "", body: null, ctaLabel: "Khám phá", ctaHref: "/store", desktopAssetId: "", mobileAssetId: null, theme: "BLUE_GOLD", sortOrder: 0, activeFrom: null, activeUntil: null, isActive: true };
}

type Props = { initial: StoreAdminCatalogDto; canManageStore: boolean; fetcher?: typeof fetch; uploadAsset?: (input: Parameters<typeof uploadAdminStoreAsset>[0]) => Promise<StoreFinalizeUploadDto> };

export function AdminStorePresentationPage({ initial, canManageStore, fetcher = fetch, uploadAsset = uploadAdminStoreAsset }: Props): JSX.Element {
  const [catalog, setCatalog] = useState(initial);
  const [banner, setBanner] = useState<StoreBannerInput>(initial.banners[0] ?? newBanner());
  const [collection, setCollection] = useState<StoreCollectionInput>(initial.collections[0] ?? newCollection());
  const [settings, setSettings] = useState(initial.settings);
  const [desktopFile, setDesktopFile] = useState<File | null>(null);
  const [mobileFile, setMobileFile] = useState<File | null>(null);
  const [memberToAdd, setMemberToAdd] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const readOnly = !canManageStore;
  const preview = (id: string | null) => id ? catalog.assets.find((asset) => asset.id === id)?.publicUrl ?? null : null;

  async function refresh(success: string, selectedBanner: StoreBannerInput = banner) {
    try {
      const response = await fetcher("/api/admin/store/items?view=presentation", { method: "GET", cache: "no-store" });
      const payload = await response.json() as { store?: StoreAdminCatalogDto };
      if (!response.ok || !payload.store) throw new Error("refresh failed");
      setCatalog(payload.store);
      setCollection(payload.store.collections.find((entry) => entry.id === collection.id) ?? payload.store.collections[0] ?? newCollection());
      setBanner(payload.store.banners.find((entry) => entry.id === selectedBanner.id) ?? selectedBanner);
      setSettings(payload.store.settings);
      setNotice(success);
    } catch { setNotice(`${success} Hãy tải lại trang để xem dữ liệu mới.`); }
  }

  async function save(path: string, body: unknown, success: string) {
    try {
      const response = await fetcher(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (!response.ok) throw new Error("save failed");
      await refresh(success);
    } catch { setNotice("Không thể lưu. Hãy thử lại."); }
  }

  async function saveBanner() {
    try {
      let desktopAssetId = banner.desktopAssetId;
      if (desktopFile) {
        desktopAssetId = (await uploadAsset({ itemId: null, assetKind: "BANNER_DESKTOP", file: desktopFile, version: null })).assetId;
        setBanner((current) => ({ ...current, desktopAssetId }));
        setDesktopFile(null);
      }
      let mobileAssetId = banner.mobileAssetId;
      if (mobileFile) {
        mobileAssetId = (await uploadAsset({ itemId: null, assetKind: "BANNER_MOBILE", file: mobileFile, version: null })).assetId;
        setBanner((current) => ({ ...current, mobileAssetId }));
        setMobileFile(null);
      }
      if (!desktopAssetId) throw new Error("desktop banner is required");
      const response = await fetcher("/api/admin/store/banners", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...banner, desktopAssetId, mobileAssetId }),
      });
      if (!response.ok) throw new Error("banner save failed");
      const payload = await response.json() as { banner?: StoreBannerInput };
      const savedBanner = payload.banner?.id ? payload.banner : { ...banner, desktopAssetId, mobileAssetId };
      setBanner(savedBanner);
      await refresh("Đã lưu banner.", savedBanner);
    } catch { setNotice("Không thể lưu banner. Hãy thử lại."); }
  }

  async function saveSettings() {
    try {
      const response = await fetcher("/api/admin/store/settings", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(settings) });
      if (!response.ok) throw new Error("settings failed");
      await refresh("Đã lưu liên hệ Zalo chung.");
    } catch { setNotice("Không thể lưu liên hệ Zalo chung. Hãy thử lại."); }
  }

  function moveMember(id: string, direction: -1 | 1) {
    setCollection((current) => {
      const index = current.itemIds.indexOf(id), target = index + direction;
      if (index < 0 || target < 0 || target >= current.itemIds.length) return current;
      const itemIds = [...current.itemIds];
      [itemIds[index], itemIds[target]] = [itemIds[target]!, itemIds[index]!];
      return { ...current, itemIds };
    });
  }

  function selectBanner(id: string) {
    setDesktopFile(null);
    setMobileFile(null);
    setNotice(null);
    setBanner(id === "new" ? newBanner() : catalog.banners.find((entry) => entry.id === id) ?? newBanner());
  }

  function selectCollection(id: string) {
    setMemberToAdd("");
    setNotice(null);
    setCollection(catalog.collections.find((entry) => entry.id === id) ?? newCollection());
  }

  return <AdminSurfaceFrame activeItem="store" eyebrow="STORE CMS" title="Trưng bày Store" description="Quản lý banner, bộ sưu tập và liên hệ chung.">
    <AdminStoreNavigation active="presentation" />
    {notice ? <p role={notice.startsWith("Đã") ? "status" : "alert"} className="mt-4 rounded-xl border border-canvas-200 p-3 text-sm">{notice}</p> : null}
    <section className="mt-5 rounded-2xl border border-soft bg-canvas-50 p-5 shadow-card">
      <h2 className="text-lg font-semibold">Banner Store</h2>
      <label className="mt-3 block text-sm font-medium">Chọn banner<select aria-label="Chọn banner" className={control} disabled={readOnly} value={banner.id ?? "new"} onChange={(event) => selectBanner(event.target.value)}><option value="new">Tạo banner mới</option>{catalog.banners.map((entry) => <option key={entry.id ?? entry.name} value={entry.id ?? ""}>{entry.name}</option>)}</select></label>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field label="Tên banner" value={banner.name} disabled={readOnly} set={(value) => setBanner({ ...banner, name: value })} />
        <Field label="Tiêu đề banner" value={banner.headline} disabled={readOnly} set={(value) => setBanner({ ...banner, headline: value })} />
        <Field label="Mô tả banner" value={banner.subheadline} disabled={readOnly} set={(value) => setBanner({ ...banner, subheadline: value })} />
        <Field label="Nội dung banner" value={banner.body ?? ""} disabled={readOnly} set={(value) => setBanner({ ...banner, body: value || null })} />
        <Field label="Nhãn CTA banner" value={banner.ctaLabel} disabled={readOnly} set={(value) => setBanner({ ...banner, ctaLabel: value })} />
        <Field label="Đường dẫn CTA banner" value={banner.ctaHref} disabled={readOnly} set={(value) => setBanner({ ...banner, ctaHref: value })} />
        <Field label="Bắt đầu hiển thị" value={banner.activeFrom ?? ""} disabled={readOnly} set={(value) => setBanner({ ...banner, activeFrom: value || null })} />
        <Field label="Kết thúc hiển thị" value={banner.activeUntil ?? ""} disabled={readOnly} set={(value) => setBanner({ ...banner, activeUntil: value || null })} />
        <label className="text-sm font-medium">Thứ tự banner<input aria-label="Thứ tự banner" className={control} type="number" disabled={readOnly} value={banner.sortOrder} onChange={(event) => setBanner({ ...banner, sortOrder: Number(event.target.value) })} /></label>
        <label className="flex items-center gap-2 text-sm font-medium"><input aria-label="Kích hoạt banner" type="checkbox" disabled={readOnly} checked={banner.isActive} onChange={(event) => setBanner({ ...banner, isActive: event.target.checked })} />Kích hoạt banner</label>
        <label className="text-sm font-medium">Ảnh banner máy tính<input aria-label="Ảnh banner máy tính" className={control} type="file" disabled={readOnly} onChange={(event) => setDesktopFile(event.target.files?.[0] ?? null)} /></label>
        <label className="text-sm font-medium">Ảnh banner điện thoại<input aria-label="Ảnh banner điện thoại" className={control} type="file" disabled={readOnly} onChange={(event) => setMobileFile(event.target.files?.[0] ?? null)} /></label>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2"><Preview label="Xem trước banner máy tính" url={preview(banner.desktopAssetId)} /><Preview label="Xem trước banner điện thoại" url={preview(banner.mobileAssetId)} /></div>
      {!readOnly ? <button type="button" className={`${primary} mt-4`} onClick={() => void saveBanner()}>Lưu banner</button> : null}
    </section>
    <section className="mt-5 rounded-2xl border border-soft bg-canvas-50 p-5 shadow-card">
      <h2 className="text-lg font-semibold">Bộ sưu tập nổi bật</h2>
      <p className="mt-1 text-sm text-ink-600">Ba bộ sưu tập này đổ vào cột phải của Kho tiện ích: Nổi bật tuần này, Miễn phí cho Pro, Dịch vụ được quan tâm.</p>
      <>
        <label className="mt-3 block text-sm font-medium">Chọn bộ sưu tập<select aria-label="Chọn bộ sưu tập" className={control} disabled={readOnly} value={collection.id ?? "new"} onChange={(event) => selectCollection(event.target.value)}><option value="new">Tạo bộ sưu tập mới</option>{catalog.collections.map((entry) => <option key={entry.id ?? entry.key} value={entry.id ?? ""}>{entry.title}</option>)}</select></label>
        {collection.id === null ? <label className="mt-3 block text-sm font-medium">Vị trí trên Kho tiện ích<select aria-label="Vị trí trên Kho tiện ích" className={control} disabled={readOnly} value={collection.key} onChange={(event) => setCollection(newCollection(event.target.value))}>{RAIL_COLLECTIONS.map((entry) => <option key={entry.key} value={entry.key}>{entry.title}</option>)}</select></label> : null}
        <div className="mt-3 grid gap-3 sm:grid-cols-2"><Field label="Tiêu đề bộ sưu tập" value={collection.title} disabled={readOnly} set={(value) => setCollection({ ...collection, title: value })} /><Field label="Bắt đầu bộ sưu tập" value={collection.activeFrom ?? ""} disabled={readOnly} set={(value) => setCollection({ ...collection, activeFrom: value || null })} /><Field label="Kết thúc bộ sưu tập" value={collection.activeUntil ?? ""} disabled={readOnly} set={(value) => setCollection({ ...collection, activeUntil: value || null })} /><label className="flex items-center gap-2 text-sm font-medium"><input aria-label="Kích hoạt bộ sưu tập" type="checkbox" checked={collection.isActive} disabled={readOnly} onChange={(event) => setCollection({ ...collection, isActive: event.target.checked })} />Kích hoạt</label></div>
        <label className="mt-3 block text-sm font-medium">Thêm nội dung<select aria-label="Thêm nội dung" className={control} disabled={readOnly} value={memberToAdd} onChange={(event) => setMemberToAdd(event.target.value)}><option value="">Chọn nội dung</option>{catalog.items.filter((item) => !collection.itemIds.includes(item.id)).map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
        {!readOnly ? <button type="button" className={`${secondary} mt-2`} onClick={() => { if (memberToAdd) { setCollection({ ...collection, itemIds: [...collection.itemIds, memberToAdd] }); setMemberToAdd(""); } }}>Thêm vào bộ sưu tập</button> : null}
        <ol className="mt-4 space-y-2">{collection.itemIds.map((id, index) => <li key={id} className="flex flex-wrap items-center gap-2 rounded-xl border border-canvas-200 p-3 text-sm"><span className="mr-auto">{catalog.items.find((item) => item.id === id)?.title ?? id}</span>{!readOnly ? <><button type="button" className={secondary} disabled={index === 0} onClick={() => moveMember(id, -1)}>Đưa lên</button><button type="button" className={secondary} disabled={index === collection.itemIds.length - 1} onClick={() => moveMember(id, 1)}>Đưa xuống</button><button type="button" className={secondary} onClick={() => setCollection({ ...collection, itemIds: collection.itemIds.filter((memberId) => memberId !== id) })}>Gỡ</button></> : null}</li>)}</ol>
        {!readOnly ? <button type="button" className={`${primary} mt-4`} onClick={() => void save("/api/admin/store/collections", collection, "Đã lưu bộ sưu tập.")}>Lưu bộ sưu tập</button> : null}
      </>
    </section>
    <section className="mt-5 rounded-2xl border border-soft bg-canvas-50 p-5 shadow-card"><h2 className="text-lg font-semibold">Liên hệ Zalo chung</h2><div className="mt-3 grid gap-3 sm:grid-cols-2"><Field label="URL Zalo chung" value={settings.globalZaloUrl ?? ""} disabled={readOnly} set={(value) => setSettings({ ...settings, globalZaloUrl: value || null })} /><Field label="Nhãn Zalo chung" value={settings.globalZaloLabel} disabled={readOnly} set={(value) => setSettings({ ...settings, globalZaloLabel: value })} /><Field label="Giờ hỗ trợ" value={settings.supportHours ?? ""} disabled={readOnly} set={(value) => setSettings({ ...settings, supportHours: value || null })} /></div>{!readOnly ? <button type="button" className={`${primary} mt-4`} onClick={() => void saveSettings()}>Lưu liên hệ Zalo chung</button> : null}</section>
  </AdminSurfaceFrame>;
}

function Field({ label, value, set, disabled }: { label: string; value: string; set: (value: string) => void; disabled: boolean }): JSX.Element { return <label className="text-sm font-medium">{label}<input aria-label={label} className={control} value={value} disabled={disabled} onChange={(event) => set(event.target.value)} /></label>; }
function Preview({ label, url }: { label: string; url: string | null }): JSX.Element | null { return url ? <img className="h-28 w-full rounded-xl border border-canvas-200 object-cover" src={url} alt={label} /> : null; }
