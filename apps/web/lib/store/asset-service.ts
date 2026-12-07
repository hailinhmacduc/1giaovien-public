import { Buffer } from "node:buffer";
import { invalidateAdminReads } from "../admin/admin-read-cache.js";
import { createHash, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { StoreError, toStoreError } from "./errors.js";
import type {
  StoreAssetKind,
  StoreFinalizeUploadDto,
  StoreFinalizeUploadInput,
  StoreFinalizeVersionInput,
  StoreUploadInput,
  StoreUploadSessionDto,
} from "./types.js";
import { isStoreStorageBaseUrl, storePublicObjectUrl } from "./urls.js";
const STORE_PREVIEW_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
const STORE_DEMO_MIME_TYPES = [
  "text/html", "text/css", "text/javascript", "application/javascript", "application/json", "text/plain",
  "image/jpeg", "image/png", "image/gif", "image/webp", "image/avif", "image/svg+xml",
  "font/woff", "font/woff2", "audio/mpeg", "video/mp4", "video/webm", "application/ogg",
] as const;

type StoreBucketDefinition = {
  id: string;
  public: boolean;
  fileSizeLimit: number;
  allowedMimeTypes: readonly string[] | null;
};

export const STORE_BUCKETS: readonly StoreBucketDefinition[] = [
  { id: "store-public-previews", public: true, fileSizeLimit: 10 * 1024 * 1024, allowedMimeTypes: STORE_PREVIEW_MIME_TYPES },
  // Store attachments are ordinary downloads. Their MIME type is not a product
  // gate; private storage and signed download URLs keep untrusted files inert.
  { id: "store-private-downloads", public: false, fileSizeLimit: 50 * 1024 * 1024, allowedMimeTypes: null },
  { id: "store-demo-bundles", public: true, fileSizeLimit: 50 * 1024 * 1024, allowedMimeTypes: STORE_DEMO_MIME_TYPES },
] as const;

const PRIVATE_BUCKET = "store-private-downloads";
const PREVIEW_BUCKET = "store-public-previews";
const PLACEHOLDER_SHA256 = "0".repeat(64);
const SIGNED_UPLOAD_TTL_MS = 2 * 60 * 60 * 1000;
const PREVIEW_INPUT_LIMIT = 10 * 1024 * 1024;
const PREVIEW_PIXEL_LIMIT = 40_000_000;
const CLEANUP_ATTEMPTS = 3;
const PREVIEW_KINDS = new Set<StoreAssetKind>(["PRIMARY_PREVIEW", "GALLERY", "BANNER_DESKTOP", "BANNER_MOBILE"]);
const BANNER_KINDS = new Set<StoreAssetKind>(["BANNER_DESKTOP", "BANNER_MOBILE"]);
const IMAGE_MIME_BY_EXTENSION = new Map([
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".png", "image/png"],
  [".webp", "image/webp"],
]);

type StoreRow = Record<string, unknown>;
type CreatedObject = { bucket: string; path: string };

export async function ensureStoreBuckets(service: SupabaseClient): Promise<void> {
  for (const expected of STORE_BUCKETS) {
    const existing = await service.storage.getBucket(expected.id);
    if (existing.data) {
      assertBucketConfiguration(existing.data as unknown as StoreRow, expected);
      continue;
    }
    if (existing.error && !isNotFound(existing.error)) throw new StoreError("STORE_INTERNAL_ERROR");

    const created = await service.storage.createBucket(expected.id, {
      public: expected.public,
      fileSizeLimit: expected.fileSizeLimit,
      ...(expected.allowedMimeTypes === null ? {} : { allowedMimeTypes: [...expected.allowedMimeTypes] }),
    });
    if (!created.error) continue;
    if (!/already exists/iu.test(created.error.message)) throw new StoreError("STORE_INTERNAL_ERROR");
    const raced = await service.storage.getBucket(expected.id);
    if (raced.error || !raced.data) throw new StoreError("STORE_INTERNAL_ERROR");
    assertBucketConfiguration(raced.data as unknown as StoreRow, expected);
  }
}

