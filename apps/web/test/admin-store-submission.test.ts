// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { createAdminStoreFormValue, createAdminStorePendingMedia, toAdminStoreMutationInput } from "../components/admin/store/admin-store-form-model.js";
import { submitAdminStoreItem } from "../components/admin/store/use-admin-store-item-submission.js";
import { ADMIN_STORE_ITEM_ID, buildAdminStoreFixture } from "./fixtures/admin-store-fixture.js";

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function inputs() {
  const fixture = buildAdminStoreFixture();
  const form = createAdminStoreFormValue(fixture.items[0]!, fixture.categories);
  const input = toAdminStoreMutationInput(form)!;
  const media = createAdminStorePendingMedia();
  media.galleryImages = [new File(["image"], "representative.webp", { type: "image/webp" })];
  media.downloadFile = new File(["archive"], "package.zip", { type: "application/zip" });
  return { input, media };
}

describe("Admin Store draft submission", () => {
  it("adds a picture to the product's grid without stealing the cover it already has", async () => {
    const { input, media } = inputs();
    const callOrder: string[] = [];
    const fetcher: typeof fetch = async (url, init) => {
      const path = String(url);
      if (path === "/api/admin/store/items") {
        callOrder.push("POST /api/admin/store/items");
        return response({ item: { id: ADMIN_STORE_ITEM_ID } }, 201);
      }
      const body = JSON.parse(String(init?.body ?? "{}")) as { assetKind?: string; itemId?: string; version?: unknown; primaryPreviewAssetId?: string };
      if (path === "/api/admin/store/uploads" && body.assetKind === "GALLERY") {
        callOrder.push("POST /api/admin/store/uploads GALLERY");
        return response({ upload: { uploadId: "upload-image", bucket: "store-private-downloads", path: "staging/image", token: "safe-secret-image", expiresAt: "2026-09-05T00:00:00.000Z" } }, 201);
      }
      if (path === "/api/admin/store/uploads/upload-image/finalize") {
        callOrder.push("POST /api/admin/store/uploads/upload-image/finalize");
        return response({ asset: { assetId: "image-asset", versionId: null, previewUrl: "https://example.test/preview.webp", sha256: "a".repeat(64) } });
      }
      if (path === "/api/admin/store/uploads" && body.assetKind === "DOWNLOAD") {
        callOrder.push("POST /api/admin/store/uploads DOWNLOAD");
        return response({ upload: { uploadId: "upload-download", bucket: "store-private-downloads", path: "staging/download", token: "safe-secret-download", expiresAt: "2026-09-05T00:00:00.000Z" } }, 201);
      }
      if (path === "/api/admin/store/uploads/upload-download/finalize") {
        callOrder.push("POST /api/admin/store/uploads/upload-download/finalize");
        return response({ asset: { assetId: "download-asset", versionId: "version-1", previewUrl: null, sha256: "b".repeat(64) } });
      }
      throw new Error(`Unexpected ${path}`);
    };

    const outcome = await submitAdminStoreItem({ mode: "create", input, media, fetcher, uploadSignedFile: async (_session, file) => { callOrder.push(`SIGNED_UPLOAD ${file.name}`); } });

    expect(outcome).toEqual({ kind: "success", itemId: ADMIN_STORE_ITEM_ID, versionId: "version-1", primaryPreviewAssetId: input.primaryPreviewAssetId, uploadedImageCount: 1 });
    expect(callOrder).toEqual([
      "POST /api/admin/store/items",
      "POST /api/admin/store/uploads GALLERY",
      "SIGNED_UPLOAD representative.webp",
      "POST /api/admin/store/uploads/upload-image/finalize",
      "POST /api/admin/store/uploads DOWNLOAD",
      "SIGNED_UPLOAD package.zip",
      "POST /api/admin/store/uploads/upload-download/finalize",
    ]);
  });

  it("does not expose an item id or signed token when draft metadata creation fails", async () => {
    const { input, media } = inputs();

    const failure = await submitAdminStoreItem({ mode: "create", input, media, fetcher: async () => response({ error: { message: "safe-secret-token" } }, 500) }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toHaveProperty("itemId");
    expect((failure as Error).message).toBe("Không thể lưu sản phẩm.");
    expect(JSON.stringify(failure)).not.toContain("safe-secret-token");
  });

  it("keeps the exact draft id for recovery when either upload stage fails", async () => {
    const { input, media } = inputs();
    const fetcher: typeof fetch = async (url, init) => {
      const path = String(url);
      if (path === "/api/admin/store/items") return response({ item: { id: ADMIN_STORE_ITEM_ID } }, 201);
      const body = JSON.parse(String(init?.body ?? "{}")) as { assetKind?: string };
      if (path === "/api/admin/store/uploads" && body.assetKind === "PRIMARY_PREVIEW") return response({ upload: { uploadId: "upload-image", bucket: "store-private-downloads", path: "staging/image", token: "safe-secret-image", expiresAt: "2026-09-05T00:00:00.000Z" } }, 201);
      throw new Error("unexpected");
    };

    const outcome = await submitAdminStoreItem({ mode: "create", input, media, fetcher, uploadSignedFile: async () => { throw new Error("storage unavailable"); } });

    expect(outcome).toEqual({ kind: "partial", itemId: ADMIN_STORE_ITEM_ID, failedStage: "uploading-image", primaryPreviewAssetId: input.primaryPreviewAssetId, uploadedImageCount: 0 });
    expect(JSON.stringify(outcome)).not.toContain("safe-secret");
  });

  it("keeps the exact draft id when the download upload fails", async () => {
    const { input, media } = inputs();
    media.galleryImages = [];
    const fetcher: typeof fetch = async (url, init) => {
      const path = String(url);
      if (path === "/api/admin/store/items") return response({ item: { id: ADMIN_STORE_ITEM_ID } }, 201);
      const body = JSON.parse(String(init?.body ?? "{}")) as { assetKind?: string };
      if (path === "/api/admin/store/uploads" && body.assetKind === "DOWNLOAD") return response({ upload: { uploadId: "upload-download", bucket: "store-private-downloads", path: "staging/download", token: "safe-secret-download", expiresAt: "2026-09-05T00:00:00.000Z" } }, 201);
      throw new Error("unexpected");
    };

    const outcome = await submitAdminStoreItem({ mode: "create", input, media, fetcher, uploadSignedFile: async () => { throw new Error("storage unavailable"); } });

    expect(outcome).toEqual({ kind: "partial", itemId: ADMIN_STORE_ITEM_ID, failedStage: "uploading-download", primaryPreviewAssetId: input.primaryPreviewAssetId, uploadedImageCount: 0 });
  });

  it("preserves a generic server upload error without treating an attachment as a Mini App ZIP", async () => {
    const { input, media } = inputs();
    media.galleryImages = [];
    const fetcher: typeof fetch = async (url, init) => {
      const path = String(url);
      if (path === "/api/admin/store/items") return response({ item: { id: ADMIN_STORE_ITEM_ID } }, 201);
      if (path === "/api/admin/store/uploads") return response({ upload: { uploadId: "upload-download", bucket: "store-private-downloads", path: "staging/download", token: "safe-secret-download", expiresAt: "2026-09-05T00:00:00.000Z" } }, 201);
      if (path === "/api/admin/store/uploads/upload-download/finalize") return response({ error: { code: "STORE_INTERNAL_ERROR", message: "STORE_INTERNAL_ERROR" } }, 500);
      throw new Error(`Unexpected ${path} ${String(init?.method ?? "")}`);
    };

    const outcome = await submitAdminStoreItem({ input, media, mode: "create", fetcher, uploadSignedFile: async () => undefined });

    expect(outcome).toEqual({ kind: "partial", itemId: ADMIN_STORE_ITEM_ID, failedStage: "uploading-download", primaryPreviewAssetId: input.primaryPreviewAssetId, errorCode: "STORE_INTERNAL_ERROR", uploadedImageCount: 0 });
    expect(JSON.stringify(outcome)).not.toContain("safe-secret");
  });

  it("uploads an optional attachment for a service just like any other Store item", async () => {
    const { input, media } = inputs();
    const serviceInput = { ...input, itemType: "SERVICE" as const, accessType: "CONTACT" as const };
    const requestedKinds: string[] = [];
    const fetcher: typeof fetch = async (url, init) => {
      const path = String(url);
      if (path === "/api/admin/store/items") return response({ item: { id: ADMIN_STORE_ITEM_ID } }, 201);
      const body = JSON.parse(String(init?.body ?? "{}")) as { assetKind?: string };
      if (path === "/api/admin/store/uploads") {
        requestedKinds.push(body.assetKind ?? "");
        return response({ upload: { uploadId: "upload-image", bucket: "store-private-downloads", path: "staging/image", token: "safe-secret-image", expiresAt: "2026-09-05T00:00:00.000Z" } }, 201);
      }
      if (path === "/api/admin/store/uploads/upload-image/finalize") return response({ asset: { assetId: "image-asset", versionId: null, previewUrl: "https://example.test/preview.webp", sha256: "a".repeat(64) } });
      if (path === `/api/admin/store/items/${ADMIN_STORE_ITEM_ID}`) return response({ item: { id: ADMIN_STORE_ITEM_ID } });
      if (path === "/api/admin/store/uploads/upload-download/finalize") return response({ asset: { assetId: "download-asset", versionId: "version-service", previewUrl: null, sha256: "b".repeat(64) } });
      throw new Error(`Unexpected ${path}`);
    };

    await submitAdminStoreItem({ mode: "create", input: serviceInput, media, fetcher, uploadSignedFile: async () => undefined });

    expect(requestedKinds).toEqual(["GALLERY", "DOWNLOAD"]);
  });

  it("makes the first picture the cover when the product does not have one yet", async () => {
    // Break caught: a product whose only image lands as a plain gallery picture has no cover, and publishing
    // is blocked by PRIMARY_PREVIEW_REQUIRED even though the manager did upload a picture.
    const { input, media } = inputs();
    const coverless = { ...input, primaryPreviewAssetId: null };
    media.galleryImages = [
      new File(["one"], "anh-1.png", { type: "image/png" }),
      new File(["two"], "anh-2.png", { type: "image/png" }),
    ];
    media.downloadFile = null;
    const requestedKinds: string[] = [];
    let patched: unknown = null;
    let uploadIndex = 0;
    const fetcher: typeof fetch = async (url, init) => {
      const path = String(url);
      if (path === "/api/admin/store/items") return response({ item: { id: ADMIN_STORE_ITEM_ID } }, 201);
      const body = JSON.parse(String(init?.body ?? "{}")) as { assetKind?: string };
      if (path === "/api/admin/store/uploads") {
        requestedKinds.push(body.assetKind ?? "");
        uploadIndex += 1;
        return response({ upload: { uploadId: `upload-${uploadIndex}`, bucket: "store-private-downloads", path: `staging/${uploadIndex}`, token: "safe-secret", expiresAt: "2026-09-05T00:00:00.000Z" } }, 201);
      }
      if (path.endsWith("/finalize")) {
        const assetId = path.includes("upload-1") ? "asset-1" : "asset-2";
        return response({ asset: { assetId, versionId: null, previewUrl: "https://example.test/p.webp", sha256: "a".repeat(64) } });
      }
      if (path === `/api/admin/store/items/${ADMIN_STORE_ITEM_ID}`) {
        patched = body;
        return response({ item: { id: ADMIN_STORE_ITEM_ID } });
      }
      throw new Error(`Unexpected ${path}`);
    };

    const outcome = await submitAdminStoreItem({ mode: "create", input: coverless, media, fetcher, uploadSignedFile: async () => undefined });

    expect(requestedKinds).toEqual(["PRIMARY_PREVIEW", "GALLERY"]);
    expect(patched).toMatchObject({ primaryPreviewAssetId: "asset-1" });
    expect(outcome).toEqual({ kind: "success", itemId: ADMIN_STORE_ITEM_ID, versionId: null, primaryPreviewAssetId: "asset-1", uploadedImageCount: 2 });
  });

  it("reports the pictures that already landed when a later one fails", async () => {
    // Break caught: retrying the whole selection after a mid-list failure uploads the earlier pictures twice.
    const { input, media } = inputs();
    media.galleryImages = [
      new File(["one"], "anh-1.png", { type: "image/png" }),
      new File(["two"], "anh-2.png", { type: "image/png" }),
    ];
    media.downloadFile = null;
    let uploads = 0;
    const fetcher: typeof fetch = async (url) => {
      const path = String(url);
      if (path === "/api/admin/store/items") return response({ item: { id: ADMIN_STORE_ITEM_ID } }, 201);
      if (path === "/api/admin/store/uploads") {
        uploads += 1;
        if (uploads > 1) return response({ error: { code: "STORE_UPLOAD_INVALID", message: "STORE_UPLOAD_INVALID" } }, 422);
        return response({ upload: { uploadId: "upload-1", bucket: "store-private-downloads", path: "staging/1", token: "safe-secret", expiresAt: "2026-09-05T00:00:00.000Z" } }, 201);
      }
      if (path === "/api/admin/store/uploads/upload-1/finalize") return response({ asset: { assetId: "asset-1", versionId: null, previewUrl: "https://example.test/p.webp", sha256: "a".repeat(64) } });
      throw new Error(`Unexpected ${path}`);
    };

    const outcome = await submitAdminStoreItem({ mode: "create", input, media, fetcher, uploadSignedFile: async () => undefined });

    expect(outcome).toEqual({
      kind: "partial",
      itemId: ADMIN_STORE_ITEM_ID,
      failedStage: "uploading-image",
      primaryPreviewAssetId: input.primaryPreviewAssetId,
      errorCode: "STORE_UPLOAD_INVALID",
      uploadedImageCount: 1,
    });
  });
});
