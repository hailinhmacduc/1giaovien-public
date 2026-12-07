"use client";

import { useCallback, useRef, useState } from "react";
import type { StoreAdminItemMutationInput, StoreFinalizeVersionInput, StoreUploadSessionDto } from "../../../lib/store/types.js";
import type { AdminStoreFieldError, AdminStoreFormValue, AdminStorePendingMedia } from "./admin-store-form-model.js";
import { toAdminStoreMutationInput, validateAdminStoreDownloadFile, validateAdminStoreForm, validateAdminStoreImages } from "./admin-store-form-model.js";
import { AdminStoreUploadError, uploadAdminStoreAsset, type AdminStoreUploadFailureCode } from "./admin-store-upload.js";

export type AdminStoreSubmissionStage = "idle" | "saving" | "uploading-image" | "assigning-image" | "uploading-download";

export type AdminStoreSubmissionOutcome =
  | { kind: "success"; itemId: string; versionId: string | null; primaryPreviewAssetId: string | null; uploadedImageCount: number }
  | { kind: "partial"; itemId: string; failedStage: Exclude<AdminStoreSubmissionStage, "idle" | "saving">; primaryPreviewAssetId: string | null; uploadedImageCount: number; errorCode?: AdminStoreUploadFailureCode };

type SubmitInput = {
  mode: "create" | "edit";
  itemId?: string;
  input: StoreAdminItemMutationInput;
  media: AdminStorePendingMedia;
  fetcher?: typeof fetch;
  uploadSignedFile?: (session: StoreUploadSessionDto, file: File) => Promise<void>;
  onStage?: (stage: AdminStoreSubmissionStage) => void;
};

export class AdminStoreSubmissionError extends Error {
  constructor() {
    super("Không thể lưu sản phẩm.");
  }
}

// The data model keeps an immutable internal revision for every attachment.
// It is deliberately not an Admin-facing "product version": staff only upload
// one ordinary file and publish the product.
const ATTACHMENT_DESCRIPTOR: StoreFinalizeVersionInput = {
  versionLabel: "Tệp đính kèm",
  releaseNotes: null,
  offlineSupported: null,
  requiresInternet: false,
  recommendedBrowser: null,
  allowedConnectOrigins: [],
};

export async function submitAdminStoreItem({ mode, itemId, input, media, fetcher = fetch, uploadSignedFile, onStage }: SubmitInput): Promise<AdminStoreSubmissionOutcome> {
  onStage?.("saving");
  const createdItemId = mode === "create" ? (await createDraft(input, fetcher)).id : undefined;
  if (mode === "edit" && !isNonemptyString(itemId)) throw new AdminStoreSubmissionError();
  const resolvedItemId = createdItemId ?? itemId!;
  if (mode === "edit") await updateDraft(resolvedItemId, input, fetcher);
  let snapshot = input;
  let versionId: string | null = null;

  // Pictures go up in the order the manager put them in the grid. A product
  // without a cover yet adopts its first picture as the cover; otherwise the
  // cover only ever changes when someone picks one in the grid.
  let uploadedImageCount = 0;
  for (const image of media.galleryImages) {
    const becomesCover = snapshot.primaryPreviewAssetId === null;
    let failedStage: "uploading-image" | "assigning-image" = "uploading-image";
    try {
      onStage?.("uploading-image");
      const finalized = await uploadAdminStoreAsset({
        itemId: resolvedItemId,
        assetKind: becomesCover ? "PRIMARY_PREVIEW" : "GALLERY",
        file: image,
        version: null,
        fetcher,
        uploadSignedFile,
      });
      uploadedImageCount += 1;
      if (becomesCover) {
        onStage?.("assigning-image");
        failedStage = "assigning-image";
        snapshot = { ...snapshot, primaryPreviewAssetId: finalized.assetId };
        await updateDraft(resolvedItemId, snapshot, fetcher);
      }
    } catch (error) {
      return partialUploadOutcome(resolvedItemId, failedStage, snapshot.primaryPreviewAssetId, uploadedImageCount, error);
    }
  }

  if (media.downloadFile) {
    try {
      onStage?.("uploading-download");
      const finalized = await uploadAdminStoreAsset({ itemId: resolvedItemId, assetKind: "DOWNLOAD", file: media.downloadFile, version: ATTACHMENT_DESCRIPTOR, fetcher, uploadSignedFile });
      versionId = finalized.versionId;
    } catch (error) {
      return partialUploadOutcome(resolvedItemId, "uploading-download", snapshot.primaryPreviewAssetId, uploadedImageCount, error);
    }
  }

  onStage?.("idle");
  return { kind: "success", itemId: resolvedItemId, versionId, primaryPreviewAssetId: snapshot.primaryPreviewAssetId, uploadedImageCount };
}