export async function createStoreUploadSession(
  service: SupabaseClient,
  actorUserId: string,
  input: StoreUploadInput,
): Promise<StoreUploadSessionDto> {
  if (!isUuid(actorUserId)) throw new StoreError("STORE_FORBIDDEN");
  if (input.assetKind === "DEMO_SOURCE") throw new StoreError("STORE_UPLOAD_INVALID");
  const item = input.itemId === null ? null : await requireOwnedItem(service, input.itemId, actorUserId);
  validateUploadType(input, item);
  await ensureStoreBuckets(service);

  const uploadId = randomUUID();
  const safeFilename = storageSafeFilename(input.filename);
  const path = `_staging/${uploadId}/${safeFilename}`;
  const inserted = await service.from("store_assets").insert({
    id: uploadId,
    item_id: input.itemId,
    version_id: null,
    asset_kind: input.assetKind,
    bucket: PRIVATE_BUCKET,
    object_path: path,
    original_filename: input.filename,
    mime_type: input.mimeType,
    byte_size: input.byteSize,
    sha256: PLACEHOLDER_SHA256,
    validation_state: "STAGING",
    validation_report: { code: "UPLOAD_PENDING" },
    created_by: actorUserId,
  });
  if (inserted.error) throw new StoreError("STORE_INTERNAL_ERROR");

  const signed = await service.storage.from(PRIVATE_BUCKET).createSignedUploadUrl(path, { upsert: false });
  if (signed.error || !signed.data?.token) {
    await service.from("store_assets")
      .update({ validation_state: "REJECTED", validation_report: { code: "UPLOAD_URL_FAILED" } })
      .eq("id", uploadId)
      .eq("created_by", actorUserId)
      .eq("validation_state", "STAGING");
    throw new StoreError("STORE_INTERNAL_ERROR");
  }

  return {
    uploadId,
    bucket: PRIVATE_BUCKET,
    path,
    token: signed.data.token,
    expiresAt: new Date(Date.now() + SIGNED_UPLOAD_TTL_MS).toISOString(),
  };
}

/**
 * The Images grid in Admin owns two operations the upload pipeline does not:
 * choosing which picture represents the product, and removing one. Both work on
 * the same public preview rows, so they live next to the code that created them.
 */
const ITEM_IMAGE_KINDS = new Set<StoreAssetKind>(["PRIMARY_PREVIEW", "GALLERY"]);

export async function setStoreItemCoverImage(service: SupabaseClient, itemId: string, assetId: string): Promise<void> {
  if (!isUuid(itemId) || !isUuid(assetId)) throw new StoreError("STORE_INVALID_INPUT");
  const asset = await requireItemImage(service, itemId, assetId);
  const item = await requireImageItem(service, itemId);
  const currentCoverId = typeof item.primary_preview_asset_id === "string" ? item.primary_preview_asset_id : null;
  if (currentCoverId === assetId && asset.asset_kind === "PRIMARY_PREVIEW") return;

  // Publishing validates the cover by asset kind, so exactly one row may hold it.
  if (currentCoverId && currentCoverId !== assetId) await demoteCover(service, itemId, currentCoverId);
  await writeAssetKind(service, itemId, assetId, "PRIMARY_PREVIEW");
  await writeCoverId(service, itemId, assetId);
  invalidateAdminReads("store");
}

export async function deleteStoreItemImage(service: SupabaseClient, itemId: string, assetId: string): Promise<void> {
  if (!isUuid(itemId) || !isUuid(assetId)) throw new StoreError("STORE_INVALID_INPUT");
  const asset = await requireItemImage(service, itemId, assetId);
  const item = await requireImageItem(service, itemId);

  // Remove the served object first: a failure here changes nothing, and a retry
  // after a partial success still succeeds because absence counts as removed.
  await removeExactObject(service, String(asset.bucket), String(asset.object_path));
  const deleted = await service.from("store_assets").delete().eq("id", assetId).eq("item_id", itemId).select("id").maybeSingle();
  if (deleted.error || !deleted.data) throw new StoreError("STORE_INTERNAL_ERROR");

  if (item.primary_preview_asset_id === assetId) {
    const successor = await newestItemImage(service, itemId);
    if (successor) await writeAssetKind(service, itemId, String(successor.id), "PRIMARY_PREVIEW");
    await writeCoverId(service, itemId, successor ? String(successor.id) : null);
  }
  invalidateAdminReads("store");
}

