"use client";

import React, { useRef, useState, type FormEvent } from "react";
import { IntentNavigationLink as Link } from "../../intent-navigation-link.js";
import { useRouter } from "next/navigation";
import { Loader2 } from "../../ui/icons.js";
import type { StoreAdminCatalogDto } from "../../../lib/store/types.js";
import { AdminStoreItemForm } from "./admin-store-item-form.js";
import { createAdminStoreFormValue, createAdminStorePendingMedia, toAdminStoreMutationInput, type AdminStoreFormValue } from "./admin-store-form-model.js";
import { deleteAdminStoreItemImage, publishAdminStoreItem, setAdminStoreItemCover, useAdminStoreItemSubmission, type AdminStoreSubmissionStage } from "./use-admin-store-item-submission.js";
import { adminStoreUploadFailureMessage, type AdminStoreUploadFailureCode } from "./admin-store-upload.js";
import { preferredPublishVersion, type AdminStoreItem } from "./admin-store-constants.js";

export type AdminStoreInitialNotice = { kind: "draft-saved" } | { kind: "published" } | { kind: "publish-failed" } | { kind: "image-action-failed"; action: "cover" | "delete" } | { kind: "upload-failed"; stage: "uploading-image" | "assigning-image" | "uploading-download"; code?: AdminStoreUploadFailureCode } | null;

export function AdminStoreItemPage({ mode, categories, item = null, initialNotice = null }: { mode: "create" | "edit"; categories: StoreAdminCatalogDto["categories"]; item?: AdminStoreItem | null; initialNotice?: AdminStoreInitialNotice }): JSX.Element {
  const router = useRouter();
  const [value, setValue] = useState(() => createAdminStoreFormValue(item, categories));
  const [media, setMedia] = useState(createAdminStorePendingMedia);
  const [notice, setNotice] = useState<AdminStoreInitialNotice>(initialNotice);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [persistedItemId, setPersistedItemId] = useState<string | null>(item?.id ?? null);
  const [persistedVersionId, setPersistedVersionId] = useState<string | null>(null);
  const saveIntent = useRef<"draft" | "publish">("draft");
  const { stage, fieldError, submit } = useAdminStoreItemSubmission();
  const archived = item?.lifecycleState === "ARCHIVED";
  const busy = stage !== "idle" || recoveryBusy || publishing;

  async function submitForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (archived || busy) return;
    const intent = saveIntent.current;
    setNotice(null);
    const outcome = await submit({ mode: persistedItemId ? "edit" : "create", itemId: persistedItemId ?? undefined, value, media });
    if (!outcome) {
      saveIntent.current = "draft";
      return;
    }

    setPersistedItemId(outcome.itemId);
    const primaryPreviewAssetId = outcome.primaryPreviewAssetId;
    if (primaryPreviewAssetId) setValue((current) => ({ ...current, primaryPreviewAssetId }));
    if (outcome.kind === "partial") {
      // Never navigate away here. A File only exists in the browser; keeping this
      // component mounted lets the manager retry without selecting it again.
      // If the image completed before a later attachment error, do not upload it
      // twice on retry; only the still-failing file remains selected in state.
      // Pictures that already landed must not be uploaded a second time on retry.
      if (outcome.uploadedImageCount > 0) setMedia((current) => ({ ...current, galleryImages: current.galleryImages.slice(outcome.uploadedImageCount) }));
      setNotice({ kind: "upload-failed", stage: outcome.failedStage, code: outcome.errorCode });
      saveIntent.current = "draft";
      return;
    }

    const uploadedAttachmentName = media.downloadFile?.name ?? null;
    if (outcome.versionId) setPersistedVersionId(outcome.versionId);
    // Both selected files are now persisted server-side. Clearing the browser
    // inputs avoids accidental duplicate uploads after a publish retry.
    if (media.galleryImages.length || media.downloadFile) setMedia(createAdminStorePendingMedia());

    if (intent !== "publish") {
      setNotice({ kind: "draft-saved" });
      saveIntent.current = "draft";
      return;
    }

    const versionId = outcome.versionId ?? persistedVersionId ?? (item ? preferredPublishVersion(item)?.id ?? null : null);
    setPublishing(true);
    try {
      await publishAdminStoreItem(outcome.itemId, value.itemType, versionId);
      setNotice({ kind: "published" });
      if (uploadedAttachmentName) setPersistedVersionId(versionId);
    } catch {
      // The metadata and completed file upload remain durable. The next click
      // submits the same saved product and only retries publication.
      setNotice({ kind: "publish-failed" });
    } finally {
      setPublishing(false);
      saveIntent.current = "draft";
    }
  }

  async function chooseCover(assetId: string) {
    if (!persistedItemId || busy) return;
    setRecoveryBusy(true);
    try {
      await setAdminStoreItemCover(persistedItemId, assetId);
      setValue((current) => ({ ...current, primaryPreviewAssetId: assetId }));
      router.refresh();
    } catch {
      setNotice({ kind: "image-action-failed", action: "cover" });
    } finally {
      setRecoveryBusy(false);
    }
  }

  async function removeImage(assetId: string) {
    if (!persistedItemId || busy) return;
    setRecoveryBusy(true);
    try {
      await deleteAdminStoreItemImage(persistedItemId, assetId);
      // The server hands the cover to another picture; re-read rather than guess.
      if (value.primaryPreviewAssetId === assetId) setValue((current) => ({ ...current, primaryPreviewAssetId: "" }));
      router.refresh();
    } catch {
      setNotice({ kind: "image-action-failed", action: "delete" });
    } finally {
      setRecoveryBusy(false);
    }
  }

  const publishActionLabel = mode === "create" ? "Thêm & xuất bản" : "Lưu & xuất bản";
  const currentActionLabel = busy ? (saveIntent.current === "publish" || publishing ? "Đang lưu & xuất bản…" : stageLabel(stage, mode)) : publishActionLabel;
  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <Link href="/admin/store" prefetch={false} className="text-sm font-semibold text-brand-700 hover:underline">Quay lại</Link>
        <div className="flex flex-wrap items-center justify-end gap-2"><Link href="/admin/store" prefetch={false} className="rounded-xl border border-canvas-300 px-4 py-2.5 text-sm font-semibold text-ink-700">Hủy</Link>{!archived ? <><button type="submit" form="admin-store-item-form" disabled={busy} onClick={() => { saveIntent.current = "publish"; }} className="inline-flex items-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:cursor-wait disabled:opacity-60">{busy && (saveIntent.current === "publish" || publishing) ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}{currentActionLabel}</button><button type="submit" form="admin-store-item-form" disabled={busy} onClick={() => { saveIntent.current = "draft"; }} className="rounded-xl border border-brand-200 bg-brand-50 px-4 py-2.5 text-sm font-semibold text-brand-700 hover:bg-brand-100 disabled:cursor-wait disabled:opacity-60">{busy && saveIntent.current === "draft" ? "Đang lưu…" : "Lưu nháp"}</button></> : null}</div>
      </div>
      {busy ? <p role="status" aria-live="polite" className="mb-5 flex items-center gap-2 rounded-xl border border-brand-200 bg-brand-50 px-4 py-3 text-sm font-semibold text-brand-800"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{saveIntent.current === "publish" || publishing ? "Đang lưu & xuất bản sản phẩm. Vui lòng không đóng trang…" : stageLabel(stage, mode)}</p> : null}
      {notice ? <Notice notice={notice} /> : null}
      <form id="admin-store-item-form" onSubmit={submitForm}>
        <AdminStoreItemForm mode={mode} value={value} categories={categories} item={item} media={media} fieldError={fieldError} disabled={busy || archived} imageActionBusy={recoveryBusy} onChange={setValue} onMediaChange={setMedia} onSetCover={(assetId) => void chooseCover(assetId)} onDeleteImage={(assetId) => void removeImage(assetId)} />
        {!archived ? <div className="mt-5 flex justify-end gap-2"><button type="submit" disabled={busy} onClick={() => { saveIntent.current = "draft"; }} className="rounded-xl border border-brand-200 bg-brand-50 px-5 py-3 text-sm font-semibold text-brand-700 hover:bg-brand-100 disabled:cursor-wait disabled:opacity-60">Lưu nháp</button><button type="submit" disabled={busy} onClick={() => { saveIntent.current = "publish"; }} className="inline-flex items-center gap-2 rounded-xl bg-brand-600 px-5 py-3 text-sm font-semibold text-white hover:bg-brand-700 disabled:cursor-wait disabled:opacity-60">{busy && (saveIntent.current === "publish" || publishing) ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}{busy && (saveIntent.current === "publish" || publishing) ? "Đang lưu & xuất bản…" : publishActionLabel}</button></div> : null}
      </form>
    </main>
  );
}

