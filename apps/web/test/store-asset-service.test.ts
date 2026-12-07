import { Buffer } from "node:buffer";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  STORE_BUCKETS,
  createStoreUploadSession,
  deleteStoreItemImage,
  ensureStoreBuckets,
  finalizeStoreUpload,
  setStoreItemCoverImage,
} from "../lib/store/asset-service.js";
import type { StoreFinalizeUploadInput, StoreUploadInput } from "../lib/store/types.js";

const ACTOR_ID = "11111111-1111-4111-8111-111111111111";
const ITEM_ID = "22222222-2222-4222-8222-222222222222";

type Row = Record<string, unknown>;
type Bucket = { id: string; name: string; public: boolean; file_size_limit: number; allowed_mime_types: string[] | null; created_at: string; updated_at: string; owner: string };
type StoredObject = { bytes: Uint8Array; contentType: string };
type RemoveBehavior = "error" | "throw" | "delete-error" | "noop-success" | null;

// Supabase Storage does not echo the uploaded content type back on download. It
// appends a charset to some types and rewrites active content outright, so an
// uploaded text/html attachment is served as text/plain. Verified against a live
// storage-api instance on 2026-09-07; every other type probed round-tripped
// unchanged. Nothing may therefore compare a served type with a declared one.
const STORAGE_SERVED_CONTENT_TYPES = new Map([
  ["text/html", "text/plain;charset=utf-8"],
  ["text/plain", "text/plain;charset=utf-8"],
  ["text/xml", "text/xml;charset=utf-8"],
  ["application/javascript", "application/javascript;charset=utf-8"],
]);

function servedContentType(contentType: string): string {
  return STORAGE_SERVED_CONTENT_TYPES.get(contentType) ?? contentType;
}

class MemoryQuery implements PromiseLike<{ data: unknown; error: Error | null }> {
  private operation: "select" | "insert" | "update" | "delete" = "select";
  private payload: Row | Row[] | null = null;
  private filters: Array<[string, unknown]> = [];
  private orderBy: { column: string; ascending: boolean } | null = null;
  private rowLimit: number | null = null;
  private returning = false;

  constructor(private readonly database: MemoryStoreDatabase, private readonly table: string) {}

  select(_columns = "*") {
    if (this.operation !== "select") this.returning = true;
    return this;
  }

  insert(payload: Row | Row[]) {
    this.operation = "insert";
    this.payload = payload;
    return this;
  }

  update(payload: Row) {
    this.operation = "update";
    this.payload = payload;
    return this;
  }

  delete() {
    this.operation = "delete";
    return this;
  }

  eq(column: string, value: unknown) {
    this.filters.push([column, value]);
    return this;
  }

  order(column: string, options?: { ascending?: boolean }) {
    this.orderBy = { column, ascending: options?.ascending !== false };
    return this;
  }

  limit(count: number) {
    this.rowLimit = count;
    return this;
  }

  async maybeSingle() {
    const result = this.execute();
    const rows = Array.isArray(result.data) ? result.data : [];
    return rows.length <= 1
      ? { data: rows[0] ?? null, error: result.error }
      : { data: null, error: new Error("multiple rows") };
  }

  async single() {
    const result = await this.maybeSingle();
    return result.data ? result : { data: null, error: result.error ?? new Error("row missing") };
  }