async function requireItemImage(service: SupabaseClient, itemId: string, assetId: string): Promise<StoreRow> {
  const asset = await service.from("store_assets")
    .select("id, item_id, asset_kind, bucket, object_path, validation_state")
    .eq("id", assetId)
    .eq("item_id", itemId)
    .maybeSingle();
  if (asset.error) throw new StoreError("STORE_INTERNAL_ERROR");
  const row = asset.data as unknown as StoreRow | null;
  if (!row || !ITEM_IMAGE_KINDS.has(row.asset_kind as StoreAssetKind) || row.bucket !== PREVIEW_BUCKET || row.validation_state !== "VALID") {
    throw new StoreError("STORE_UPLOAD_NOT_FOUND");
  }
  return row;
}

async function requireImageItem(service: SupabaseClient, itemId: string): Promise<StoreRow> {
  const item = await service.from("store_items").select("id, primary_preview_asset_id, lifecycle_state").eq("id", itemId).maybeSingle();
  if (item.error) throw new StoreError("STORE_INTERNAL_ERROR");
  const row = item.data as unknown as StoreRow | null;
  if (!row || row.lifecycle_state === "ARCHIVED") throw new StoreError("STORE_ITEM_NOT_FOUND");
  return row;
}

async function newestItemImage(service: SupabaseClient, itemId: string): Promise<StoreRow | null> {
  const assets = await service.from("store_assets").select("id, asset_kind, validation_state, created_at").eq("item_id", itemId);
  if (assets.error) throw new StoreError("STORE_INTERNAL_ERROR");
  const rows = ((assets.data ?? []) as unknown as StoreRow[])
    .filter((row) => ITEM_IMAGE_KINDS.has(row.asset_kind as StoreAssetKind) && row.validation_state === "VALID")
    .sort((left, right) => String(right.created_at ?? "").localeCompare(String(left.created_at ?? "")));
  return rows[0] ?? null;
}

async function demoteCover(service: SupabaseClient, itemId: string, assetId: string): Promise<void> {
  const demoted = await service.from("store_assets")
    .update({ asset_kind: "GALLERY" })
    .eq("id", assetId)
    .eq("item_id", itemId)
    .eq("asset_kind", "PRIMARY_PREVIEW")
    .select("id")
    .maybeSingle();
  if (demoted.error) throw new StoreError("STORE_INTERNAL_ERROR");
}

async function writeAssetKind(service: SupabaseClient, itemId: string, assetId: string, kind: StoreAssetKind): Promise<void> {
  const updated = await service.from("store_assets").update({ asset_kind: kind }).eq("id", assetId).eq("item_id", itemId).select("id").maybeSingle();
  if (updated.error || !updated.data) throw new StoreError("STORE_INTERNAL_ERROR");
}

async function writeCoverId(service: SupabaseClient, itemId: string, assetId: string | null): Promise<void> {
  const updated = await service.from("store_items").update({ primary_preview_asset_id: assetId }).eq("id", itemId).select("id").maybeSingle();
  if (updated.error || !updated.data) throw new StoreError("STORE_INTERNAL_ERROR");
}

