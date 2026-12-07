"use client";

import React from "react";
import { MAX_STORE_PRICE_AMOUNT } from "../../../lib/store/public-presentation.js";
import type { StoreAdminCatalogDto } from "../../../lib/store/types.js";
import { ADMIN_STORE_TYPE_LABELS, type AdminStoreItem } from "./admin-store-constants.js";
import type { AdminStoreFieldError, AdminStoreFormValue, AdminStorePendingMedia } from "./admin-store-form-model.js";
import { updateTitleAndSlug } from "./admin-store-form-model.js";
import { AdminStoreItemMedia, type AdminStoreStoredImage } from "./admin-store-item-media.js";

type AdminStoreItemFormProps = {
  mode: "create" | "edit";
  value: AdminStoreFormValue;
  categories: StoreAdminCatalogDto["categories"];
  item: AdminStoreItem | null;
  media: AdminStorePendingMedia;
  fieldError: AdminStoreFieldError | null;
  disabled: boolean;
  imageActionBusy?: boolean;
  onChange(next: AdminStoreFormValue): void;
  onMediaChange(next: AdminStorePendingMedia): void;
  onSetCover?(assetId: string): void;
  onDeleteImage?(assetId: string): void;
};

export function AdminStoreItemForm({ mode, value, categories, item, media, fieldError, disabled, imageActionBusy = false, onChange, onMediaChange, onSetCover, onDeleteImage }: AdminStoreItemFormProps): JSX.Element {
  const compatibleCategories = categories.filter((category) => Boolean(category.id) && category.isActive && (category.itemType === null || category.itemType === value.itemType));
  // Cover first, then the rest: the grid reads the way the product will look.
  const storedImages: AdminStoreStoredImage[] = (item?.assets ?? [])
    .filter((asset) => (asset.assetKind === "PRIMARY_PREVIEW" || asset.assetKind === "GALLERY") && asset.validationState === "VALID")
    .map((asset) => ({ id: asset.id, publicUrl: asset.publicUrl, isCover: asset.id === value.primaryPreviewAssetId }))
    .sort((left, right) => Number(right.isCover) - Number(left.isCover));
  const currentVersion = item?.versions.find((version) => version.status === "DRAFT" && version.validationState !== "INVALID")
    ?? item?.versions.find((version) => version.status === "PUBLISHED" && version.validationState !== "INVALID")
    ?? null;
  const existingDownload = currentVersion
    ? item?.assets.find((asset) => asset.assetKind === "DOWNLOAD" && asset.versionId === currentVersion.id && asset.validationState === "VALID") ?? null
    : null;
  const update = <K extends keyof AdminStoreFormValue>(key: K, next: AdminStoreFormValue[K]) => onChange({ ...value, [key]: next });
  const fieldA11y = (field: AdminStoreFieldError["field"]) => fieldError?.field === field ? { "aria-invalid": true, "aria-describedby": `admin-store-${field}-error` } : {};
  const fieldErrorFor = (field: AdminStoreFieldError["field"]) => fieldError?.field === field ? fieldError : null;
  const isService = value.itemType === "SERVICE";

  function changeItemType(itemType: AdminStoreFormValue["itemType"]) {
    const categoryId = compatibleCategoryIds(categories, itemType).has(value.categoryId) ? value.categoryId : "";
    onChange({ ...value, itemType, categoryId, accessType: itemType === "SERVICE" ? "CONTACT" : value.accessType === "CONTACT" ? "FREE" : value.accessType });
  }

  return (
    <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,1fr)_20rem]">
      <section data-testid="admin-store-form-main" className="min-w-0 rounded-2xl border border-soft bg-canvas-50 p-5 shadow-card" aria-labelledby="admin-store-form-title">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-gold-700">{mode === "create" ? "Tạo mới" : "Chỉnh sửa"}</p>
            <h1 id="admin-store-form-title" className="mt-1 text-xl font-semibold text-ink-900">Thông tin sản phẩm & dịch vụ</h1>
          </div>
        </div>

        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <Field label="Tên sản phẩm" required error={fieldErrorFor("title")} errorId="admin-store-title-error"><input aria-label="Tên sản phẩm" value={value.title} required maxLength={160} disabled={disabled} onChange={(event) => onChange(updateTitleAndSlug(value, event.target.value))} {...fieldA11y("title")} className={inputClass} /></Field>
          <Field label="Đường dẫn" required error={fieldErrorFor("slug")} errorId="admin-store-slug-error"><input aria-label="Đường dẫn" value={value.slug} required pattern="[a-z0-9]+(?:-[a-z0-9]+)*" disabled={disabled} onChange={(event) => onChange({ ...value, slug: event.target.value, slugEdited: true })} {...fieldA11y("slug")} className={inputClass} /></Field>
          <Field label="Danh mục" required error={fieldErrorFor("categoryId")} errorId="admin-store-categoryId-error"><select aria-label="Danh mục" value={value.categoryId} disabled={disabled} onChange={(event) => update("categoryId", event.target.value)} {...fieldA11y("categoryId")} className={inputClass}><option value="">Chọn danh mục</option>{compatibleCategories.map((category) => <option key={category.id ?? category.key} value={category.id ?? ""}>{category.name}</option>)}</select><a href="/admin/store/categories" className="mt-2 inline-block text-xs font-semibold text-brand-700 underline">Quản lý danh mục</a></Field>
          <Field label="Loại sản phẩm" required><select aria-label="Loại sản phẩm" value={value.itemType} disabled={disabled} onChange={(event) => changeItemType(event.target.value as AdminStoreFormValue["itemType"])} className={inputClass}>{Object.entries(ADMIN_STORE_TYPE_LABELS).map(([type, label]) => <option key={type} value={type}>{label}</option>)}</select></Field>
          <Field label="Mô tả ngắn" required wide error={fieldErrorFor("summary")} errorId="admin-store-summary-error"><textarea aria-label="Mô tả ngắn" rows={2} maxLength={320} value={value.summary} required disabled={disabled} onChange={(event) => update("summary", event.target.value)} {...fieldA11y("summary")} className={inputClass} /></Field>
          <Field label="Mô tả chi tiết" optional wide><textarea aria-label="Mô tả chi tiết" rows={7} maxLength={20_000} value={value.descriptionMarkdown} disabled={disabled} onChange={(event) => update("descriptionMarkdown", event.target.value)} className={inputClass} /></Field>
          <Field label="Thẻ" optional><input aria-label="Thẻ" value={value.tags} disabled={disabled} onChange={(event) => update("tags", event.target.value)} placeholder="HTML, Tiểu học" className={inputClass} /></Field>
          <Field label="Cấp học" optional><input aria-label="Cấp học" value={value.educationLevels} disabled={disabled} onChange={(event) => update("educationLevels", event.target.value)} className={inputClass} /></Field>
          <Field label="Môn học" optional><input aria-label="Môn học" value={value.subjects} disabled={disabled} onChange={(event) => update("subjects", event.target.value)} className={inputClass} /></Field>
          <Field label="Khối lớp" optional><input aria-label="Khối lớp" value={value.gradeLevels} disabled={disabled} onChange={(event) => update("gradeLevels", event.target.value)} className={inputClass} /></Field>
          <Field label="Thứ tự hiển thị" optional hint="1, 2, 3… ghim lên đầu kho tiện ích · 0 = tự động (mới nhất trước)"><input aria-label="Thứ tự hiển thị" type="number" min="0" step="1" inputMode="numeric" value={value.sortOrder} disabled={disabled} onChange={(event) => update("sortOrder", Number(event.target.value))} className={inputClass} /></Field>

          <div className="sm:col-span-2 border-t border-canvas-200 pt-4"><h2 className="text-base font-semibold text-ink-900">Giá & quyền truy cập</h2></div>
          <Field label="Giá (VND)" required hint="0 = Miễn phí" error={fieldErrorFor("priceAmount")} errorId="admin-store-priceAmount-error"><input aria-label="Giá (VND)" type="number" min="0" max={MAX_STORE_PRICE_AMOUNT} step="1" inputMode="numeric" value={value.priceAmount} disabled={disabled} onChange={(event) => update("priceAmount", event.target.value)} {...fieldA11y("priceAmount")} className={inputClass} /></Field>
          <Field label="Quyền truy cập" required><select aria-label="Quyền truy cập" value={value.accessType} disabled={disabled || isService} onChange={(event) => update("accessType", event.target.value as AdminStoreFormValue["accessType"])} className={inputClass}><option value="FREE">Miễn phí</option><option value="PRO_INCLUDED">Gói Pro</option>{!isService ? <option value="PAID_FUTURE">Trả phí sau MVP</option> : null}<option value="CONTACT">Liên hệ</option></select></Field>
          <Field label="Nhãn nổi bật" optional><input aria-label="Nhãn nổi bật" value={value.badgeLabel} maxLength={80} disabled={disabled} onChange={(event) => update("badgeLabel", event.target.value)} className={inputClass} /></Field>
          <Field label="Video giới thiệu (tuỳ chọn)" error={fieldErrorFor("demoVideoUrl")} errorId="admin-store-demoVideoUrl-error"><input aria-label="Video giới thiệu (tuỳ chọn)" type="url" value={value.demoVideoUrl} disabled={disabled} onChange={(event) => update("demoVideoUrl", event.target.value)} {...fieldA11y("demoVideoUrl")} placeholder="https://www.youtube.com/..." className={inputClass} /></Field>
          <div className="sm:col-span-2 border-t border-canvas-200 pt-4"><h2 className="text-base font-semibold text-ink-900">Liên hệ riêng sản phẩm</h2><p className="mt-1 text-xs text-ink-500">Số điện thoại sẽ hiện nút gọi. URL Zalo sẽ hiện nút chat. Có thể nhập một hoặc cả hai.</p></div>
          <Field label="URL Zalo (tuỳ chọn)" error={fieldErrorFor("contactUrl")} errorId="admin-store-contactUrl-error"><input aria-label="URL Zalo (tuỳ chọn)" type="url" value={value.contactUrl} disabled={disabled} onChange={(event) => update("contactUrl", event.target.value)} {...fieldA11y("contactUrl")} placeholder="https://zalo.me/..." className={inputClass} /></Field>
          <Field label="Số điện thoại (tuỳ chọn)" error={fieldErrorFor("phone")} errorId="admin-store-phone-error"><input aria-label="Số điện thoại (tuỳ chọn)" type="tel" value={value.phone} disabled={disabled} onChange={(event) => update("phone", event.target.value)} {...fieldA11y("phone")} placeholder="0900 000 000" className={inputClass} /></Field>
          <Field label="Website (tuỳ chọn)" error={fieldErrorFor("websiteUrl")} errorId="admin-store-websiteUrl-error"><input aria-label="Website (tuỳ chọn)" type="url" value={value.websiteUrl} disabled={disabled} onChange={(event) => update("websiteUrl", event.target.value)} {...fieldA11y("websiteUrl")} placeholder="https://example.edu.vn" className={inputClass} /></Field>
          <Field label="Nhãn nút liên hệ" optional><input aria-label="Nhãn nút liên hệ" value={value.contactLabel} disabled={disabled} onChange={(event) => update("contactLabel", event.target.value)} className={inputClass} /></Field>
          <Field label="Nhãn giá dịch vụ" optional><input aria-label="Nhãn giá dịch vụ" value={value.priceLabel} disabled={disabled} onChange={(event) => update("priceLabel", event.target.value)} className={inputClass} /></Field>
          <Field label="Thời gian xử lý" optional><input aria-label="Thời gian xử lý" value={value.turnaroundLabel} disabled={disabled} onChange={(event) => update("turnaroundLabel", event.target.value)} className={inputClass} /></Field>
          <Field label="Giờ hỗ trợ" optional><input aria-label="Giờ hỗ trợ" value={value.supportHours} disabled={disabled} onChange={(event) => update("supportHours", event.target.value)} className={inputClass} /></Field>
          <label className="flex items-center gap-2 text-sm text-ink-700 sm:col-span-2"><input type="checkbox" checked={value.useGlobalFallback} disabled={disabled} onChange={(event) => update("useGlobalFallback", event.target.checked)} /> Dùng Zalo hỗ trợ chung nếu không nhập URL Zalo riêng</label>
        </div>
      </section>

      <aside data-testid="admin-store-form-sidebar" className="min-w-0"><AdminStoreItemMedia media={media} storedImages={storedImages} existingDownload={existingDownload} externalAccessUrl={value.externalAccessUrl} disabled={disabled} imageActionBusy={imageActionBusy} fieldError={fieldError} onChange={onMediaChange} onExternalAccessUrlChange={(next) => update("externalAccessUrl", next)} onSetCover={(assetId) => onSetCover?.(assetId)} onDeleteImage={(assetId) => onDeleteImage?.(assetId)} /></aside>
    </div>
  );
}