function Notice({ notice }: { notice: Exclude<AdminStoreInitialNotice, null> }): JSX.Element {
  if (notice.kind === "draft-saved") return <p role="status" className="mb-5 rounded-xl border border-jade-200 bg-jade-50 px-4 py-3 text-sm font-semibold text-jade-700">Đã lưu nháp sản phẩm. Bạn có thể tiếp tục chỉnh sửa hoặc bấm “Lưu &amp; xuất bản”.</p>;
  if (notice.kind === "published") return <p role="status" className="mb-5 rounded-xl border border-jade-200 bg-jade-50 px-4 py-3 text-sm font-semibold text-jade-700">Đã xuất bản sản phẩm lên Kho tiện ích.</p>;
  if (notice.kind === "image-action-failed") return <p role="alert" className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{notice.action === "cover" ? "Chưa đặt được ảnh đại diện. Hãy thử lại." : "Chưa xoá được ảnh. Hãy thử lại."}</p>;
  if (notice.kind === "publish-failed") return <p role="alert" className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">Đã lưu thông tin và tệp đính kèm, nhưng chưa xuất bản được. Tệp đã lưu nên bạn không cần chọn lại; hãy bấm “Lưu &amp; xuất bản” để thử lại.</p>;
  return <p role="alert" className="mb-5 rounded-xl border border-gold-200 bg-gold-50 px-4 py-3 text-sm font-semibold text-gold-800">Đã lưu nháp nhưng {stageCopy(notice.stage)} chưa hoàn tất. Tệp vẫn được giữ trong biểu mẫu để bạn thử lại, không cần chọn lại. {notice.code ? uploadFailureCopy(notice.code) : ""}</p>;
}

function completeInput(value: AdminStoreFormValue) {
  return toAdminStoreMutationInput(value);
}

function stageLabel(stage: AdminStoreSubmissionStage, mode: "create" | "edit"): string {
  if (stage === "saving") return mode === "create" ? "Đang lưu sản phẩm…" : "Đang lưu thay đổi…";
  if (stage === "uploading-image") return "Đang tải ảnh sản phẩm…";
  if (stage === "assigning-image") return "Đang lưu ảnh đại diện…";
  if (stage === "uploading-download") return "Đang tải tệp đính kèm…";
  return "Đang xử lý…";
}

function stageCopy(stage: "uploading-image" | "assigning-image" | "uploading-download"): string {
  return { "uploading-image": "tải ảnh", "assigning-image": "lưu ảnh", "uploading-download": "tải tệp đính kèm" }[stage];
}

function uploadFailureCopy(code: AdminStoreUploadFailureCode): string {
  return adminStoreUploadFailureMessage(code);
}