export async function finalizeStoreUpload(
  service: SupabaseClient,
  uploadId: string,
  actorUserId: string,
  input: StoreFinalizeUploadInput,
): Promise<StoreFinalizeUploadDto> {
  if (!isUuid(uploadId) || !isUuid(actorUserId)) throw new StoreError("STORE_UPLOAD_NOT_FOUND");
  const session = await claimUploadSession(service, uploadId, actorUserId);
  const createdObjects: CreatedObject[] = [];
  let createdVersionId: string | null = null;

  try {
    assertStagingSession(session, uploadId);
    const assetKind = session.asset_kind as StoreAssetKind;
    if (assetKind === "DEMO_SOURCE") throw new StoreError("STORE_UPLOAD_INVALID");
    const item = typeof session.item_id === "string"
      ? await requireOwnedItem(service, session.item_id, actorUserId)
      : null;
    validateFinalizeShape(session, input, item);

    const source = await downloadExactStagingObject(service, session);
    const sourceSha256 = sha256(source);

    if (PREVIEW_KINDS.has(assetKind)) {
      const baseUrl = publicBaseUrl(service);
      const finalized = await finalizePreview(service, session, source, sourceSha256, createdObjects);
      await persistFinalAsset(service, uploadId, actorUserId, finalized.row);
      await removeExactObject(service, PRIVATE_BUCKET, String(session.object_path));
      return {
        assetId: uploadId,
        versionId: null,
        previewUrl: storePublicObjectUrl(baseUrl, PREVIEW_BUCKET, finalized.path),
        sha256: finalized.sha256,
      };
    }

    if (assetKind !== "DOWNLOAD" || !item || !input.version) throw new StoreError("STORE_UPLOAD_INVALID");
    const versionId = randomUUID();
    const version = attachmentDescriptor(input.version);

    const versionNumber = await insertDraftVersion(service, {
      id: versionId,
      itemId: String(session.item_id),
      assetId: uploadId,
      actorUserId,
      descriptor: version,
      fileFormat: fileFormat(String(session.original_filename)),
      miniApp: false,
    });
    void versionNumber;
    createdVersionId = versionId;

    const finalFilename = storageSafeFilename(String(session.original_filename));
    const finalSourcePath = `${String(session.item_id)}/${versionId}/${sourceSha256}-${finalFilename}`;
    await uploadImmutable(service, PRIVATE_BUCKET, finalSourcePath, source, String(session.mime_type), createdObjects);

    await persistFinalAsset(service, uploadId, actorUserId, {
      item_id: session.item_id,
      version_id: versionId,
      bucket: PRIVATE_BUCKET,
      object_path: finalSourcePath,
      mime_type: session.mime_type,
      byte_size: source.byteLength,
      sha256: sourceSha256,
      validation_state: "VALID",
      validation_report: {
        code: "VALID",
        sourceSha256,
      },
    });
    await removeExactObject(service, PRIVATE_BUCKET, String(session.object_path));
    return { assetId: uploadId, versionId, previewUrl: null, sha256: sourceSha256 };
  } catch (error) {
    const resolved = toStoreError(error);
    const derivativesClean = await cleanupCreatedObjects(service, createdObjects);
    const rejected = resolved.status >= 400 && resolved.status < 500;
    const rejectedSourceClean = rejected
      ? await removeAndConfirmExactObject(service, PRIVATE_BUCKET, String(session.object_path))
      : true;
    const cleanupPending = !derivativesClean || !rejectedSourceClean;
    const retainedVersionId = cleanupPending ? createdVersionId : null;
    const failedAsset = await service.from("store_assets").update({
      item_id: session.item_id,
      version_id: retainedVersionId,
      bucket: PRIVATE_BUCKET,
      object_path: session.object_path,
      original_filename: session.original_filename,
      mime_type: session.mime_type,
      byte_size: session.byte_size,
      sha256: PLACEHOLDER_SHA256,
      validation_state: rejected ? "REJECTED" : "QUARANTINED",
      validation_report: {
        code: resolved.code,
        ...(cleanupPending ? {
          cleanupPending: true,
          cleanupAssetId: uploadId,
          ...(typeof session.item_id === "string" ? { cleanupItemId: session.item_id } : {}),
          ...(createdVersionId ? { cleanupVersionId: createdVersionId } : {}),
        } : {}),
      },
    }).eq("id", uploadId).eq("created_by", actorUserId).select("id").maybeSingle();
    if (failedAsset.error || !failedAsset.data) throw new StoreError("STORE_INTERNAL_ERROR");
    if (createdVersionId && !retainedVersionId) {
      const deletedVersion = await service.from("store_item_versions")
        .delete()
        .eq("id", createdVersionId)
        .eq("created_by", actorUserId);
      if (deletedVersion.error) throw new StoreError("STORE_INTERNAL_ERROR");
    }
    throw resolved;
  } finally {
    invalidateAdminReads("store");
  }
}

async function claimUploadSession(service: SupabaseClient, uploadId: string, actorUserId: string): Promise<StoreRow> {
  const claimed = await service.from("store_assets")
    .update({ validation_state: "QUARANTINED", validation_report: { code: "FINALIZING" } })
    .eq("id", uploadId)
    .eq("created_by", actorUserId)
    .eq("validation_state", "STAGING")
    .select("id, item_id, version_id, asset_kind, bucket, object_path, original_filename, mime_type, byte_size, sha256, validation_state, created_by")
    .maybeSingle();
  if (claimed.error) throw new StoreError("STORE_INTERNAL_ERROR");
  if (claimed.data) return claimed.data as unknown as StoreRow;

  const existing = await service.from("store_assets").select("id").eq("id", uploadId).eq("created_by", actorUserId).maybeSingle();
  if (existing.error) throw new StoreError("STORE_INTERNAL_ERROR");
  throw new StoreError(existing.data ? "STORE_UPLOAD_INVALID" : "STORE_UPLOAD_NOT_FOUND");
}

