"use client";

import React, { useEffect, useState } from "react";
import { Loader2, Plus, Star, Trash2 } from "../../ui/icons.js";
import type { StoreAdminAssetDto } from "../../../lib/store/types.js";
import type { AdminStoreFieldError, AdminStorePendingMedia } from "./admin-store-form-model.js";
import { MAX_STORE_ITEM_IMAGES } from "./admin-store-form-model.js";

export type AdminStoreStoredImage = { id: string; publicUrl: string | null; isCover: boolean };

type AdminStoreItemMediaProps = {
  media: AdminStorePendingMedia;
  storedImages: AdminStoreStoredImage[];
  existingDownload: StoreAdminAssetDto | null;
  externalAccessUrl: string;
  disabled: boolean;
  imageActionBusy: boolean;
  fieldError: AdminStoreFieldError | null;
  onChange(next: AdminStorePendingMedia): void;
  onExternalAccessUrlChange(next: string): void;
  onSetCover(assetId: string): void;
  onDeleteImage(assetId: string): void;
};

export function AdminStoreItemMedia({
  media, storedImages, existingDownload, externalAccessUrl, disabled, imageActionBusy, fieldError, onChange, onExternalAccessUrlChange, onSetCover, onDeleteImage,
}: AdminStoreItemMediaProps): JSX.Element {
  const previewUrls = useObjectUrls(media.galleryImages);
  const [draggingOver, setDraggingOver] = useState(false);
  const downloadError = fieldError?.field === "downloadFile" ? fieldError : null;
  const accessLinkError = fieldError?.field === "externalAccessUrl" ? fieldError : null;
  const imageError = fieldError?.field === "galleryImages" ? fieldError : null;
  const total = storedImages.length + media.galleryImages.length;
  const canAddMore = total < MAX_STORE_ITEM_IMAGES;

  function addFiles(files: FileList | File[] | null) {
    const chosen = files ? Array.from(files) : [];
    if (chosen.length === 0) return;
    onChange({ ...media, galleryImages: [...media.galleryImages, ...chosen].slice(0, MAX_STORE_ITEM_IMAGES - storedImages.length) });
  }

  // Kéo cả một loạt ảnh chụp màn hình thả vào lưới là cách người ta mong đợi để
  // điền nó. Thứ không phải ảnh thì bỏ qua chứ không tải lên.
  function dropFiles(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDraggingOver(false);
    if (disabled) return;
    addFiles(Array.from(event.dataTransfer?.files ?? []).filter((file) => file.type.startsWith("image/")));
  }

  return (
    <section className="rounded-2xl border border-soft bg-canvas-50 p-5 shadow-card" aria-labelledby="admin-store-media-title">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-gold-700">Hình ảnh &amp; tệp</p>
        <h2 id="admin-store-media-title" className="mt-1 text-lg font-semibold text-ink-900">Tệp sản phẩm</h2>
        <p className="mt-2 text-sm leading-6 text-ink-500">Sản phẩm giao bằng tệp thì đính kèm file; sản phẩm giao bằng đường dẫn thì điền link truy cập.</p>
      </div>

      <div className="mt-5 space-y-5">
        {/* Người mua quyết định bằng mắt: một ảnh bìa hiếm khi kể hết một phần mềm
            hay một dịch vụ. Lưới này giữ mọi ảnh của sản phẩm ở cùng một chỗ, và
            ảnh nào làm đại diện là một lựa chọn, không phải thứ tự tải lên. */}
        <div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-sm font-semibold text-ink-800">Ảnh sản phẩm <span className="font-normal text-ink-500">(tuỳ chọn)</span></span>
            <span className="text-xs text-ink-500">{total}/{MAX_STORE_ITEM_IMAGES}</span>
          </div>
          <div
            data-testid="admin-store-image-dropzone"
            onDragOver={(event) => { event.preventDefault(); if (!disabled) setDraggingOver(true); }}
            onDragLeave={() => setDraggingOver(false)}
            onDrop={dropFiles}
            className={`mt-2 grid grid-cols-3 gap-2 rounded-xl transition ${draggingOver ? "bg-brand-50 outline outline-2 outline-dashed outline-brand-400" : ""}`}
          >
            {canAddMore ? (
              <label className={`flex aspect-square cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-canvas-300 bg-white text-ink-500 transition hover:border-brand-400 hover:text-brand-700 ${disabled ? "cursor-not-allowed opacity-60" : ""}`}>
                <Plus className="h-5 w-5" aria-hidden="true" />
                <span className="text-[11px] font-semibold">Thêm ảnh</span>
                <span className="text-[10px] text-ink-500">hoặc kéo thả</span>
                <input id="admin-store-gallery-images" aria-label="Ảnh sản phẩm" type="file" accept="image/png,image/jpeg,image/webp" multiple disabled={disabled} className="sr-only" onChange={(event) => { addFiles(event.target.files); event.target.value = ""; }} />
              </label>
            ) : null}

            {storedImages.map((image) => (
              <div key={image.id} className={`relative aspect-square overflow-hidden rounded-xl border ${image.isCover ? "border-brand-500 ring-2 ring-brand-100" : "border-canvas-200"} bg-canvas-100`}>
                {image.publicUrl ? <img src={image.publicUrl} alt="" className="h-full w-full object-cover" /> : null}
                {image.isCover ? (
                  <span className="absolute inset-x-0 bottom-0 bg-brand-700/90 px-1.5 py-1 text-center text-[10px] font-bold text-white">Ảnh đại diện</span>
                ) : (
                  <button type="button" disabled={disabled || imageActionBusy} onClick={() => onSetCover(image.id)} /* Luôn hiện: trên máy tính bảng không có thao tác rê chuột để lộ nút này. */
                    className="absolute inset-x-0 bottom-0 bg-ink-900/70 px-1.5 py-1 text-center text-[10px] font-semibold text-white transition hover:bg-ink-900/85 disabled:cursor-wait">
                    <Star className="mr-1 inline h-3 w-3" aria-hidden="true" />Đặt làm đại diện
                  </button>
                )}
                <button type="button" aria-label="Xoá ảnh" disabled={disabled || imageActionBusy} onClick={() => onDeleteImage(image.id)} className="absolute right-1 top-1 rounded-full bg-white/90 p-1 text-ink-700 shadow-sm hover:text-red-700 disabled:cursor-wait">
                  {imageActionBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />}
                </button>
              </div>
            ))}

            {media.galleryImages.map((file, index) => (
              <div key={`${file.name}-${index}`} className="relative aspect-square overflow-hidden rounded-xl border border-dashed border-brand-300 bg-canvas-100">
                {previewUrls[index] ? <img src={previewUrls[index]} alt="" className="h-full w-full object-cover" /> : null}
                <span className="absolute inset-x-0 bottom-0 bg-brand-50/95 px-1.5 py-1 text-center text-[10px] font-semibold text-brand-700">Chưa lưu</span>
                <button type="button" aria-label={`Bỏ ảnh ${file.name}`} disabled={disabled} onClick={() => onChange({ ...media, galleryImages: media.galleryImages.filter((_, position) => position !== index) })} className="absolute right-1 top-1 rounded-full bg-white/90 p-1 text-ink-700 shadow-sm hover:text-red-700">
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
          <p className="mt-2 text-xs leading-5 text-ink-500">
            {storedImages.length === 0 && media.galleryImages.length === 0
              ? "Kéo ảnh thả vào đây hoặc bấm để chọn. Ảnh đầu tiên trở thành ảnh đại diện. JPG, PNG hoặc WebP, mỗi ảnh tối đa 10 MB."
              : "Kéo thả thêm ảnh vào lưới, bấm một ảnh để đặt làm đại diện. Ảnh mới chọn được tải lên khi bạn bấm Lưu."}
          </p>
          {imageError ? <p id="admin-store-galleryImages-error" role="alert" className="mt-1 text-xs text-red-700">{imageError.message}</p> : null}
        </div>

        <div className="border-t border-canvas-200 pt-4">
          <label htmlFor="admin-store-download-file" className="text-sm font-semibold text-ink-800">Tệp đính kèm <span className="font-normal text-ink-500">(tuỳ chọn)</span></label>
          <input id="admin-store-download-file" aria-label="Tệp đính kèm" type="file" disabled={disabled} onChange={(event) => onChange({ ...media, downloadFile: event.target.files?.[0] ?? null })} aria-invalid={downloadError ? true : undefined} aria-describedby={downloadError ? "admin-store-downloadFile-error" : undefined} className="mt-2 block w-full text-sm text-ink-700 file:mr-3 file:rounded-lg file:border-0 file:bg-brand-50 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-brand-700" />
          {media.downloadFile ? <p className="mt-2 text-xs font-semibold text-brand-700">Đã chọn: {media.downloadFile.name}</p> : existingDownload ? <p className="mt-2 text-xs font-semibold text-jade-700">Đã lưu: {existingDownload.originalFilename}</p> : <p className="mt-2 text-xs leading-5 text-ink-500">Có thể tải mọi định dạng tệp, tối đa 50 MB. Khách hàng sẽ bấm “Tải về” để nhận tệp.</p>}
          {downloadError ? <p id="admin-store-downloadFile-error" role="alert" className="mt-1 text-xs text-red-700">{downloadError.message}</p> : null}
        </div>

        {/* Không phải sản phẩm nào cũng là một tệp: bảng tính dùng chung, công cụ web
            hay biểu mẫu chỉ có một địa chỉ để mở. Ô này là chỗ của địa chỉ đó, và nó
            biến nút "Tải về" thành "Truy cập ngay" trên trang sản phẩm. */}
        <div className="border-t border-canvas-200 pt-4">
          <label htmlFor="admin-store-external-access-url" className="text-sm font-semibold text-ink-800">Link truy cập <span className="font-normal text-ink-500">(tuỳ chọn)</span></label>
          <input id="admin-store-external-access-url" aria-label="Link truy cập" type="url" inputMode="url" value={externalAccessUrl} disabled={disabled} onChange={(event) => onExternalAccessUrlChange(event.target.value)} aria-invalid={accessLinkError ? true : undefined} aria-describedby={accessLinkError ? "admin-store-externalAccessUrl-error" : undefined} placeholder="https://docs.google.com/..." className="mt-2 w-full rounded-xl border border-canvas-300 bg-white px-3 py-2.5 text-sm text-ink-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100 disabled:cursor-not-allowed disabled:bg-canvas-100" />
          <p className="mt-2 text-xs leading-5 text-ink-500">Dùng cho sản phẩm không có file tải về. Khách hàng sẽ bấm “Truy cập ngay” để mở đường dẫn này.</p>
          {accessLinkError ? <p id="admin-store-externalAccessUrl-error" role="alert" className="mt-1 text-xs text-red-700">{accessLinkError.message}</p> : null}
        </div>
      </div>
    </section>
  );
}

/** Browser-only previews for pictures that have not been uploaded yet. */
function useObjectUrls(files: File[]): string[] {
  const [urls, setUrls] = useState<string[]>([]);
  useEffect(() => {
    const created = files.map((file) => URL.createObjectURL(file));
    setUrls(created);
    return () => { for (const url of created) URL.revokeObjectURL(url); };
  }, [files]);
  return urls;
}