function compatibleCategoryIds(categories: StoreAdminCatalogDto["categories"], itemType: AdminStoreFormValue["itemType"]): Set<string> {
  return new Set(categories.filter((category) => category.isActive && (category.itemType === null || category.itemType === itemType)).map((category) => category.id).filter((id): id is string => Boolean(id)));
}

function Field({ label, required, optional, hint, error, errorId, wide, children }: { label: string; required?: boolean; optional?: boolean; hint?: string; error?: AdminStoreFieldError | null; errorId?: string; wide?: boolean; children: React.ReactNode }): JSX.Element {
  return <div className={wide ? "sm:col-span-2" : undefined}><label className="text-sm font-semibold text-ink-800">{label} {required ? <span className="text-red-700">*</span> : null}{optional ? <span className="font-normal text-ink-500">(tuỳ chọn)</span> : null}</label><div className="mt-1.5">{children}</div>{hint ? <p className="mt-1 text-xs text-ink-500">{hint}</p> : null}{error && errorId ? <p id={errorId} role="alert" className="mt-1 text-xs text-red-700">{error.message}</p> : null}</div>;
}

const inputClass = "w-full rounded-xl border border-canvas-300 bg-white px-3 py-2.5 text-sm text-ink-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100 disabled:cursor-not-allowed disabled:bg-canvas-100";