function assertStagingSession(session: StoreRow, uploadId: string): void {
  const objectPath = String(session.object_path ?? "");
  if (
    session.id !== uploadId
    || session.validation_state !== "QUARANTINED"
    || session.bucket !== PRIVATE_BUCKET
    || session.version_id !== null
    || session.sha256 !== PLACEHOLDER_SHA256
    || !objectPath.startsWith(`_staging/${uploadId}/`)
    || objectPath.slice(`_staging/${uploadId}/`.length).includes("/")
  ) {
    throw new StoreError("STORE_UPLOAD_INVALID");
  }
}

async function downloadExactStagingObject(service: SupabaseClient, session: StoreRow): Promise<Uint8Array> {
  const downloaded = await service.storage.from(PRIVATE_BUCKET).download(String(session.object_path));
  if (downloaded.error || !downloaded.data) throw new StoreError("STORE_UPLOAD_INVALID");
  const bytes = new Uint8Array(await downloaded.data.arrayBuffer());
  const expectedBytes = Number(session.byte_size);
  if (!Number.isSafeInteger(expectedBytes) || expectedBytes <= 0 || expectedBytes !== bytes.byteLength) {
    throw new StoreError("STORE_UPLOAD_INVALID");
  }
  // The served content type is deliberately not compared with the declared one.
  // Supabase Storage rewrites what it serves — an uploaded text/html attachment
  // comes back as text/plain, and several types gain a charset parameter — so
  // that comparison rejected ordinary attachments instead of detecting tampering.
  // The staging path is a single-use per-upload UUID and the byte length above is
  // exact, which is what actually binds these bytes to this upload session; the
  // sha256 that identifies the stored object is taken from these bytes.
  return bytes;
}

async function finalizePreview(
  service: SupabaseClient,
  session: StoreRow,
  source: Uint8Array,
  sourceSha256: string,
  createdObjects: CreatedObject[],
): Promise<{ path: string; sha256: string; row: StoreRow }> {
  if (source.byteLength > PREVIEW_INPUT_LIMIT) throw new StoreError("STORE_UPLOAD_INVALID");
  let metadata: sharp.Metadata;
  let webp: Buffer;
  try {
    const pipeline = sharp(source, { failOn: "error", limitInputPixels: PREVIEW_PIXEL_LIMIT });
    metadata = await pipeline.metadata();
    webp = await pipeline.rotate().webp({ quality: 84 }).toBuffer();
  } catch {
    throw new StoreError("STORE_UPLOAD_INVALID");
  }
  const actualMime = metadata.format === "jpeg" ? "image/jpeg" : metadata.format === "png" ? "image/png" : metadata.format === "webp" ? "image/webp" : null;
  if (!actualMime || actualMime !== session.mime_type || webp.byteLength > PREVIEW_INPUT_LIMIT) throw new StoreError("STORE_UPLOAD_INVALID");
  const finalSha256 = sha256(webp);
  const prefix = session.item_id === null ? `banners/${String(session.id)}` : `${String(session.item_id)}/${String(session.id)}`;
  const path = `${prefix}/${finalSha256}.webp`;
  await uploadImmutable(service, PREVIEW_BUCKET, path, webp, "image/webp", createdObjects);
  return {
    path,
    sha256: finalSha256,
    row: {
      item_id: session.item_id,
      version_id: null,
      bucket: PREVIEW_BUCKET,
      object_path: path,
      mime_type: "image/webp",
      byte_size: webp.byteLength,
      sha256: finalSha256,
      validation_state: "VALID",
      validation_report: { code: "VALID", sourceSha256, normalizedFormat: "webp" },
    },
  };
}

