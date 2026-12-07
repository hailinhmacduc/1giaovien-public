"use client";

import { createBrowserSupabase } from "../../../lib/supabase/client.js";
import type { StoreAssetKind, StoreFinalizeUploadDto, StoreFinalizeVersionInput, StoreUploadSessionDto } from "../../../lib/store/types.js";

type UploadFetcher = typeof fetch;
type SignedFileUploader = (session: StoreUploadSessionDto, file: File) => Promise<void>;

export type AdminStoreUploadFailureCode =
  | "STORE_INVALID_INPUT"
  | "STORE_UPLOAD_INVALID"
  | "STORE_INTERNAL_ERROR";

const UPLOAD_FAILURE_MESSAGES: Record<AdminStoreUploadFailureCode, string> = {
  STORE_INVALID_INPUT: "Thông tin tệp chưa hợp lệ. Hãy kiểm tra tên và dung lượng tệp rồi thử lại.",
  STORE_UPLOAD_INVALID: "Không thể kiểm tra hoặc lưu tệp này. Hãy thử lại; tệp đã chọn vẫn được giữ trong biểu mẫu.",
  STORE_INTERNAL_ERROR: "Máy chủ chưa thể hoàn tất việc lưu tệp. Hãy thử lại sau.",
};

export function adminStoreUploadFailureMessage(code: AdminStoreUploadFailureCode): string {
  return UPLOAD_FAILURE_MESSAGES[code];
}

export class AdminStoreUploadError extends Error {
  readonly code: AdminStoreUploadFailureCode | null;

  constructor(code: AdminStoreUploadFailureCode | null = null, message?: string) {
    super(message ?? (code ? adminStoreUploadFailureMessage(code) : "Không thể tải tệp lên. Hãy thử lại."));
    this.name = "AdminStoreUploadError";
    this.code = code;
  }
}

export async function uploadAdminStoreAsset(input: {
  itemId: string | null;
  assetKind: StoreAssetKind;
  file: File;
  version: StoreFinalizeVersionInput | null;
  fetcher?: UploadFetcher;
  uploadSignedFile?: SignedFileUploader;
}): Promise<StoreFinalizeUploadDto> {
  const fetcher = input.fetcher ?? fetch;
  const uploadResponse = await safeFetch(fetcher, "/api/admin/store/uploads", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ itemId: input.itemId, assetKind: input.assetKind, filename: input.file.name, mimeType: input.file.type || "application/octet-stream", byteSize: input.file.size }),
  });
  const session = parseSession(await safeJson(uploadResponse));
  try {
    await (input.uploadSignedFile ?? defaultUploadSignedFile)(session, input.file);
  } catch {
    throw new AdminStoreUploadError();
  }
  const finalizeResponse = await safeFetch(fetcher, `/api/admin/store/uploads/${session.uploadId}/finalize`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ version: input.version }),
  });
  return parseFinalizedAsset(await safeJson(finalizeResponse));
}

async function defaultUploadSignedFile(session: StoreUploadSessionDto, file: File): Promise<void> {
  const result = await createBrowserSupabase().storage.from(session.bucket).uploadToSignedUrl(session.path, session.token, file);
  if (result.error) throw new AdminStoreUploadError();
}

async function safeFetch(fetcher: UploadFetcher, url: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetcher(url, init);
  } catch {
    throw new AdminStoreUploadError();
  }
  if (!response.ok) throw await uploadResponseError(response);
  return response;
}

async function uploadResponseError(response: Response): Promise<AdminStoreUploadError> {
  let payload: unknown = null;
  try {
    payload = await response.clone().json();
  } catch {
    // Keep the generic message when the API did not return JSON.
  }
  const error = isRecord(payload) && isRecord(payload.error) ? payload.error : null;
  const code = isUploadFailureCode(error?.code) ? error.code : null;
  return new AdminStoreUploadError(code, code ? adminStoreUploadFailureMessage(code) : undefined);
}

async function safeJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new AdminStoreUploadError();
  }
}

function parseSession(payload: unknown): StoreUploadSessionDto {
  const upload = object(payload)?.upload;
  if (!isRecord(upload) || !isNonemptyString(upload.uploadId) || upload.bucket !== "store-private-downloads" || !isNonemptyString(upload.path) || !isNonemptyString(upload.token) || !isIsoTimestamp(upload.expiresAt)) throw new AdminStoreUploadError();
  return { uploadId: upload.uploadId, bucket: upload.bucket, path: upload.path, token: upload.token, expiresAt: upload.expiresAt };
}

function parseFinalizedAsset(payload: unknown): StoreFinalizeUploadDto {
  const asset = object(payload)?.asset;
  if (!isRecord(asset) || !isNonemptyString(asset.assetId) || !isNullableString(asset.versionId) || !isNullableString(asset.previewUrl) || !isSha256(asset.sha256)) throw new AdminStoreUploadError();
  return { assetId: asset.assetId, versionId: asset.versionId, previewUrl: asset.previewUrl, sha256: asset.sha256 };
}

function object(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isNonemptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isSha256(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/iu.test(value);
}

function isIsoTimestamp(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

function isUploadFailureCode(value: unknown): value is AdminStoreUploadFailureCode {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(UPLOAD_FAILURE_MESSAGES, value);
}