function partialUploadOutcome(
  itemId: string,
  failedStage: Exclude<AdminStoreSubmissionStage, "idle" | "saving">,
  primaryPreviewAssetId: string | null,
  uploadedImageCount: number,
  error: unknown,
): AdminStoreSubmissionOutcome {
  const outcome: Extract<AdminStoreSubmissionOutcome, { kind: "partial" }> = { kind: "partial", itemId, failedStage, primaryPreviewAssetId, uploadedImageCount };
  if (error instanceof AdminStoreUploadError && error.code) outcome.errorCode = error.code;
  return outcome;
}

export function useAdminStoreItemSubmission() {
  const [stage, setStage] = useState<AdminStoreSubmissionStage>("idle");
  const [fieldError, setFieldError] = useState<AdminStoreFieldError | null>(null);
  const submitting = useRef(false);

  const submit = useCallback(async ({ mode, itemId, value, media }: { mode: "create" | "edit"; itemId?: string; value: AdminStoreFormValue; media: AdminStorePendingMedia }): Promise<AdminStoreSubmissionOutcome | null> => {
    if (submitting.current) return null;
    const invalid = validateAdminStoreForm(value);
    if (invalid) {
      setFieldError(invalid);
      return null;
    }
    if (media.downloadFile) {
      const invalidFile = validateAdminStoreDownloadFile(value.itemType, media.downloadFile);
      if (invalidFile) {
        setFieldError(invalidFile);
        return null;
      }
    }
    const invalidImages = validateAdminStoreImages(media.galleryImages, 0);
    if (invalidImages) {
      setFieldError(invalidImages);
      return null;
    }
    const input = toAdminStoreMutationInput(value);
    if (!input) {
      setFieldError({ field: "priceAmount", message: "Giá phải là số nguyên VND từ 0 đến 1.000.000.000." });
      return null;
    }
    submitting.current = true;
    setFieldError(null);
    try {
      return await submitAdminStoreItem({ mode, itemId, input, media, onStage: setStage });
    } catch {
      setFieldError({ field: "title", message: "Không thể lưu sản phẩm. Hãy thử lại." });
      return null;
    } finally {
      submitting.current = false;
      setStage("idle");
    }
  }, []);

  return { stage, fieldError, submit };
}

export async function assignAdminStorePrimaryPreviewAsset(itemId: string, input: StoreAdminItemMutationInput, assetId: string, fetcher: typeof fetch = fetch): Promise<void> {
  if (!isNonemptyString(itemId) || !isNonemptyString(assetId)) throw new AdminStoreSubmissionError();
  await updateDraft(itemId, { ...input, primaryPreviewAssetId: assetId }, fetcher);
}

/** Choose which picture represents the product everywhere in the Store. */
export async function setAdminStoreItemCover(itemId: string, assetId: string, fetcher: typeof fetch = fetch): Promise<void> {
  if (!isNonemptyString(itemId) || !isNonemptyString(assetId)) throw new AdminStoreSubmissionError();
  await request(fetcher, `/api/admin/store/items/${itemId}/images/${assetId}`, { method: "PATCH" });
}

export async function deleteAdminStoreItemImage(itemId: string, assetId: string, fetcher: typeof fetch = fetch): Promise<void> {
  if (!isNonemptyString(itemId) || !isNonemptyString(assetId)) throw new AdminStoreSubmissionError();
  await request(fetcher, `/api/admin/store/items/${itemId}/images/${assetId}`, { method: "DELETE" });
}

export async function publishAdminStoreItem(itemId: string, _itemType: StoreAdminItemMutationInput["itemType"], versionId: string | null, fetcher: typeof fetch = fetch): Promise<void> {
  if (!isNonemptyString(itemId)) throw new AdminStoreSubmissionError();
  await request(fetcher, `/api/admin/store/items/${itemId}/publish`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ versionId }),
  });
}

async function createDraft(input: StoreAdminItemMutationInput, fetcher: typeof fetch): Promise<{ id: string }> {
  const response = await request(fetcher, "/api/admin/store/items", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
  const payload = await json(response);
  const item = record(payload)?.item;
  if (!isRecord(item) || typeof item.id !== "string" || !item.id) throw new AdminStoreSubmissionError();
  return { id: item.id };
}

async function updateDraft(itemId: string, input: StoreAdminItemMutationInput, fetcher: typeof fetch): Promise<void> {
  await request(fetcher, `/api/admin/store/items/${itemId}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
}

async function request(fetcher: typeof fetch, url: string, init: RequestInit): Promise<Response> {
  try {
    const response = await fetcher(url, init);
    if (!response.ok) throw new AdminStoreSubmissionError();
    return response;
  } catch (error) {
    if (error instanceof AdminStoreSubmissionError) throw error;
    throw new AdminStoreSubmissionError();
  }
}

async function json(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new AdminStoreSubmissionError();
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isNonemptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}