async function insertDraftVersion(service: SupabaseClient, input: {
  id: string;
  itemId: string;
  assetId: string;
  actorUserId: string;
  descriptor: StoreFinalizeVersionInput;
  fileFormat: string;
  miniApp: boolean;
}): Promise<number> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const current = await service.from("store_item_versions")
      .select("version_number")
      .eq("item_id", input.itemId)
      .order("version_number", { ascending: false })
      .limit(1);
    if (current.error) throw new StoreError("STORE_INTERNAL_ERROR");
    const rows = (current.data ?? []) as unknown as StoreRow[];
    const versionNumber = rows.length === 0 ? 1 : Number(rows[0]?.version_number) + 1;
    if (!Number.isSafeInteger(versionNumber) || versionNumber <= 0) throw new StoreError("STORE_INTERNAL_ERROR");
    const inserted = await service.from("store_item_versions").insert({
      id: input.id,
      item_id: input.itemId,
      version_label: input.descriptor.versionLabel,
      version_number: versionNumber,
      status: "DRAFT",
      release_notes: input.descriptor.releaseNotes,
      entrypoint: input.miniApp ? "index.html" : null,
      file_format: input.fileFormat,
      offline_supported: input.descriptor.offlineSupported,
      requires_internet: input.descriptor.requiresInternet,
      recommended_browser: input.descriptor.recommendedBrowser,
      compatibility: { allowed_connect_origins: input.descriptor.allowedConnectOrigins },
      download_asset_id: input.assetId,
      demo_prefix: input.miniApp ? `${input.itemId}/${input.id}/` : null,
      created_by: input.actorUserId,
    });
    if (!inserted.error) return versionNumber;
    if (!isUniqueViolation(inserted.error) || attempt === 2) throw new StoreError("STORE_INTERNAL_ERROR");
  }
  throw new StoreError("STORE_INTERNAL_ERROR");
}

function attachmentDescriptor(input: StoreFinalizeVersionInput): StoreFinalizeVersionInput {
  // The database keeps a revision record to bind the immutable private object,
  // but this is no longer a Mini App release or executable demo contract.
  return {
    versionLabel: input.versionLabel,
    releaseNotes: null,
    offlineSupported: null,
    requiresInternet: false,
    recommendedBrowser: null,
    allowedConnectOrigins: [],
  };
}

function validateFinalizeShape(session: StoreRow, input: StoreFinalizeUploadInput, item: StoreRow | null): void {
  const assetKind = session.asset_kind as StoreAssetKind;
  validateUploadType({
    itemId: typeof session.item_id === "string" ? session.item_id : null,
    assetKind,
    filename: String(session.original_filename),
    mimeType: String(session.mime_type),
    byteSize: Number(session.byte_size),
  }, item);
  if (PREVIEW_KINDS.has(assetKind)) {
    if (input.version !== null) throw new StoreError("STORE_UPLOAD_INVALID");
    return;
  }
  if (assetKind !== "DOWNLOAD" || input.version === null || item === null) {
    throw new StoreError("STORE_UPLOAD_INVALID");
  }
}

async function requireOwnedItem(service: SupabaseClient, itemId: string, actorUserId: string): Promise<StoreRow> {
  const item = await service.from("store_items")
    .select("id, item_type, lifecycle_state, created_by")
    .eq("id", itemId)
    .eq("created_by", actorUserId)
    .maybeSingle();
  if (item.error) throw new StoreError("STORE_INTERNAL_ERROR");
  if (!item.data || (item.data as unknown as StoreRow).lifecycle_state === "ARCHIVED") throw new StoreError("STORE_ITEM_NOT_FOUND");
  return item.data as unknown as StoreRow;
}

function validateUploadType(input: StoreUploadInput, item: StoreRow | null): void {
  const isBanner = BANNER_KINDS.has(input.assetKind);
  if (isBanner !== (input.itemId === null) || isBanner !== (item === null)) throw new StoreError("STORE_UPLOAD_INVALID");
  const extension = extensionOf(input.filename);
  if (PREVIEW_KINDS.has(input.assetKind)) {
    if (input.byteSize > PREVIEW_INPUT_LIMIT || IMAGE_MIME_BY_EXTENSION.get(extension) !== input.mimeType) {
      throw new StoreError("STORE_UPLOAD_INVALID");
    }
    return;
  }
  if (input.assetKind !== "DOWNLOAD" || item === null) {
    throw new StoreError("STORE_UPLOAD_INVALID");
  }
}

function assertBucketConfiguration(
  actual: StoreRow,
  expected: StoreBucketDefinition,
): void {
  const actualMimeTypes = Array.isArray(actual.allowed_mime_types)
    ? actual.allowed_mime_types.filter((value): value is string => typeof value === "string").sort()
    : [];
  if (expected.allowedMimeTypes === null) {
    if (actual.public !== expected.public || Number(actual.file_size_limit) !== expected.fileSizeLimit || actual.allowed_mime_types !== null) {
      throw new StoreError("STORE_INTERNAL_ERROR");
    }
    return;
  }
  const expectedMimeTypes = [...expected.allowedMimeTypes].sort();
  if (
    actual.public !== expected.public
    || Number(actual.file_size_limit) !== expected.fileSizeLimit
    || actualMimeTypes.length !== expectedMimeTypes.length
    || actualMimeTypes.some((value, index) => value !== expectedMimeTypes[index])
  ) throw new StoreError("STORE_INTERNAL_ERROR");
}