  then<TResult1 = { data: unknown; error: Error | null }, TResult2 = never>(
    onfulfilled?: ((value: { data: unknown; error: Error | null }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve(this.execute()).then(onfulfilled, onrejected);
  }

  private execute(): { data: Row[] | null; error: Error | null } {
    try {
      const table = this.database.table(this.table);
      const matches = (row: Row) => this.filters.every(([column, value]) => row[column] === value);
      if (this.operation === "insert") {
        const inserted = (Array.isArray(this.payload) ? this.payload : [this.payload!]).map((row) => ({ ...row }));
        table.push(...inserted);
        return { data: this.returning ? inserted.map((row) => ({ ...row })) : null, error: null };
      }
      const selected = table.filter(matches);
      if (this.operation === "update") {
        for (const row of selected) Object.assign(row, this.payload);
        return { data: this.returning ? selected.map((row) => ({ ...row })) : null, error: null };
      }
      if (this.operation === "delete") {
        this.database.tables.set(this.table, table.filter((row) => !matches(row)));
        if (this.table === "store_item_versions") {
          const deletedIds = new Set(selected.map((row) => row.id));
          this.database.tables.set(
            "store_assets",
            this.database.table("store_assets").filter((row) => !deletedIds.has(row.version_id)),
          );
        }
        return { data: this.returning ? selected.map((row) => ({ ...row })) : null, error: null };
      }
      let rows = selected.map((row) => ({ ...row }));
      if (this.orderBy) {
        const { column, ascending } = this.orderBy;
        rows = rows.sort((left, right) => (Number(left[column]) - Number(right[column])) * (ascending ? 1 : -1));
      }
      if (this.rowLimit !== null) rows = rows.slice(0, this.rowLimit);
      return { data: rows, error: null };
    } catch (error) {
      return { data: null, error: error instanceof Error ? error : new Error("query failed") };
    }
  }
}

class MemoryStorage {
  readonly buckets = new Map<string, Bucket>();
  readonly objects = new Map<string, StoredObject>();
  readonly signedOptions: Array<{ bucket: string; path: string; upsert: boolean }> = [];
  readonly uploadOptions: Array<{ bucket: string; path: string; upsert: boolean }> = [];
  readonly removed: Array<{ bucket: string; paths: string[] }> = [];
  readonly removeAttempts = new Map<string, number>();
  readonly existsChecks = new Map<string, number>();
  failUpload: ((bucket: string, path: string) => boolean) | null = null;
  failRemove: ((bucket: string, path: string) => boolean) | null = null;
  removeBehavior: ((bucket: string, path: string, attempt: number) => RemoveBehavior) | null = null;
  uploadDelayMs: ((bucket: string, path: string) => number) | null = null;
  activeUploads = 0;
  maxActiveUploads = 0;

  async getBucket(id: string) {
    const data = this.buckets.get(id);
    return data ? { data: { ...data }, error: null } : { data: null, error: new Error("Bucket not found") };
  }

  async createBucket(id: string, options: { public: boolean; fileSizeLimit: number; allowedMimeTypes?: readonly string[] }) {
    if (this.buckets.has(id)) return { data: null, error: new Error("Bucket already exists") };
    this.buckets.set(id, {
      id,
      name: id,
      public: options.public,
      file_size_limit: options.fileSizeLimit,
      allowed_mime_types: options.allowedMimeTypes ? [...options.allowedMimeTypes] : null,
      created_at: "2026-09-04T00:00:00.000Z",
      updated_at: "2026-09-04T00:00:00.000Z",
      owner: ACTOR_ID,
    });
    return { data: { name: id }, error: null };
  }

  from(bucket: string) {
    return {
      createSignedUploadUrl: async (path: string, options: { upsert: boolean }) => {
        this.signedOptions.push({ bucket, path, upsert: options.upsert });
        return { data: { path, token: "upload-token", signedUrl: `https://storage.test/${path}` }, error: null };
      },
      download: async (path: string) => {
        const object = this.objects.get(`${bucket}/${path}`);
        if (!object) return { data: null, error: new Error("Object not found") };
        return { data: new Blob([Uint8Array.from(object.bytes).buffer], { type: servedContentType(object.contentType) }), error: null };
      },
      upload: async (path: string, body: Uint8Array | Buffer, options: { contentType: string; upsert: boolean }) => {
        this.uploadOptions.push({ bucket, path, upsert: options.upsert });
        this.activeUploads += 1;
        this.maxActiveUploads = Math.max(this.maxActiveUploads, this.activeUploads);
        await new Promise<void>((resolve) => setTimeout(resolve, this.uploadDelayMs?.(bucket, path) ?? 1));
        this.activeUploads -= 1;
        if (this.failUpload?.(bucket, path)) return { data: null, error: new Error("forced upload failure") };
        const key = `${bucket}/${path}`;
        if (!options.upsert && this.objects.has(key)) return { data: null, error: new Error("Duplicate") };
        this.objects.set(key, { bytes: new Uint8Array(body), contentType: options.contentType });
        return { data: { path, fullPath: key, id: key }, error: null };
      },
      remove: async (paths: string[]) => {
        this.removed.push({ bucket, paths: [...paths] });
        if (paths.some((path) => this.failRemove?.(bucket, path))) {
          return { data: null, error: new Error("forced remove failure") };
        }
        for (const path of paths) {
          const key = `${bucket}/${path}`;
          const attempt = (this.removeAttempts.get(key) ?? 0) + 1;
          this.removeAttempts.set(key, attempt);
          const behavior = this.removeBehavior?.(bucket, path, attempt) ?? null;
          if (behavior === "throw") throw new Error("forced thrown remove failure");
          if (behavior === "error") return { data: null, error: new Error("forced resolved remove failure") };
          if (behavior !== "noop-success") this.objects.delete(key);
          if (behavior === "delete-error") return { data: null, error: new Error("forced ambiguous remove failure") };
        }
        return { data: paths.map((name) => ({ name })), error: null };
      },
      exists: async (path: string) => {
        const key = `${bucket}/${path}`;
        this.existsChecks.set(key, (this.existsChecks.get(key) ?? 0) + 1);
        return this.objects.has(key)
          ? { data: true, error: null }
          : { data: false, error: new Error("Object not found") };
      },
    };
  }
}

class MemoryStoreDatabase {
  readonly tables = new Map<string, Row[]>();
  readonly storage = new MemoryStorage();
  readonly supabaseUrl = "https://storage.test";

  constructor(itemType: "MINI_APP" | "TEMPLATE" | "RESOURCE" = "MINI_APP") {
    this.tables.set("store_items", [{
      id: ITEM_ID,
      item_type: itemType,
      lifecycle_state: "DRAFT",
      created_by: ACTOR_ID,
    }]);
    this.tables.set("store_assets", []);
    this.tables.set("store_item_versions", []);
  }

  table(name: string): Row[] {
    const table = this.tables.get(name);
    if (!table) throw new Error(`unknown table ${name}`);
    return table;
  }

  from(name: string) {
    return new MemoryQuery(this, name);
  }
}

function uploadInput(overrides: Partial<StoreUploadInput> = {}): StoreUploadInput {
  return {
    itemId: ITEM_ID,
    assetKind: "DOWNLOAD",
    filename: "mini-app.zip",
    mimeType: "application/zip",
    byteSize: 1,
    ...overrides,
  };
}

function finalizeInput(overrides: Partial<NonNullable<StoreFinalizeUploadInput["version"]>> = {}): StoreFinalizeUploadInput {
  return {
    version: {
      versionLabel: "1.0.0",
      releaseNotes: null,
      offlineSupported: true,
      requiresInternet: false,
      recommendedBrowser: "Chrome 120+",
      allowedConnectOrigins: [],
      ...overrides,
    },
  };
}


async function stage(db: MemoryStoreDatabase, input: StoreUploadInput, bytes: Uint8Array) {
  const session = await createStoreUploadSession(db as never, ACTOR_ID, { ...input, byteSize: bytes.byteLength });
  db.storage.objects.set(`${session.bucket}/${session.path}`, { bytes, contentType: input.mimeType });
  return session;
}

/** A finished product image, the shape finalizeStoreUpload leaves behind. */
function imageAsset(db: MemoryStoreDatabase, id: string, overrides: Row = {}): Row {
  const sha = id.replace(/-/gu, "").padEnd(64, "0");
  const row: Row = {
    id,
    item_id: ITEM_ID,
    version_id: null,
    asset_kind: "GALLERY",
    bucket: "store-public-previews",
    object_path: `${ITEM_ID}/${id}/${sha}.webp`,
    original_filename: "anh-san-pham.png",
    mime_type: "image/webp",
    byte_size: 128,
    sha256: sha,
    validation_state: "VALID",
    validation_report: { code: "VALID" },
    created_by: ACTOR_ID,
    created_at: "2026-09-11T00:00:00.000Z",
    ...overrides,
  };
  db.table("store_assets").push(row);
  db.storage.objects.set(`store-public-previews/${String(row.object_path)}`, { bytes: new Uint8Array([1]), contentType: "image/webp" });
  return row;
}

function assetById(db: MemoryStoreDatabase, id: string): Row | undefined {
  return db.table("store_assets").find((row) => row.id === id);
}

beforeEach(() => {
  vi.useRealTimers();
});

describe("Store product images", () => {
  const COVER_ID = "33333333-3333-4333-8333-333333333333";
  const SECOND_ID = "44444444-4444-4444-8444-444444444444";
  const THIRD_ID = "55555555-5555-4555-8555-555555555555";

  function withCover(): MemoryStoreDatabase {
    const db = new MemoryStoreDatabase();
    imageAsset(db, COVER_ID, { asset_kind: "PRIMARY_PREVIEW" });
    db.table("store_items")[0]!.primary_preview_asset_id = COVER_ID;
    return db;
  }

  it("hands the cover to another image and demotes the old one", async () => {
    // Break caught: setting the item's cover id without changing the asset kind leaves two PRIMARY_PREVIEW
    // rows, and publish validates the kind — the product would refuse to publish with a valid picture chosen.
    const db = withCover();
    imageAsset(db, SECOND_ID);

    await setStoreItemCoverImage(db as never, ITEM_ID, SECOND_ID);

    expect(assetById(db, SECOND_ID)?.asset_kind).toBe("PRIMARY_PREVIEW");
    expect(assetById(db, COVER_ID)?.asset_kind).toBe("GALLERY");
    expect(db.table("store_items")[0]?.primary_preview_asset_id).toBe(SECOND_ID);
  });

  it("refuses an attachment, a rejected picture, or another product's image as the cover", async () => {
    const db = withCover();
    imageAsset(db, SECOND_ID, { asset_kind: "DOWNLOAD", bucket: "store-private-downloads" });
    imageAsset(db, THIRD_ID, { validation_state: "REJECTED" });
    const otherItemAsset = "66666666-6666-4666-8666-666666666666";
    imageAsset(db, otherItemAsset, { item_id: "77777777-7777-4777-8777-777777777777" });

    await expect(setStoreItemCoverImage(db as never, ITEM_ID, SECOND_ID)).rejects.toThrow();
    await expect(setStoreItemCoverImage(db as never, ITEM_ID, THIRD_ID)).rejects.toThrow();
    await expect(setStoreItemCoverImage(db as never, ITEM_ID, otherItemAsset)).rejects.toThrow();
    expect(db.table("store_items")[0]?.primary_preview_asset_id).toBe(COVER_ID);
  });

  it("deletes a product image together with the object it serves", async () => {
    const db = withCover();
    const gallery = imageAsset(db, SECOND_ID);

    await deleteStoreItemImage(db as never, ITEM_ID, SECOND_ID);

    expect(assetById(db, SECOND_ID)).toBeUndefined();
    expect(db.storage.objects.has(`store-public-previews/${String(gallery.object_path)}`)).toBe(false);
    expect(db.table("store_items")[0]?.primary_preview_asset_id).toBe(COVER_ID);
  });

  it("passes the cover to a remaining image when the cover itself is deleted", async () => {
    // Break caught: leaving primary_preview_asset_id pointing at a deleted row blocks publishing and
    // renders a broken picture, even though the product still has good images.
    const db = withCover();
    imageAsset(db, SECOND_ID, { created_at: "2026-09-11T01:00:00.000Z" });

    await deleteStoreItemImage(db as never, ITEM_ID, COVER_ID);

    expect(db.table("store_items")[0]?.primary_preview_asset_id).toBe(SECOND_ID);
    expect(assetById(db, SECOND_ID)?.asset_kind).toBe("PRIMARY_PREVIEW");
  });

  it("clears the cover when the last image is deleted", async () => {
    const db = withCover();

    await deleteStoreItemImage(db as never, ITEM_ID, COVER_ID);

    expect(db.table("store_items")[0]?.primary_preview_asset_id).toBeNull();
    expect(db.table("store_assets")).toHaveLength(0);
  });

  it("refuses to delete an attachment through the image route", async () => {
    // Break caught: a shared delete path would let the Images grid destroy the product's download.
    const db = withCover();
    imageAsset(db, SECOND_ID, { asset_kind: "DOWNLOAD", bucket: "store-private-downloads" });

    await expect(deleteStoreItemImage(db as never, ITEM_ID, SECOND_ID)).rejects.toThrow();
    expect(assetById(db, SECOND_ID)).toBeTruthy();
  });
});

describe("Store Storage buckets and upload sessions", () => {
  it("creates and verifies only the exact Storage API bucket configurations", async () => {
    // Break caught: omitting public, size, or MIME comparison can silently run with an unsafe bucket.
    const db = new MemoryStoreDatabase();
    await ensureStoreBuckets(db as never);
    await ensureStoreBuckets(db as never);

    expect([...db.storage.buckets.values()].map(({ id, public: isPublic, file_size_limit, allowed_mime_types }) => ({
      id, public: isPublic, fileSizeLimit: file_size_limit, allowedMimeTypes: allowed_mime_types,
    }))).toEqual(STORE_BUCKETS.map((bucket) => ({
      ...bucket,
      allowedMimeTypes: bucket.allowedMimeTypes === null ? null : [...bucket.allowedMimeTypes],
    })));
  });

  it("fails closed when an existing bucket differs from the immutable contract", async () => {
    // Break caught: trusting a same-named public downloads bucket would disclose original packages.
    const db = new MemoryStoreDatabase();
    await ensureStoreBuckets(db as never);
    db.storage.buckets.get("store-private-downloads")!.public = true;

    await expect(ensureStoreBuckets(db as never)).rejects.toMatchObject({ code: "STORE_INTERNAL_ERROR" });
  });

  it("persists a private STAGING row before issuing a no-upsert signed URL", async () => {
    // Break caught: a token without a durable owner-bound session cannot be finalized safely.
    const db = new MemoryStoreDatabase();
    const session = await createStoreUploadSession(db as never, ACTOR_ID, uploadInput({ filename: "Vòng quay lớp 1.zip", byteSize: 128 }));
    const row = db.table("store_assets")[0]!;

    expect(session).toMatchObject({ bucket: "store-private-downloads", token: "upload-token" });
    expect(session.path).toMatch(/^_staging\/[0-9a-f-]+\/vong-quay-lop-1\.zip$/u);
    expect(row).toMatchObject({
      id: session.uploadId,
      item_id: ITEM_ID,
      version_id: null,
      asset_kind: "DOWNLOAD",
      bucket: "store-private-downloads",
      object_path: session.path,
      byte_size: 128,
      validation_state: "STAGING",
      created_by: ACTOR_ID,
    });
    expect(row.sha256).toBe("0".repeat(64));
    expect(db.storage.signedOptions).toEqual([{ bucket: "store-private-downloads", path: session.path, upsert: false }]);
  });

  it("requires an actor-owned non-archived item and rejects DEMO_SOURCE sessions", async () => {
    // Break caught: accepting an arbitrary item id or a second demo source creates cross-item/orphan versions.
    const db = new MemoryStoreDatabase();
    await expect(createStoreUploadSession(db as never, "33333333-3333-4333-8333-333333333333", uploadInput()))
      .rejects.toMatchObject({ code: "STORE_ITEM_NOT_FOUND" });
    await expect(createStoreUploadSession(db as never, ACTOR_ID, uploadInput({ assetKind: "DEMO_SOURCE" })))
      .rejects.toMatchObject({ code: "STORE_UPLOAD_INVALID" });
    expect(db.table("store_assets")).toHaveLength(0);
  });

  it("accepts an ordinary attachment type for a Mini Game", async () => {
    // Break caught: a product upload is not an executable Mini App release and must not reject a normal file type.
    const db = new MemoryStoreDatabase("MINI_APP");
    const session = await createStoreUploadSession(db as never, ACTOR_ID, uploadInput({
      filename: "manual.pdf",
      mimeType: "application/pdf",
      byteSize: 10,
    }));
    expect(session.path).toMatch(/manual\.pdf$/u);
    expect(db.table("store_assets")).toHaveLength(1);
  });

  it("accepts an extensionless ordinary attachment", async () => {
    // Break caught: uploads without a conventional extension are still seller-provided files, not invalid Mini App bundles.
    const db = new MemoryStoreDatabase("MINI_APP");
    const session = await createStoreUploadSession(db as never, ACTOR_ID, uploadInput({
      filename: "huong-dan-su-dung",
      mimeType: "application/octet-stream",
      byteSize: 10,
    }));

    expect(session.path).toMatch(/huong-dan-su-dung$/u);
    expect(db.table("store_assets")).toHaveLength(1);
  });
});

describe("Store upload finalization", () => {
  it("stores an arbitrary Mini Game attachment byte-identically as a private ordinary download", async () => {
    // Break caught: forcing executable ZIP/index processing discards the seller's ordinary product attachment.
    const db = new MemoryStoreDatabase("MINI_APP");
    const source = Buffer.from("ordinary product attachment - not a ZIP archive");
    const session = await stage(db, uploadInput({ filename: "tro-choi.html", mimeType: "text/html" }), source);

    const result = await finalizeStoreUpload(db as never, session.uploadId, ACTOR_ID, finalizeInput());
    const asset = db.table("store_assets")[0]!;
    const version = db.table("store_item_versions")[0]!;
    const finalSource = db.storage.objects.get(`store-private-downloads/${asset.object_path as string}`)!;

    expect(Buffer.from(finalSource.bytes)).toEqual(source);
    expect(asset).toMatchObject({
      id: session.uploadId,
      item_id: ITEM_ID,
      version_id: result.versionId,
      asset_kind: "DOWNLOAD",
      bucket: "store-private-downloads",
      mime_type: "text/html",
      byte_size: source.byteLength,
      sha256: result.sha256,
      validation_state: "VALID",
    });
    expect(version).toMatchObject({
      id: result.versionId,
      item_id: ITEM_ID,
      version_label: "1.0.0",
      version_number: 1,
      status: "DRAFT",
      entrypoint: null,
      file_format: "HTML",
      offline_supported: null,
      requires_internet: false,
      compatibility: { allowed_connect_origins: [] },
      download_asset_id: session.uploadId,
      demo_prefix: null,
      created_by: ACTOR_ID,
    });
    expect(db.storage.objects.has(`store-private-downloads/${session.path}`)).toBe(false);
    expect([...db.storage.objects.keys()].some((key) => key.startsWith("store-demo-bundles/"))).toBe(false);
  });

  it("normalizes a banner to immutable public WebP metadata without item/version ownership", async () => {
    // Break caught: leaving a valid banner in the private bucket or linking it to an item violates the schema contract.
    const db = new MemoryStoreDatabase();
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
    const session = await stage(db, uploadInput({
      itemId: null,
      assetKind: "BANNER_DESKTOP",
      filename: "banner.png",
      mimeType: "image/png",
    }), png);

    const result = await finalizeStoreUpload(db as never, session.uploadId, ACTOR_ID, { version: null });
    const asset = db.table("store_assets")[0]!;

    expect(result.versionId).toBeNull();
    expect(result.previewUrl).toContain(`/storage/v1/object/public/store-public-previews/${asset.object_path as string}`);
    expect(asset).toMatchObject({
      item_id: null,
      version_id: null,
      bucket: "store-public-previews",
      mime_type: "image/webp",
      validation_state: "VALID",
    });
    expect(db.storage.objects.get(`store-public-previews/${asset.object_path as string}`)?.bytes.slice(0, 4))
      .toEqual(new Uint8Array([0x52, 0x49, 0x46, 0x46]));
  });

  it("quarantines a preview without uploading when the public Storage base is unsafe", async () => {
    // Break caught: mapping an invalid server URL to a client validation error would discard a valid source upload.
    const db = new MemoryStoreDatabase();
    Object.defineProperty(db, "supabaseUrl", { value: "http://storage.test" });
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
    const session = await stage(db, uploadInput({
      itemId: null,
      assetKind: "BANNER_DESKTOP",
      filename: "banner.png",
      mimeType: "image/png",
    }), png);

    await expect(finalizeStoreUpload(db as never, session.uploadId, ACTOR_ID, { version: null }))
      .rejects.toMatchObject({ code: "STORE_INTERNAL_ERROR" });
    expect(db.table("store_assets")[0]).toMatchObject({
      bucket: "store-private-downloads",
      object_path: session.path,
      validation_state: "QUARANTINED",
    });
    expect([...db.storage.objects.keys()]).toEqual([`store-private-downloads/${session.path}`]);
    expect(db.storage.uploadOptions).toEqual([]);
  });

  it.each([
    "http://localhost:54321",
    "http://127.0.0.1.example.test:54321",
    "http://user:secret@127.0.0.1:54321",
    "http://127.0.0.1:8000",
  ])("quarantines a preview for an ambiguous or unpinned local Storage base: %s", async (baseUrl) => {
    const db = new MemoryStoreDatabase();
    Object.defineProperty(db, "supabaseUrl", { value: baseUrl });
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
    const session = await stage(db, uploadInput({
      itemId: null,
      assetKind: "BANNER_DESKTOP",
      filename: "banner.png",
      mimeType: "image/png",
    }), png);

    await expect(finalizeStoreUpload(db as never, session.uploadId, ACTOR_ID, { version: null }))
      .rejects.toMatchObject({ code: "STORE_INTERNAL_ERROR" });
    expect(db.storage.uploadOptions).toEqual([]);
  });

  it("creates a non-demo DRAFT version for a non-Mini-App download", async () => {
    // Break caught: treating every downloadable file as executable Mini App content would expose arbitrary extracted files.
    const db = new MemoryStoreDatabase("RESOURCE");
    const pdf = Buffer.from("%PDF-1.4\nminimal test fixture\n%%EOF");
    const session = await stage(db, uploadInput({ filename: "resource.pdf", mimeType: "application/pdf" }), pdf);

    const result = await finalizeStoreUpload(db as never, session.uploadId, ACTOR_ID, finalizeInput({
      offlineSupported: null,
      recommendedBrowser: null,
    }));
    const version = db.table("store_item_versions")[0]!;

    expect(result.previewUrl).toBeNull();
    expect(version).toMatchObject({ entrypoint: null, demo_prefix: null, file_format: "PDF", download_asset_id: session.uploadId });
    expect([...db.storage.objects.keys()].some((key) => key.startsWith("store-demo-bundles/"))).toBe(false);
  });

  it("rejects a Storage object whose actual byte size differs and permits no replay", async () => {
    // Break caught: trusting the client-declared size permits truncated/substituted objects and retrying a terminal row.
    const db = new MemoryStoreDatabase("RESOURCE");
    const declared = Buffer.from("%PDF-longer");
    const session = await createStoreUploadSession(db as never, ACTOR_ID, uploadInput({
      filename: "resource.pdf",
      mimeType: "application/pdf",
      byteSize: declared.byteLength,
    }));
    db.storage.objects.set(`store-private-downloads/${session.path}`, {
      bytes: Buffer.from("short"),
      contentType: "application/pdf",
    });

    await expect(finalizeStoreUpload(db as never, session.uploadId, ACTOR_ID, finalizeInput()))
      .rejects.toMatchObject({ code: "STORE_UPLOAD_INVALID" });
    expect(db.table("store_assets")[0]).toMatchObject({ validation_state: "REJECTED" });
    expect(db.storage.objects.has(`store-private-downloads/${session.path}`)).toBe(false);
    await expect(finalizeStoreUpload(db as never, session.uploadId, ACTOR_ID, finalizeInput()))
      .rejects.toMatchObject({ code: "STORE_UPLOAD_INVALID" });
    expect(db.table("store_item_versions")).toHaveLength(0);
  });

  it("publishes an attachment whose served content type Storage rewrote or left empty", async () => {
    // Break caught: Storage serves an uploaded text/html attachment as text/plain and answers some
    // objects with no content type at all, so requiring the served type to equal the declared one
    // rejected ordinary attachments — the bug that forced sellers to zip every product file.
    const db = new MemoryStoreDatabase("RESOURCE");
    const source = Buffer.from("%PDF-1.4\nfixture\n%%EOF");
    const session = await createStoreUploadSession(db as never, ACTOR_ID, uploadInput({
      filename: "resource.pdf",
      mimeType: "application/pdf",
      byteSize: source.byteLength,
    }));
    db.storage.objects.set(`store-private-downloads/${session.path}`, { bytes: source, contentType: "" });

    const result = await finalizeStoreUpload(db as never, session.uploadId, ACTOR_ID, finalizeInput());

    expect(db.table("store_assets")[0]).toMatchObject({ validation_state: "VALID", mime_type: "application/pdf", sha256: result.sha256 });
  });

  it("restores the durable failure row before deleting a linked version after final cleanup fails", async () => {
    // Break caught: deleting the version first cascades through version_id and destroys the upload-session report.
    const db = new MemoryStoreDatabase("RESOURCE");
    const source = Buffer.from("%PDF-1.4\nfixture\n%%EOF");
    const session = await stage(db, uploadInput({ filename: "resource.pdf", mimeType: "application/pdf" }), source);
    db.storage.failRemove = (bucket, path) => bucket === "store-private-downloads" && path === session.path;

    await expect(finalizeStoreUpload(db as never, session.uploadId, ACTOR_ID, finalizeInput()))
      .rejects.toMatchObject({ code: "STORE_INTERNAL_ERROR" });

    expect(db.table("store_assets")).toHaveLength(1);
    expect(db.table("store_assets")[0]).toMatchObject({
      id: session.uploadId,
      version_id: null,
      validation_state: "QUARANTINED",
      validation_report: { code: "STORE_INTERNAL_ERROR" },
    });
    expect(db.table("store_item_versions")).toHaveLength(0);
    expect([...db.storage.objects.keys()]).toEqual([`store-private-downloads/${session.path}`]);
  });

});

describe("Admin Store upload route ordering", () => {
  it("authorizes upload-session creation before parsing or constructing the service client", async () => {
    // Break caught: parsing/constructing privileged dependencies before the root guard expands the unauthenticated attack surface.
    vi.resetModules();
    const requestJson = vi.fn().mockResolvedValue({});
    const createServerSupabase = vi.fn().mockResolvedValue({ session: true });
    const getStoreManagementApiAccess = vi.fn().mockResolvedValue({ error: "forbidden" });
    const createServiceSupabase = vi.fn();
    const parseStoreUploadInput = vi.fn();
    const createStoreUploadSessionMock = vi.fn();
    vi.doMock("../lib/supabase/server.js", () => ({ createServerSupabase }));
    vi.doMock("../lib/supabase/service.js", () => ({ createServiceSupabase }));
    vi.doMock("../lib/admin/admin-access.js", () => ({ getStoreManagementApiAccess }));
    vi.doMock("../lib/store/input.js", () => ({ parseStoreUploadInput }));
    vi.doMock("../lib/store/asset-service.js", () => ({ createStoreUploadSession: createStoreUploadSessionMock }));

    const route = await import("../app/api/admin/store/uploads/route.js");
    const response = await route.POST({ json: requestJson } as unknown as Request);

    expect(response.status).toBe(403);
    expect(getStoreManagementApiAccess).toHaveBeenCalledOnce();
    expect(requestJson).not.toHaveBeenCalled();
    expect(parseStoreUploadInput).not.toHaveBeenCalled();
    expect(createServiceSupabase).not.toHaveBeenCalled();
    expect(createStoreUploadSessionMock).not.toHaveBeenCalled();
  });

  it("authorizes finalize before body parsing and passes only the guarded actor id", async () => {
    // Break caught: trusting an actor/version id from the body could bypass the protected Admin identity and server allocation.
    vi.resetModules();
    const parsed = { version: null };
    const requestJson = vi.fn().mockResolvedValue({ version: null });
    const createServerSupabase = vi.fn().mockResolvedValue({ session: true });
    const getStoreManagementApiAccess = vi.fn().mockResolvedValue({
      access: { userId: ACTOR_ID, role: "content_admin", canManagePlatform: true },
    });
    const service = { service: true };
    const createServiceSupabase = vi.fn().mockReturnValue(service);
    const parseStoreFinalizeUploadInput = vi.fn().mockReturnValue(parsed);
    const finalizeStoreUploadMock = vi.fn().mockResolvedValue({ assetId: "upload-1", versionId: null, previewUrl: null, sha256: "a".repeat(64) });
    vi.doMock("../lib/supabase/server.js", () => ({ createServerSupabase }));
    vi.doMock("../lib/supabase/service.js", () => ({ createServiceSupabase }));
    vi.doMock("../lib/admin/admin-access.js", () => ({ getStoreManagementApiAccess }));
    vi.doMock("../lib/store/input.js", () => ({ parseStoreFinalizeUploadInput }));
    vi.doMock("../lib/store/asset-service.js", () => ({ finalizeStoreUpload: finalizeStoreUploadMock }));

    const route = await import("../app/api/admin/store/uploads/[uploadId]/finalize/route.js");
    const response = await route.POST(
      { json: requestJson } as unknown as Request,
      { params: Promise.resolve({ uploadId: "upload-1" }) },
    );

    expect(response.status).toBe(200);
    expect(getStoreManagementApiAccess.mock.invocationCallOrder[0]).toBeLessThan(requestJson.mock.invocationCallOrder[0]!);
    expect(requestJson.mock.invocationCallOrder[0]).toBeLessThan(createServiceSupabase.mock.invocationCallOrder[0]!);
    expect(parseStoreFinalizeUploadInput).toHaveBeenCalledWith({ version: null });
    expect(finalizeStoreUploadMock).toHaveBeenCalledWith(service, "upload-1", ACTOR_ID, parsed);
  });

  it("guards the product-image route before touching any image, and routes each verb to its own action", async () => {
    // Break caught: an unguarded image route would let any caller delete a published product's pictures,
    // and a shared handler could delete when the manager only meant to choose a different cover.
    vi.resetModules();
    const IMAGE_ID = "99999999-9999-4999-8999-999999999999";
    const createServerSupabase = vi.fn().mockResolvedValue({ session: true });
    const getStoreManagementApiAccess = vi.fn().mockResolvedValue({ error: "forbidden" });
    const createServiceSupabase = vi.fn();
    const setStoreItemCoverImageMock = vi.fn().mockResolvedValue(undefined);
    const deleteStoreItemImageMock = vi.fn().mockResolvedValue(undefined);
    vi.doMock("../lib/supabase/server.js", () => ({ createServerSupabase }));
    vi.doMock("../lib/supabase/service.js", () => ({ createServiceSupabase }));
    vi.doMock("../lib/admin/admin-access.js", () => ({ getStoreManagementApiAccess }));
    vi.doMock("../lib/store/asset-service.js", () => ({
      setStoreItemCoverImage: setStoreItemCoverImageMock,
      deleteStoreItemImage: deleteStoreItemImageMock,
    }));

    const route = await import("../app/api/admin/store/items/[id]/images/[assetId]/route.js");
    const params = { params: Promise.resolve({ id: ITEM_ID, assetId: IMAGE_ID }) };

    const denied = await route.DELETE(new Request("https://app.test/x", { method: "DELETE" }), params);
    expect(denied.status).toBe(403);
    expect(createServiceSupabase).not.toHaveBeenCalled();
    expect(deleteStoreItemImageMock).not.toHaveBeenCalled();

    const service = { service: true };
    getStoreManagementApiAccess.mockResolvedValue({ access: { userId: ACTOR_ID, role: "content_admin", canManageStore: true } });
    createServiceSupabase.mockReturnValue(service);

    const removed = await route.DELETE(new Request("https://app.test/x", { method: "DELETE" }), { params: Promise.resolve({ id: ITEM_ID, assetId: IMAGE_ID }) });
    expect(removed.status).toBe(200);
    expect(deleteStoreItemImageMock).toHaveBeenCalledWith(service, ITEM_ID, IMAGE_ID);
    expect(setStoreItemCoverImageMock).not.toHaveBeenCalled();

    const promoted = await route.PATCH(new Request("https://app.test/x", { method: "PATCH" }), { params: Promise.resolve({ id: ITEM_ID, assetId: IMAGE_ID }) });
    expect(promoted.status).toBe(200);
    expect(setStoreItemCoverImageMock).toHaveBeenCalledWith(service, ITEM_ID, IMAGE_ID);
    expect(deleteStoreItemImageMock).toHaveBeenCalledOnce();

    const malformed = await route.DELETE(new Request("https://app.test/x", { method: "DELETE" }), { params: Promise.resolve({ id: "not-a-uuid", assetId: IMAGE_ID }) });
    expect(malformed.status).toBe(400);
    expect(deleteStoreItemImageMock).toHaveBeenCalledOnce();
  });
});