async function uploadImmutable(
  service: SupabaseClient,
  bucket: string,
  path: string,
  bytes: Uint8Array,
  contentType: string,
  createdObjects: CreatedObject[],
): Promise<void> {
  const uploaded = await service.storage.from(bucket).upload(path, Buffer.from(bytes), {
    contentType,
    cacheControl: "31536000",
    upsert: false,
  });
  if (uploaded.error) throw new StoreError("STORE_INTERNAL_ERROR");
  createdObjects.push({ bucket, path });
}

async function persistFinalAsset(service: SupabaseClient, uploadId: string, actorUserId: string, row: StoreRow): Promise<void> {
  const updated = await service.from("store_assets").update(row)
    .eq("id", uploadId)
    .eq("created_by", actorUserId)
    .eq("validation_state", "QUARANTINED")
    .select("id")
    .maybeSingle();
  if (updated.error || !updated.data) throw new StoreError("STORE_INTERNAL_ERROR");
}

async function removeExactObject(service: SupabaseClient, bucket: string, path: string): Promise<void> {
  if (!await removeAndConfirmExactObject(service, bucket, path)) throw new StoreError("STORE_INTERNAL_ERROR");
}

async function cleanupCreatedObjects(service: SupabaseClient, objects: CreatedObject[]): Promise<boolean> {
  const unique = new Map<string, CreatedObject>();
  for (const object of objects) {
    unique.set(`${object.bucket}\0${object.path}`, object);
  }
  let clean = true;
  for (const object of unique.values()) {
    if (!await removeAndConfirmExactObject(service, object.bucket, object.path)) clean = false;
  }
  return clean;
}

async function removeAndConfirmExactObject(service: SupabaseClient, bucket: string, path: string): Promise<boolean> {
  const storage = service.storage.from(bucket);
  for (let attempt = 0; attempt < CLEANUP_ATTEMPTS; attempt += 1) {
    let removalFailed = false;
    try {
      const removed = await storage.remove([path]);
      removalFailed = Boolean(removed.error);
    } catch {
      removalFailed = true;
    }

    const state = await exactObjectState(storage, path);
    if (state === "absent") return true;
    if (!removalFailed && state === "present") continue;
  }
  return false;
}

async function exactObjectState(
  storage: ReturnType<SupabaseClient["storage"]["from"]>,
  path: string,
): Promise<"absent" | "present" | "unknown"> {
  try {
    const checked = await storage.exists(path);
    if (checked.data === false) return "absent";
    if (checked.data === true) return "present";
    return "unknown";
  } catch {
    return "unknown";
  }
}

function publicBaseUrl(service: SupabaseClient): string {
  const candidate = (service as unknown as { supabaseUrl?: unknown }).supabaseUrl ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!isStoreStorageBaseUrl(candidate)) throw new StoreError("STORE_INTERNAL_ERROR");
  return candidate;
}

function storageSafeFilename(filename: string): string {
  const extension = extensionOf(filename);
  const base = filename.slice(0, extension ? filename.length - extension.length : filename.length)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/gu, "")
    .replace(/đ/gu, "d")
    .replace(/Đ/gu, "D")
    .replace(/[^A-Za-z0-9_-]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .toLowerCase()
    .slice(0, 180);
  if (!base || (extension && !/^[.a-z0-9]+$/u.test(extension))) throw new StoreError("STORE_UPLOAD_INVALID");
  return `${base}${extension}`;
}

function extensionOf(filename: string): string {
  const index = filename.lastIndexOf(".");
  return index <= 0 ? "" : filename.slice(index).toLowerCase();
}

function fileFormat(filename: string): string {
  return extensionOf(filename).slice(1).toUpperCase() || "FILE";
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value);
}

function isNotFound(error: { message?: string }): boolean {
  return /not found|does not exist/iu.test(error.message ?? "");
}

function isUniqueViolation(error: { code?: string }): boolean {
  return error.code === "23505";
}
