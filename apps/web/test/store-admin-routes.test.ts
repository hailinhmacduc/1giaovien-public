import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StoreCollectionInput, StoreItemInput } from "../lib/store/types.js";

const ROOT_ID = "11111111-1111-4111-8111-111111111111";
const REVIEWER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ITEM_ID = "22222222-2222-4222-8222-222222222222";
const CATEGORY_ID = "33333333-3333-4333-8333-333333333333";
const PREVIEW_ID = "44444444-4444-4444-8444-444444444444";
const DRAFT_VERSION_ID = "55555555-5555-4555-8555-555555555555";
const OLD_VERSION_ID = "66666666-6666-4666-8666-666666666666";
const DOWNLOAD_ID = "77777777-7777-4777-8777-777777777777";
const SECOND_ITEM_ID = "88888888-8888-4888-8888-888888888888";
const COLLECTION_ID = "99999999-9999-4999-8999-999999999999";

type Row = Record<string, unknown>;

const mocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
  createServiceSupabase: vi.fn(),
  getAdminPanelApiAccess: vi.fn(),
  getAdminManagementApiAccess: vi.fn(),
  getStoreManagementApiAccess: vi.fn(),
  withStoreTransaction: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: mocks.createServiceSupabase }));
vi.mock("../lib/admin/admin-access.js", () => ({
  getAdminPanelApiAccess: mocks.getAdminPanelApiAccess,
  getAdminManagementApiAccess: mocks.getAdminManagementApiAccess,
  getStoreManagementApiAccess: mocks.getStoreManagementApiAccess,
}));
vi.mock("../lib/store/postgres.js", () => ({ withStoreTransaction: mocks.withStoreTransaction }));

import {
  adminStoreErrorResponse,
  archiveStoreItem,
  deleteStoreItem,
  hideStoreItem,
  listAdminStore,
  getAdminStoreForm,
  upsertStoreCategory,
  parseBoundedJson,
  parseStoreBannerInput,
  parseStoreAdminItemInput,
  publishStoreItem,
  upsertStoreCollection,
  updateStoreItem,
} from "../lib/store/admin-service.js";
import { StoreError } from "../lib/store/errors.js";
import { GET as listItems, POST as createItem } from "../app/api/admin/store/items/route.js";
import { DELETE as deleteItemRoute, PATCH as updateItemRoute } from "../app/api/admin/store/items/[id]/route.js";
import { POST as publishItemRoute } from "../app/api/admin/store/items/[id]/publish/route.js";
import { POST as hideItemRoute } from "../app/api/admin/store/items/[id]/hide/route.js";
import { POST as archiveItemRoute } from "../app/api/admin/store/items/[id]/archive/route.js";
import { POST as upsertCategoryRoute } from "../app/api/admin/store/categories/route.js";
import { POST as upsertCollectionRoute } from "../app/api/admin/store/collections/route.js";
import { POST as upsertBannerRoute } from "../app/api/admin/store/banners/route.js";
import { PATCH as updateSettingsRoute } from "../app/api/admin/store/settings/route.js";

class MemoryQuery implements PromiseLike<{ data: unknown; error: Error | null }> {
  private operation: "select" | "insert" | "update" | "delete" | "upsert" = "select";
  private payload: Row | Row[] | null = null;
  private filters: Array<[string, unknown]> = [];
  private returning = false;

  constructor(private readonly database: MemoryService, private readonly tableName: string) {}

  select(_columns = "*") {
    if (this.operation !== "select") this.returning = true;
    return this;
  }

  insert(payload: Row | Row[]) {
    this.operation = "insert";
    this.payload = payload;
    return this;
  }

  upsert(payload: Row | Row[]) {
    this.operation = "upsert";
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

  in(column: string, values: unknown[]) {
    this.filters.push([column, new Set(values)]);
    return this;
  }

  order() { return this; }
  range() { return this; }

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
    const rows = this.database.table(this.tableName);
    const matches = (row: Row) => this.filters.every(([column, expected]) => (
      expected instanceof Set ? expected.has(row[column]) : row[column] === expected
    ));
    const selected = rows.filter(matches);
    if (this.operation === "select") return { data: selected.map((row) => ({ ...row })), error: null };
    if (this.operation === "insert") {
      const inserted = (Array.isArray(this.payload) ? this.payload : [this.payload!]).map((row, index) => ({
        id: row.id ?? (this.tableName === "store_items" ? ITEM_ID : `inserted-${index}`),
        created_at: row.created_at ?? "2026-09-04T00:00:00.000Z",
        updated_at: row.updated_at ?? "2026-09-04T00:00:00.000Z",
        ...row,
      }));
      rows.push(...inserted);
      return { data: this.returning ? inserted.map((row) => ({ ...row })) : null, error: null };
    }
    if (this.operation === "upsert") {
      const values = Array.isArray(this.payload) ? this.payload : [this.payload!];
      for (const value of values) {
        const existing = rows.find((row) => (value.id && row.id === value.id) || (value.key && row.key === value.key));
        if (existing) Object.assign(existing, value);
        else rows.push({ ...value });
      }
      return { data: this.returning ? values.map((row) => ({ ...row })) : null, error: null };
    }
    if (this.operation === "update") {
      for (const row of selected) Object.assign(row, this.payload);
      return { data: this.returning ? selected.map((row) => ({ ...row })) : null, error: null };
    }
    this.database.tables.set(this.tableName, rows.filter((row) => !matches(row)));
    return { data: this.returning ? selected.map((row) => ({ ...row })) : null, error: null };
  }
}

class MemoryService {
  readonly tables = new Map<string, Row[]>();

  constructor(initial: Record<string, Row[]> = {}) {
    for (const table of [
      "store_categories", "store_items", "store_item_versions", "store_assets", "store_item_contacts",
      "store_settings", "store_banners", "store_featured_collections", "store_featured_collection_items", "store_item_stats",
    ]) this.tables.set(table, (initial[table] ?? []).map((row) => ({ ...row })));
  }

  table(name: string): Row[] {
    const rows = this.tables.get(name);
    if (!rows) throw new Error(`unknown table ${name}`);
    return rows;
  }

  from(name: string) { return new MemoryQuery(this, name); }
  async rpc(name: string) {
    if (name !== "admin_store_page") throw new Error(`unexpected RPC ${name}`);
    return { data: { itemIds: this.table("store_items").map(item => item.id), total: this.table("store_items").length, summary: { total: this.table("store_items").length, published: 0, downloads: 0 } }, error: null };
  }
}

class MemoryTransaction {
  item: Row;
  category: Row;
  assets: Row[];
  versions: Row[];
  contact: Row | null;
  settings: Row | null;
  collection: Row | null;
  collectionItems: Row[];
  placements: Row[];
  banners: Row[];
  events: Row[];
  readonly queryLog: Array<{ sql: string; values: unknown[] }> = [];
  readonly failContactWrite: boolean;
  readonly failPlacementInsert: boolean;
  deleted = false;

  constructor(overrides: {
    item?: Partial<Row>;
    category?: Partial<Row>;
    assets?: Row[];
    versions?: Row[];
    contact?: Row | null;
    settings?: Row | null;
    collection?: Row | null;
    collectionItems?: Row[];
    placements?: Row[];
    banners?: Row[];
    events?: Row[];
    failContactWrite?: boolean;
    failPlacementInsert?: boolean;
  } = {}) {
    this.item = itemRow(overrides.item);
    this.category = { id: CATEGORY_ID, key: "MINI_GAME", item_type: "MINI_APP", is_active: true, ...overrides.category };
    this.assets = overrides.assets ?? [];
    this.versions = overrides.versions ?? [];
    this.contact = overrides.contact ?? null;
    this.settings = overrides.settings ?? null;
    this.collection = overrides.collection === undefined ? null : overrides.collection;
    this.collectionItems = (overrides.collectionItems ?? []).map((row) => ({ ...row }));
    this.placements = overrides.placements ?? [];
    this.banners = overrides.banners ?? [];
    this.events = overrides.events ?? [];
    this.failContactWrite = overrides.failContactWrite === true;
    this.failPlacementInsert = overrides.failPlacementInsert === true;
  }

  async query(sql: string, values: unknown[] = []) {
    const normalized = sql.replace(/\s+/gu, " ").trim().toLowerCase();
    this.queryLog.push({ sql: normalized, values: structuredClone(values) });
    if (normalized.includes("from public.store_items item") && normalized.includes("where item.id = $1::uuid") && normalized.includes("for update")) {
      return { rows: this.deleted || this.item.id !== values[0] ? [] : [{ ...this.item }], rowCount: this.deleted ? 0 : 1 };
    }
    if (normalized.includes("from public.store_items item") && normalized.includes("any($1::uuid[])") && normalized.includes("for update")) {
      const ids = values[0] as string[];
      const rows = this.collectionItems.filter((item) => ids.includes(String(item.id))).sort((left, right) => String(left.id).localeCompare(String(right.id)));
      return { rows: rows.map((row) => ({ ...row })), rowCount: rows.length };
    }
    if (normalized.includes("from public.store_categories")) return { rows: [{ ...this.category }], rowCount: 1 };
    if (normalized.includes("from public.store_assets") && normalized.includes("id = $2")) {
      const row = this.assets.find((asset) => asset.id === values[1]);
      return { rows: row ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
    }
    if (normalized.includes("from public.store_item_versions") && normalized.includes("id = $2")) {
      const row = this.versions.find((version) => version.id === values[1]);
      return { rows: row ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
    }
    if (normalized.includes("from public.store_item_versions") && normalized.includes("status = 'published'")) {
      const row = this.versions.find((version) => version.item_id === values[0] && version.status === "PUBLISHED");
      return { rows: row ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
    }
    if (normalized.startsWith("select") && normalized.includes("from public.store_item_contacts")) return { rows: this.contact ? [{ ...this.contact }] : [], rowCount: this.contact ? 1 : 0 };
    if (normalized.startsWith("select") && normalized.includes("from public.store_settings")) return { rows: this.settings ? [{ ...this.settings }] : [], rowCount: this.settings ? 1 : 0 };
    if (normalized.includes("from public.store_featured_collections") && normalized.includes("for update")) {
      const row = this.collection?.id === values[0] ? this.collection : null;
      return { rows: row ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
    }
    if (normalized.includes("from public.store_item_versions") && normalized.includes("status <> 'draft'")) {
      const rows = this.versions.filter((version) => version.status !== "DRAFT" || version.published_at !== null);
      return { rows, rowCount: rows.length };
    }
    if (normalized.includes("from public.store_events")) return { rows: this.events.slice(0, 1), rowCount: Math.min(this.events.length, 1) };
    if (normalized.startsWith("update public.store_item_versions") && normalized.includes("status = 'archived'")) {
      for (const version of this.versions) {
        if (version.item_id === values[0] && version.status === "PUBLISHED" && version.id !== values[1]) version.status = "ARCHIVED";
      }
      return { rows: [], rowCount: 1 };
    }
    if (normalized.startsWith("update public.store_item_versions") && normalized.includes("status = 'published'")) {
      const version = this.versions.find((candidate) => candidate.id === values[1]);
      if (version) Object.assign(version, { status: "PUBLISHED", published_by: values[2], published_at: expect.anything() });
      return { rows: version ? [{ ...version }] : [], rowCount: version ? 1 : 0 };
    }
    if (normalized.startsWith("update public.store_items") && normalized.includes("set category_id = $2::uuid")) {
      Object.assign(this.item, {
        category_id: values[1], slug: values[2], item_type: values[3], access_type: values[4], title: values[5], summary: values[6],
        description_markdown: values[7], badge_label: values[8], tags: values[9], education_levels: values[10], subjects: values[11],
        grade_levels: values[12], price_amount: values[13], demo_video_url: values[14], website_url: values[15],
        external_access_url: values[16], primary_preview_asset_id: values[17], sort_order: values[18], updated_by: values[19],
      });
      return { rows: [{ ...this.item }], rowCount: 1 };
    }
    if (normalized.startsWith("update public.store_items") && normalized.includes("lifecycle_state = 'published'")) {
      Object.assign(this.item, { lifecycle_state: "PUBLISHED", published_by: values[1], published_at: this.item.published_at ?? "2026-09-04T00:00:00.000Z", updated_by: values[1] });
      return { rows: [{ ...this.item }], rowCount: 1 };
    }
    if (normalized.startsWith("update public.store_items") && normalized.includes("lifecycle_state = 'hidden'")) {
      Object.assign(this.item, { lifecycle_state: "HIDDEN", updated_by: values[1] });
      return { rows: [{ ...this.item }], rowCount: 1 };
    }
    if (normalized.startsWith("update public.store_items") && normalized.includes("lifecycle_state = 'archived'")) {
      Object.assign(this.item, { lifecycle_state: "ARCHIVED", updated_by: values[1] });
      return { rows: [{ ...this.item }], rowCount: 1 };
    }
    if (normalized.startsWith("delete from public.store_item_contacts")) {
      this.contact = null;
      return { rows: [], rowCount: 1 };
    }
    if (normalized.startsWith("insert into public.store_item_contacts")) {
      if (this.failContactWrite) throw new Error("contact write failed");
      this.contact = {
        item_id: values[0], channel: "ZALO", destination_url: values[1], button_label: values[2], phone: values[3],
        price_label: values[4], turnaround_label: values[5], support_hours: values[6],
        use_global_fallback: values[7], updated_by: values[8],
      };
      return { rows: [{ ...this.contact }], rowCount: 1 };
    }
    if (normalized.startsWith("update public.store_featured_collections")) {
      if (!this.collection || this.collection.id !== values[0]) return { rows: [], rowCount: 0 };
      Object.assign(this.collection, {
        key: values[1], title: values[2], is_active: values[3], active_from: values[4], active_until: values[5], updated_by: values[6],
      });
      return { rows: [{ ...this.collection }], rowCount: 1 };
    }
    if (normalized.startsWith("insert into public.store_featured_collections")) {
      this.collection = {
        id: COLLECTION_ID, key: values[0], title: values[1], is_active: values[2], active_from: values[3], active_until: values[4],
        created_by: values[5], updated_by: values[5],
      };
      return { rows: [{ ...this.collection }], rowCount: 1 };
    }
    if (normalized.startsWith("delete from public.store_featured_collection_items")) {
      if (normalized.includes("collection_id")) this.placements = this.placements.filter((placement) => placement.collection_id !== values[0]);
      else this.placements = this.placements.filter((placement) => placement.item_id !== values[0]);
      return { rows: [], rowCount: 1 };
    }
    if (normalized.startsWith("insert into public.store_featured_collection_items")) {
      if (this.failPlacementInsert) throw new Error("placement insert failed");
      this.placements.push(...(values[1] as string[]).map((itemId, position) => ({
        collection_id: values[0], item_id: itemId, position, created_by: values[2],
      })));
      return { rows: [], rowCount: (values[1] as string[]).length };
    }
    if (normalized.startsWith("update public.store_banners") && normalized.includes("is_active = false")) {
      if (!normalized.includes("any($1::text[])") || !normalized.includes("updated_by = $2::uuid")
        || values.length !== 2 || values[1] !== ROOT_ID) {
        throw new Error("banner cleanup must use typed href and actor parameters");
      }
      const hrefs = values[0] as string[];
      for (const banner of this.banners) if (hrefs.includes(String(banner.cta_href))) banner.is_active = false;
      return { rows: [], rowCount: 1 };
    }
    if (normalized.startsWith("delete from public.store_items")) {
      this.deleted = true;
      return { rows: [{ id: this.item.id }], rowCount: 1 };
    }
    throw new Error(`unhandled SQL in test double: ${normalized}`);
  }
}

async function runMemoryTransaction<T>(transaction: MemoryTransaction, work: () => Promise<T>): Promise<T> {
  const snapshot = structuredClone({
    item: transaction.item,
    category: transaction.category,
    assets: transaction.assets,
    versions: transaction.versions,
    contact: transaction.contact,
    settings: transaction.settings,
    collection: transaction.collection,
    collectionItems: transaction.collectionItems,
    placements: transaction.placements,
    banners: transaction.banners,
    events: transaction.events,
    deleted: transaction.deleted,
  });
  try {
    return await work();
  } catch (error) {
    transaction.item = snapshot.item;
    transaction.category = snapshot.category;
    transaction.assets = snapshot.assets;
    transaction.versions = snapshot.versions;
    transaction.contact = snapshot.contact;
    transaction.settings = snapshot.settings;
    transaction.collection = snapshot.collection;
    transaction.collectionItems = snapshot.collectionItems;
    transaction.placements = snapshot.placements;
    transaction.banners = snapshot.banners;
    transaction.events = snapshot.events;
    transaction.deleted = snapshot.deleted;
    throw error;
  }
}

function validItem(overrides: Partial<StoreItemInput> = {}): StoreItemInput {
  return {
    categoryId: CATEGORY_ID,
    slug: "vong-quay-may-man",
    itemType: "MINI_APP",
    accessType: "FREE",
    title: "Vòng quay may mắn",
    summary: "Mini game dùng ngay trong lớp học.",
    descriptionMarkdown: "# Cách sử dụng",
    badgeLabel: null,
    tags: ["Trò chơi"],
    educationLevels: ["Tiểu học"],
    subjects: ["Toán"],
    gradeLevels: ["Lớp 1"],
    primaryPreviewAssetId: PREVIEW_ID,
    sortOrder: 10,
    ...overrides,
  };
}

function guidedItem(overrides: Partial<StoreItemInput> = {}): StoreItemInput {
  return validItem({
    priceAmount: 125_000,
    demoVideoUrl: "https://www.youtube.com/watch?v=guided-demo",
    websiteUrl: "https://example.edu.vn/guided-product",
    externalAccessUrl: "https://docs.google.com/spreadsheets/d/guided/edit#gid=0",
    ...overrides,
  });
}

function itemRow(overrides: Partial<Row> = {}): Row {
  return {
    id: ITEM_ID,
    category_id: CATEGORY_ID,
    slug: "vong-quay-may-man",
    item_type: "MINI_APP",
    access_type: "FREE",
    lifecycle_state: "DRAFT",
    title: "Vòng quay may mắn",
    summary: "Mini game dùng ngay trong lớp học.",
    description_markdown: "# Cách sử dụng",
    badge_label: null,
    tags: ["Trò chơi"],
    education_levels: ["Tiểu học"],
    subjects: ["Toán"],
    grade_levels: ["Lớp 1"],
    primary_preview_asset_id: PREVIEW_ID,
    published_at: null,
    published_by: null,
    created_by: ROOT_ID,
    updated_by: ROOT_ID,
    sort_order: 10,
    created_at: "2026-09-04T00:00:00.000Z",
    updated_at: "2026-09-04T00:00:00.000Z",
    ...overrides,
  };
}

function validPreview(overrides: Partial<Row> = {}): Row {
  return {
    id: PREVIEW_ID,
    item_id: ITEM_ID,
    version_id: null,
    asset_kind: "PRIMARY_PREVIEW",
    bucket: "store-public-previews",
    object_path: `${ITEM_ID}/${PREVIEW_ID}/${"a".repeat(64)}.webp`,
    mime_type: "image/webp",
    byte_size: 1024,
    sha256: "a".repeat(64),
    validation_state: "VALID",
    validation_report: { code: "VALID", sourceSha256: "b".repeat(64) },
    ...overrides,
  };
}

function validDownload(overrides: Partial<Row> = {}): Row {
  return {
    id: DOWNLOAD_ID,
    item_id: ITEM_ID,
    version_id: DRAFT_VERSION_ID,
    asset_kind: "DOWNLOAD",
    bucket: "store-private-downloads",
    object_path: `${ITEM_ID}/${DRAFT_VERSION_ID}/${"c".repeat(64)}-mini-app.zip`,
    original_filename: "mini-app.zip",
    mime_type: "application/zip",
    byte_size: 2048,
    sha256: "c".repeat(64),
    validation_state: "VALID",
    validation_report: { code: "VALID", sourceSha256: "c".repeat(64), fileCount: 2, expandedBytes: 4096 },
    ...overrides,
  };
}

function validVersion(overrides: Partial<Row> = {}): Row {
  return {
    id: DRAFT_VERSION_ID,
    item_id: ITEM_ID,
    version_label: "1.0.0",
    version_number: 2,
    status: "DRAFT",
    entrypoint: "index.html",
    file_format: "ZIP",
    compatibility: { allowed_connect_origins: [] },
    download_asset_id: DOWNLOAD_ID,
    demo_prefix: `${ITEM_ID}/${DRAFT_VERSION_ID}/`,
    published_at: null,
    published_by: null,
    ...overrides,
  };
}

function validCollection(overrides: Partial<StoreCollectionInput> = {}): StoreCollectionInput {
  return {
    id: COLLECTION_ID,
    key: "WEEKLY",
    title: "Nổi bật tuần này",
    isActive: true,
    activeFrom: null,
    activeUntil: null,
    itemIds: [SECOND_ITEM_ID, ITEM_ID],
    ...overrides,
  };
}

function publishedMiniTransaction(overrides: ConstructorParameters<typeof MemoryTransaction>[0] = {}) {
  return new MemoryTransaction({
    item: { lifecycle_state: "PUBLISHED", published_at: "2026-09-04T00:00:00.000Z" },
    assets: [validPreview(), validDownload()],
    versions: [validVersion({ status: "PUBLISHED", published_at: "2026-09-04T00:00:00.000Z" })],
    ...overrides,
  });
}

let service: MemoryService;

beforeEach(() => {
  vi.clearAllMocks();
  service = new MemoryService({
    store_categories: [{ id: CATEGORY_ID, key: "MINI_GAME", name: "Mini Game", description: null, icon_key: "gamepad", item_type: "MINI_APP", sort_order: 1, is_active: true }],
  });
  const tx = new MemoryTransaction();
  mocks.createServerSupabase.mockResolvedValue({});
  mocks.createServiceSupabase.mockReturnValue(service);
  mocks.getAdminPanelApiAccess.mockResolvedValue({ access: { userId: ROOT_ID, role: "content_admin", canManagePlatform: true } });
  mocks.getAdminManagementApiAccess.mockResolvedValue({ access: { userId: ROOT_ID, role: "content_admin", canManagePlatform: true } });
  mocks.getStoreManagementApiAccess.mockResolvedValue({ access: { userId: ROOT_ID, role: "content_admin", canManagePlatform: true, canManageStore: true } });
  mocks.withStoreTransaction.mockImplementation((work: (client: MemoryTransaction) => unknown) => work(tx));
});

describe("Admin Store route boundary", () => {
  it("lets a reviewer create Store content through the Store-only mutation guard", async () => {
    mocks.getAdminPanelApiAccess.mockResolvedValue({ access: { userId: REVIEWER_ID, role: "content_reviewer", canManagePlatform: false, canManageStore: true } });
    mocks.getAdminManagementApiAccess.mockResolvedValue({ error: "forbidden" });
    mocks.getStoreManagementApiAccess.mockResolvedValue({ access: { userId: REVIEWER_ID, role: "content_reviewer", canManagePlatform: false, canManageStore: true } });

    const response = await createItem(new Request("https://app.test/api/admin/store/items", {
      method: "POST",
      body: JSON.stringify(validItem()),
    }));

    expect(response.status).toBe(201);
    expect(mocks.getStoreManagementApiAccess).toHaveBeenCalledOnce();
    expect(mocks.getAdminManagementApiAccess).not.toHaveBeenCalled();
  });

  it("lets a reviewer publish a validated Store item", async () => {
    mocks.getStoreManagementApiAccess.mockResolvedValue({ access: { userId: REVIEWER_ID, role: "content_reviewer", canManagePlatform: false, canManageStore: true } });
    const transaction = new MemoryTransaction({ assets: [validPreview(), validDownload()], versions: [validVersion()] });
    mocks.withStoreTransaction.mockImplementationOnce((work: (client: MemoryTransaction) => unknown) => work(transaction));

    const response = await publishItemRoute(new Request("https://app.test/api/admin/store/items/22222222-2222-4222-8222-222222222222/publish", {
      method: "POST",
      body: JSON.stringify({ versionId: DRAFT_VERSION_ID }),
    }), { params: Promise.resolve({ id: ITEM_ID }) });

    expect(response.status).toBe(200);
    expect(transaction.item).toMatchObject({ lifecycle_state: "PUBLISHED", published_by: REVIEWER_ID });
    expect(mocks.getAdminManagementApiAccess).not.toHaveBeenCalled();
  });

  it("allows reviewer GET and Store mutation through the Store-only guard", async () => {
    // Break caught: a reviewer may inspect the CMS but must not be accidentally routed through the root-only platform guard.
    mocks.getAdminPanelApiAccess.mockResolvedValue({ access: { userId: REVIEWER_ID, role: "content_reviewer", canManagePlatform: false, canManageStore: true } });
    mocks.getAdminManagementApiAccess.mockResolvedValue({ error: "forbidden" });
    mocks.getStoreManagementApiAccess.mockResolvedValue({ access: { userId: REVIEWER_ID, role: "content_reviewer", canManagePlatform: false, canManageStore: true } });
    const read = await listItems(new Request("https://app.test/api/admin/store/items"));
    expect(read.status).toBe(200);

    const created = await createItem(new Request("https://app.test/api/admin/store/items", { method: "POST", body: JSON.stringify(validItem()) }));
    expect(created.status).toBe(201);
    expect(mocks.getStoreManagementApiAccess).toHaveBeenCalledOnce();
    expect(mocks.getAdminManagementApiAccess).not.toHaveBeenCalled();
  });

  it("forbids a teacher GET before constructing the service-role client", async () => {
    // Break caught: relying on hidden Admin navigation would still expose private CMS inspection data by direct URL.
    mocks.getAdminPanelApiAccess.mockResolvedValue({ error: "forbidden" });
    const response = await listItems(new Request("https://app.test/api/admin/store/items"));
    expect(response.status).toBe(403);
    expect(mocks.createServiceSupabase).not.toHaveBeenCalled();
  });

  it("creates a draft for the root Admin after strict bounded parsing", async () => {
    // Break caught: constructing privileged dependencies before validation or dropping the actor id weakens the root-only boundary.
    const response = await createItem(new Request("https://app.test/api/admin/store/items", {
      method: "POST",
      body: JSON.stringify(validItem()),
    }));
    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({ item: { id: ITEM_ID, lifecycleState: "DRAFT", title: "Vòng quay may mắn" } });
  });

  it("persists guided entry metadata from POST in the created item", async () => {
    // Break caught: accepting the fields at the route but dropping them from the privileged insert loses Admin-authored presentation metadata.
    const response = await createItem(new Request("https://app.test/api/admin/store/items", {
      method: "POST",
      body: JSON.stringify(guidedItem()),
    }));

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      item: {
        priceAmount: 125_000,
        demoVideoUrl: "https://www.youtube.com/watch?v=guided-demo",
        websiteUrl: "https://example.edu.vn/guided-product",
      },
    });
    expect(service.table("store_items")[0]).toMatchObject({
      price_amount: 125_000,
      demo_video_url: "https://www.youtube.com/watch?v=guided-demo",
      website_url: "https://example.edu.vn/guided-product",
      external_access_url: "https://docs.google.com/spreadsheets/d/guided/edit#gid=0",
    });
  });

  it("persists guided entry metadata from PATCH in the transactional item update", async () => {
    // Break caught: omitting a new SQL parameter during update leaves a stale public product presentation after an Admin save.
    const transaction = new MemoryTransaction();
    mocks.withStoreTransaction.mockImplementationOnce((work: (client: MemoryTransaction) => unknown) => work(transaction));

    const response = await updateItemRoute(new Request(`https://app.test/api/admin/store/items/${ITEM_ID}`, {
      method: "PATCH",
      body: JSON.stringify(guidedItem({ priceAmount: 250_000, websiteUrl: "https://example.edu.vn/updated", externalAccessUrl: "https://docs.google.com/spreadsheets/d/updated/edit" })),
    }), { params: Promise.resolve({ id: ITEM_ID }) });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      item: { priceAmount: 250_000, demoVideoUrl: "https://www.youtube.com/watch?v=guided-demo", websiteUrl: "https://example.edu.vn/updated", externalAccessUrl: "https://docs.google.com/spreadsheets/d/updated/edit" },
    });
    expect(transaction.item).toMatchObject({
      price_amount: 250_000,
      demo_video_url: "https://www.youtube.com/watch?v=guided-demo",
      website_url: "https://example.edu.vn/updated",
      external_access_url: "https://docs.google.com/spreadsheets/d/updated/edit",
    });
  });

  it("lets a reviewer PATCH guided Store metadata through the Store-only mutation guard", async () => {
    // Break caught: a reviewer allowed to create content but denied the corresponding edit cannot complete the CMS workflow.
    mocks.getStoreManagementApiAccess.mockResolvedValue({ access: { userId: REVIEWER_ID, role: "content_reviewer", canManagePlatform: false, canManageStore: true } });
    const transaction = new MemoryTransaction();
    mocks.withStoreTransaction.mockImplementationOnce((work: (client: MemoryTransaction) => unknown) => work(transaction));

    const response = await updateItemRoute(new Request(`https://app.test/api/admin/store/items/${ITEM_ID}`, {
      method: "PATCH",
      body: JSON.stringify(guidedItem()),
    }), { params: Promise.resolve({ id: ITEM_ID }) });

    expect(response.status).toBe(200);
    expect(transaction.item.updated_by).toBe(REVIEWER_ID);
    expect(mocks.getAdminManagementApiAccess).not.toHaveBeenCalled();
  });

  it("forbids non-managers from POST and PATCH before Store mutation work", async () => {
    // Break caught: direct requests must not bypass the server-side Store management guard.
    mocks.getStoreManagementApiAccess.mockResolvedValue({ error: "forbidden" });

    const created = await createItem(new Request("https://app.test/api/admin/store/items", {
      method: "POST",
      body: JSON.stringify(guidedItem()),
    }));
    const updated = await updateItemRoute(new Request(`https://app.test/api/admin/store/items/${ITEM_ID}`, {
      method: "PATCH",
      body: JSON.stringify(guidedItem()),
    }), { params: Promise.resolve({ id: ITEM_ID }) });

    expect(created.status).toBe(403);
    expect(updated.status).toBe(403);
    expect(mocks.createServiceSupabase).not.toHaveBeenCalled();
    expect(mocks.withStoreTransaction).not.toHaveBeenCalled();
  });

  it("rejects an invalid supplied Service contact without echoing its phone", async () => {
    // Break caught: permissive Admin parsing would persist malformed contact coordinates for a public service CTA.
    const response = await createItem(new Request("https://app.test/api/admin/store/items", {
      method: "POST",
      body: JSON.stringify({
        ...guidedItem({ itemType: "SERVICE", accessType: "CONTACT" }),
        contact: {
          destinationUrl: "https://example.com/not-zalo",
          buttonLabel: "Liên hệ",
          phone: "invalid-phone",
          priceLabel: null,
          turnaroundLabel: null,
          supportHours: null,
          useGlobalFallback: false,
        },
      }),
    }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "STORE_INVALID_INPUT" } });
  });

  it("rejects a malformed phone beside a valid Zalo URL with safe field attribution and no echo", async () => {
    // Break caught: combining invalid Zalo and phone did not independently prove phone rejection or safe response shaping.
    const rawPhone = "private-phone-value";
    const response = await createItem(new Request("https://app.test/api/admin/store/items", {
      method: "POST",
      body: JSON.stringify({
        ...guidedItem({ itemType: "SERVICE", accessType: "CONTACT" }),
        contact: {
          destinationUrl: "https://zalo.me/84901234567",
          buttonLabel: "Liên hệ",
          phone: rawPhone,
          priceLabel: null,
          turnaroundLabel: null,
          supportHours: null,
          useGlobalFallback: false,
        },
      }),
    }));

    expect(response.status).toBe(400);
    const payload = await response.json();
    expect(payload).toEqual({ error: { code: "STORE_INVALID_INPUT", message: "STORE_INVALID_INPUT", field: "phone" } });
    expect(JSON.stringify(payload)).not.toContain(rawPhone);
    expect(mocks.createServiceSupabase).not.toHaveBeenCalled();
  });

  it("rejects oversized bodies before JSON.parse or privileged client construction", async () => {
    // Break caught: parsing first lets an oversized Admin payload consume JSON parser work before the limit is enforced.
    const parse = vi.spyOn(JSON, "parse");
    try {
      const response = await createItem(new Request("https://app.test/api/admin/store/items", {
        method: "POST",
        body: `{"title":"${"x".repeat(70_000)}"}`,
      }));
      expect(response.status).toBe(400);
      expect(parse).not.toHaveBeenCalled();
      expect(mocks.createServiceSupabase).not.toHaveBeenCalled();
    } finally {
      parse.mockRestore();
    }
  });

  it("runs root item and collection mutations through PostgreSQL transactions without a service-role client", async () => {
    // Break caught: switching the service functions to PoolClient is ineffective if either route still constructs PostgREST writes.
    const itemTransaction = new MemoryTransaction();
    mocks.withStoreTransaction.mockImplementationOnce((work: (client: MemoryTransaction) => Promise<unknown>) => (
      runMemoryTransaction(itemTransaction, () => work(itemTransaction))
    ));
    const itemResponse = await updateItemRoute(new Request("https://app.test/api/admin/store/items/item", {
      method: "PATCH",
      body: JSON.stringify(validItem({ title: "Tiêu đề nguyên tử" })),
    }), { params: Promise.resolve({ id: ITEM_ID }) });
    expect(itemResponse.status).toBe(200);
    await expect(itemResponse.json()).resolves.toMatchObject({ item: { title: "Tiêu đề nguyên tử" } });

    const collectionTransaction = new MemoryTransaction();
    mocks.withStoreTransaction.mockImplementationOnce((work: (client: MemoryTransaction) => Promise<unknown>) => (
      runMemoryTransaction(collectionTransaction, () => work(collectionTransaction))
    ));
    const collectionResponse = await upsertCollectionRoute(new Request("https://app.test/api/admin/store/collections", {
      method: "POST",
      body: JSON.stringify(validCollection({ id: null, itemIds: [] })),
    }));
    expect(collectionResponse.status).toBe(201);
    await expect(collectionResponse.json()).resolves.toMatchObject({ collection: { id: COLLECTION_ID, title: "Nổi bật tuần này" } });
    expect(mocks.createServiceSupabase).not.toHaveBeenCalled();
  });
});

describe("Admin Store publication lifecycle", () => {
  it("requires only the product cover before an ordinary attachment-free product can be published", async () => {
    // Break caught: adding an unneeded executable-version/demo contract makes a normal ecommerce product impossible to publish.
    const tx = new MemoryTransaction({ item: { primary_preview_asset_id: null } });
    await expect(publishStoreItem(tx as never, ITEM_ID, ROOT_ID, null)).rejects.toMatchObject({
      code: "STORE_PUBLISH_BLOCKED",
      details: ["PRIMARY_PREVIEW_REQUIRED"],
    });
  });

  it.each([
    ["PAID_FUTURE is not publishable", { item: { access_type: "PAID_FUTURE" }, assets: [validPreview()], versions: [validVersion(),], blocker: "PAID_FUTURE_NOT_PUBLISHABLE" }],
    ["the category is inactive", { category: { is_active: false }, assets: [validPreview(), validDownload()], versions: [validVersion()], blocker: "CATEGORY_INACTIVE" }],
    ["the preview belongs to another item", { assets: [validPreview({ item_id: "88888888-8888-4888-8888-888888888888" }), validDownload()], versions: [validVersion()], blocker: "PRIMARY_PREVIEW_INVALID" }],
    ["the preview checksum and path disagree", { assets: [validPreview({ sha256: "d".repeat(64) }), validDownload()], versions: [validVersion()], blocker: "PRIMARY_PREVIEW_INVALID" }],
    ["the download is quarantined", { assets: [validPreview(), validDownload({ validation_state: "QUARANTINED" })], versions: [validVersion()], blocker: "DOWNLOAD_ASSET_INVALID" }],
    ["the version points at another item's download", { assets: [validPreview(), validDownload({ item_id: "88888888-8888-4888-8888-888888888888" })], versions: [validVersion()], blocker: "DOWNLOAD_ASSET_INVALID" }],
  ])("blocks publication when %s", async (_label, fixture) => {
    // Break caught: checking only foreign-key existence permits inactive, cross-item, or checksum-drifted assets.
    const tx = new MemoryTransaction(fixture);
    await expect(publishStoreItem(tx as never, ITEM_ID, ROOT_ID, DRAFT_VERSION_ID)).rejects.toMatchObject({
      code: "STORE_PUBLISH_BLOCKED",
      details: expect.arrayContaining([fixture.blocker]),
    });
  });

  it("archives the previous published version only when selecting a new valid current version", async () => {
    // Break caught: publishing before archiving violates the one-current-version index; archiving the selected version loses the release.
    const old = validVersion({ id: OLD_VERSION_ID, status: "PUBLISHED", version_number: 1, published_at: "2026-09-03T00:00:00.000Z" });
    const tx = new MemoryTransaction({ assets: [validPreview(), validDownload()], versions: [old, validVersion()] });

    const published = await publishStoreItem(tx as never, ITEM_ID, ROOT_ID, DRAFT_VERSION_ID);

    expect(published.lifecycleState).toBe("PUBLISHED");
    expect(tx.versions.find((version) => version.id === OLD_VERSION_ID)?.status).toBe("ARCHIVED");
    expect(tx.versions.find((version) => version.id === DRAFT_VERSION_ID)).toMatchObject({ status: "PUBLISHED", published_by: ROOT_ID });
    expect(tx.item).toMatchObject({ lifecycle_state: "PUBLISHED", published_by: ROOT_ID, updated_by: ROOT_ID });
  });

  it("publishes a Service without synthesizing a contact row", async () => {
    // Break caught: retaining the old contact-presence blocker prevents valid presentation-only services from publishing.
    const contactless = new MemoryTransaction({
      item: { item_type: "SERVICE", access_type: "CONTACT", price_amount: 125_000, demo_video_url: "https://www.youtube.com/watch?v=guided-demo" },
      category: { item_type: "SERVICE" },
      assets: [validPreview()],
    });

    await expect(publishStoreItem(contactless as never, ITEM_ID, ROOT_ID, null)).resolves.toMatchObject({ lifecycleState: "PUBLISHED" });
    expect(contactless.contact).toBeNull();
  });

  it("retains valid existing Service contacts without requiring a global fallback", async () => {
    // Break caught: publishing an existing valid contact must not manufacture a settings dependency.
    const direct = new MemoryTransaction({
      item: { item_type: "SERVICE", access_type: "CONTACT" },
      category: { item_type: "SERVICE" },
      assets: [validPreview()],
      contact: { channel: "ZALO", destination_url: "https://zalo.me/84901234567", use_global_fallback: false },
    });
    await expect(publishStoreItem(direct as never, ITEM_ID, ROOT_ID, null)).resolves.toMatchObject({ lifecycleState: "PUBLISHED" });

    const fallback = new MemoryTransaction({
      item: { item_type: "SERVICE", access_type: "CONTACT" },
      category: { item_type: "SERVICE" },
      assets: [validPreview()],
      contact: { channel: "ZALO", destination_url: "https://example.com/unsafe", use_global_fallback: true },
      settings: { global_zalo_url: "https://zalo.me/84907654321" },
    });
    await expect(publishStoreItem(fallback as never, ITEM_ID, ROOT_ID, null)).resolves.toMatchObject({ lifecycleState: "PUBLISHED" });
  });

  it("removes placements and deactivates only item-targeting same-origin banners while hiding or archiving", async () => {
    // Break caught: changing lifecycle alone leaves hidden items promoted through active curation records.
    const fixture = {
      item: { lifecycle_state: "PUBLISHED" },
      placements: [{ item_id: ITEM_ID, collection_id: "weekly" }],
      banners: [
        { id: "item-banner", cta_href: "/store/vong-quay-may-man", is_active: true },
        { id: "item-id-banner", cta_href: `/store/${ITEM_ID}`, is_active: true },
        { id: "item-trailing-banner", cta_href: "/store/vong-quay-may-man/", is_active: true },
        { id: "home-banner", cta_href: "/store", is_active: true },
      ],
    };
    const hidden = new MemoryTransaction(fixture);
    await hideStoreItem(hidden as never, ITEM_ID, ROOT_ID);
    expect(hidden.item.lifecycle_state).toBe("HIDDEN");
    expect(hidden.placements).toEqual([]);
    expect(hidden.banners).toEqual([
      expect.objectContaining({ id: "item-banner", is_active: false }),
      expect.objectContaining({ id: "item-id-banner", is_active: false }),
      expect.objectContaining({ id: "item-trailing-banner", is_active: false }),
      expect.objectContaining({ id: "home-banner", is_active: true }),
    ]);

    const archived = new MemoryTransaction({ ...fixture, item: { lifecycle_state: "HIDDEN" } });
    await archiveStoreItem(archived as never, ITEM_ID, ROOT_ID);
    expect(archived.item.lifecycle_state).toBe("ARCHIVED");
    expect(archived.placements).toEqual([]);
    expect(archived.banners[0]?.is_active).toBe(false);
  });

  it("deletes only never-published event-free drafts and freezes archived metadata mutation", async () => {
    // Break caught: deleting published history or editing an archive destroys the lifecycle audit trail.
    const deletable = new MemoryTransaction({ item: { lifecycle_state: "DRAFT", published_at: null }, versions: [validVersion()] });
    await deleteStoreItem(deletable as never, ITEM_ID, ROOT_ID);
    expect(deletable.deleted).toBe(true);

    const historical = new MemoryTransaction({
      item: { lifecycle_state: "DRAFT", published_at: "2026-09-01T00:00:00.000Z" },
      versions: [validVersion({ status: "ARCHIVED", published_at: "2026-09-01T00:00:00.000Z" })],
      events: [{ id: "event-1" }],
    });
    await expect(deleteStoreItem(historical as never, ITEM_ID, ROOT_ID)).rejects.toMatchObject({ code: "STORE_PUBLISH_BLOCKED" });
    expect(historical.deleted).toBe(false);

    const archivedMetadata = new MemoryTransaction({ item: { lifecycle_state: "ARCHIVED" } });
    await expect(updateStoreItem(archivedMetadata as never, ITEM_ID, ROOT_ID, validItem())).rejects.toMatchObject({ code: "STORE_INVALID_INPUT" });
    expect(archivedMetadata.item.title).toBe("Vòng quay may mắn");

    const alreadyArchived = new MemoryTransaction({ item: { lifecycle_state: "ARCHIVED" } });
    await expect(archiveStoreItem(alreadyArchived as never, ITEM_ID, ROOT_ID)).rejects.toMatchObject({ code: "STORE_INVALID_INPUT" });
  });
});

describe("Admin Store transactional metadata updates", () => {
  it("locks the current item snapshot before rejecting a concurrent archive", async () => {
    // Break caught: a service-role pre-read followed by a later write can mutate an item after an archive wins the row lock.
    const transaction = new MemoryTransaction({ item: { lifecycle_state: "ARCHIVED", title: "Đã lưu trữ" } });

    await expect(updateStoreItem(transaction as never, ITEM_ID, ROOT_ID, validItem({ title: "Không được ghi" })))
      .rejects.toMatchObject({ code: "STORE_INVALID_INPUT" });

    expect(transaction.queryLog[0]?.sql).toBe("select item.* from public.store_items item where item.id = $1::uuid for update");
    expect(transaction.item.title).toBe("Đã lưu trữ");
    expect(transaction.queryLog.some((entry) => entry.sql.startsWith("update public.store_items"))).toBe(false);
  });

  it.each([
    ["currently published", { lifecycle_state: "PUBLISHED", published_at: "2026-09-04T00:00:00.000Z" }],
    ["hidden with publication history", { lifecycle_state: "HIDDEN", published_at: "2026-09-04T00:00:00.000Z" }],
  ])("rejects an item type change for an item that was %s before any metadata or contact mutation", async (_label, item) => {
    // Break caught: allowing a post-publication type change can reuse a published release under incompatible SERVICE/resource semantics.
    const transaction = publishedMiniTransaction({ item, category: { item_type: "TEMPLATE" } });

    await expect(updateStoreItem(transaction as never, ITEM_ID, ROOT_ID, validItem({ itemType: "TEMPLATE" })))
      .rejects.toMatchObject({ code: "STORE_INVALID_INPUT" });

    expect(transaction.item.item_type).toBe("MINI_APP");
    expect(transaction.queryLog).toHaveLength(1);
    expect(transaction.queryLog[0]?.sql).toContain("for update");
  });

  it("allows same-type metadata edits after publication", async () => {
    // Break caught: an over-broad publication freeze would prevent safe title and description maintenance.
    const transaction = publishedMiniTransaction();

    await expect(updateStoreItem(transaction as never, ITEM_ID, ROOT_ID, validItem({ title: "Tên mới cùng loại" })))
      .resolves.toMatchObject({ itemType: "MINI_APP", title: "Tên mới cùng loại" });
  });

  it("allows a never-published draft to change item type", async () => {
    // Break caught: applying the immutable-type rule to every draft blocks the intended pre-publication authoring lifecycle.
    const transaction = new MemoryTransaction({
      item: { lifecycle_state: "DRAFT", published_at: null, published_by: null },
      category: { item_type: "TEMPLATE" },
    });

    await expect(updateStoreItem(transaction as never, ITEM_ID, ROOT_ID, validItem({ itemType: "TEMPLATE" })))
      .resolves.toMatchObject({ itemType: "TEMPLATE" });
  });

  it.each([
    ["item type/category compatibility", validItem(), { category: { item_type: "TEMPLATE" } }, "CATEGORY_TYPE_MISMATCH"],
    ["active category", validItem(), { category: { is_active: false } }, "CATEGORY_INACTIVE"],
    ["owned valid preview", validItem({ primaryPreviewAssetId: OLD_VERSION_ID }), {}, "PRIMARY_PREVIEW_INVALID"],
  ])("rolls back a published edit that invalidates %s", async (_label, input, overrides, blocker) => {
    // Break caught: validating only the edit shape lets an already-published item remain publicly visible with broken dependencies.
    const transaction = publishedMiniTransaction(overrides);
    await expect(runMemoryTransaction(transaction, () => updateStoreItem(transaction as never, ITEM_ID, ROOT_ID, {
      ...input,
      title: "Tiêu đề không được lưu",
    }))).rejects.toMatchObject({ code: "STORE_PUBLISH_BLOCKED", details: expect.arrayContaining([blocker]) });
    expect(transaction.item.title).toBe("Vòng quay may mắn");
  });

  it("allows removal of an optional contact from a published Service", async () => {
    // Break caught: retaining the legacy contact blocker makes a valid published service impossible to convert to presentation-only.
    const transaction = new MemoryTransaction({
      item: { item_type: "SERVICE", access_type: "CONTACT", lifecycle_state: "PUBLISHED", published_at: "2026-09-04T00:00:00.000Z" },
      category: { item_type: "SERVICE" },
      assets: [validPreview()],
      contact: { item_id: ITEM_ID, channel: "ZALO", destination_url: "https://zalo.me/84901234567", button_label: "Chat", use_global_fallback: false },
    });
    const input = { ...validItem({ itemType: "SERVICE", accessType: "CONTACT" }), contact: null };

    await expect(runMemoryTransaction(transaction, () => updateStoreItem(transaction as never, ITEM_ID, ROOT_ID, input)))
      .resolves.toMatchObject({ lifecycleState: "PUBLISHED" });
    expect(transaction.contact).toBeNull();
  });

  it("commits the item and contact together, and rolls both back when the contact write fails", async () => {
    // Break caught: splitting the writes across PostgREST requests commits the new item title even if the contact write fails.
    const base = {
      item: { item_type: "SERVICE", access_type: "CONTACT", lifecycle_state: "PUBLISHED", published_at: "2026-09-04T00:00:00.000Z" },
      category: { item_type: "SERVICE" },
      assets: [validPreview()],
      contact: { item_id: ITEM_ID, channel: "ZALO", destination_url: "https://zalo.me/84901234567", button_label: "Chat", use_global_fallback: false },
    };
    const input = {
      ...validItem({ itemType: "SERVICE", accessType: "CONTACT", title: "Dịch vụ đã cập nhật" }),
      contact: {
        destinationUrl: "https://zalo.me/84907654321",
        buttonLabel: "Nhắn Zalo",
        phone: "+84900000000",
        priceLabel: null,
        turnaroundLabel: null,
        supportHours: null,
        useGlobalFallback: false,
      },
    };
    const failed = new MemoryTransaction({ ...base, failContactWrite: true });
    await expect(runMemoryTransaction(failed, () => updateStoreItem(failed as never, ITEM_ID, ROOT_ID, input)))
      .rejects.toThrow("contact write failed");
    expect(failed.item.title).toBe("Vòng quay may mắn");
    expect(failed.contact).toMatchObject({ destination_url: "https://zalo.me/84901234567" });

    const committed = new MemoryTransaction(base);
    await expect(runMemoryTransaction(committed, () => updateStoreItem(committed as never, ITEM_ID, ROOT_ID, input)))
      .resolves.toMatchObject({ title: "Dịch vụ đã cập nhật", lifecycleState: "PUBLISHED" });
    expect(committed.item.title).toBe("Dịch vụ đã cập nhật");
    expect(committed.contact).toMatchObject({ destination_url: "https://zalo.me/84907654321", phone: "+84900000000", updated_by: ROOT_ID });
  });
});

describe("Admin Store transactional collection replacement", () => {
  const collectionRow = {
    id: COLLECTION_ID, key: "WEEKLY", title: "Tiêu đề cũ", is_active: true,
    active_from: null, active_until: null, created_by: ROOT_ID, updated_by: ROOT_ID,
  };
  const publishedItems = [
    itemRow({ id: ITEM_ID, lifecycle_state: "PUBLISHED" }),
    itemRow({ id: SECOND_ITEM_ID, lifecycle_state: "PUBLISHED", slug: "bo-the-toan" }),
  ];

  it("locks an existing collection and selected items deterministically before replacing ordered placements", async () => {
    // Break caught: validation outside the transaction can race a hide, and lock order based on UI order can deadlock concurrent edits.
    const transaction = new MemoryTransaction({
      collection: { ...collectionRow },
      collectionItems: publishedItems,
      placements: [{ collection_id: COLLECTION_ID, item_id: ITEM_ID, position: 0 }],
    });

    const result = await runMemoryTransaction(transaction, () => upsertStoreCollection(transaction as never, ROOT_ID, validCollection()));

    expect(result).toMatchObject({ id: COLLECTION_ID, title: "Nổi bật tuần này", itemIds: [SECOND_ITEM_ID, ITEM_ID] });
    expect(transaction.queryLog[0]?.sql).toContain("from public.store_featured_collections");
    expect(transaction.queryLog[1]).toMatchObject({ values: [[ITEM_ID, SECOND_ITEM_ID]] });
    expect(transaction.placements.map((row) => [row.item_id, row.position])).toEqual([[SECOND_ITEM_ID, 0], [ITEM_ID, 1]]);
  });

  it("rechecks locked item state and leaves the collection untouched when a selected item became hidden", async () => {
    // Break caught: trusting a pre-transaction PUBLISHED read can place an item after a concurrent hide commits.
    const transaction = new MemoryTransaction({
      collection: { ...collectionRow },
      collectionItems: [publishedItems[0]!, { ...publishedItems[1]!, lifecycle_state: "HIDDEN" }],
      placements: [{ collection_id: COLLECTION_ID, item_id: ITEM_ID, position: 0 }],
    });

    await expect(runMemoryTransaction(transaction, () => upsertStoreCollection(transaction as never, ROOT_ID, validCollection())))
      .rejects.toMatchObject({ code: "STORE_INVALID_INPUT" });
    expect(transaction.collection?.title).toBe("Tiêu đề cũ");
    expect(transaction.placements).toEqual([{ collection_id: COLLECTION_ID, item_id: ITEM_ID, position: 0 }]);
  });

  it("rolls back the collection update and prior placements when replacement insertion fails", async () => {
    // Break caught: sequential service-role update/delete/insert calls lose the old collection contents on the final insert error.
    const transaction = new MemoryTransaction({
      collection: { ...collectionRow },
      collectionItems: publishedItems,
      placements: [{ collection_id: COLLECTION_ID, item_id: ITEM_ID, position: 0 }],
      failPlacementInsert: true,
    });

    await expect(runMemoryTransaction(transaction, () => upsertStoreCollection(transaction as never, ROOT_ID, validCollection())))
      .rejects.toThrow("placement insert failed");
    expect(transaction.collection?.title).toBe("Tiêu đề cũ");
    expect(transaction.placements).toEqual([{ collection_id: COLLECTION_ID, item_id: ITEM_ID, position: 0 }]);
  });
});

describe("Admin Store safe inputs and GET DTO", () => {
  it("invalidates a cached new-form catalog after a successful category write", async () => {
    const service = new MemoryService({ store_categories: [{ id: CATEGORY_ID, key: "MINI_GAME", name: "Tên cũ", description: null, icon_key: "gamepad", item_type: "MINI_APP", sort_order: 1, is_active: true }] });
    expect((await getAdminStoreForm(service as never, ROOT_ID)).categories[0]?.name).toBe("Tên cũ");
    await upsertStoreCategory(service as never, ROOT_ID, { id: CATEGORY_ID, key: "MINI_GAME", name: "Tên mới", description: null, iconKey: "gamepad", itemType: "MINI_APP", sortOrder: 1, isActive: true });
    expect((await getAdminStoreForm(service as never, ROOT_ID)).categories[0]?.name).toBe("Tên mới");
  });
  it.each([
    "https://evil.test/store/x",
    "//evil.test/store/x",
    "/pricing",
    "/store?tab=mini",
    "/store/item#details",
    "/store/../pricing",
    "/store/%2e%2e/pricing",
    "/store/%2E%2E%2Fpricing",
    "/store/%252525252e%252525252e/pricing",
    "/store/items\\..\\pricing",
    "/store/items/%5c..%5cpricing",
    "/store/items/%255c..%255cpricing",
    "/store/item%3Fnext=https%3A%2F%2Fevil.test",
    "/store/item%253Fnext=https%253A%252F%252Fevil.test",
    "/store/item%23details",
    "/store/item%2523details",
    "/store/%68%74%74%70%73%3A%2F%2Fevil.test",
    "/store/%2568%2574%2574%2570%2573%253A%252F%252Fevil.test",
    "/store/%2F%2Fevil.test",
    "/store/%252F%252Fevil.test",
  ])(
    "rejects non-Store or non-path banner CTA %s",
    (ctaHref) => {
      // Break caught: URL parsing that accepts absolute or protocol-relative input creates an Admin-configured open redirect.
      expect(() => parseStoreBannerInput({
        id: null,
        name: "Ra mắt",
        headline: "Kho tiện ích",
        subheadline: "Dùng ngay",
        body: null,
        ctaLabel: "Khám phá",
        ctaHref,
        desktopAssetId: PREVIEW_ID,
        mobileAssetId: null,
        theme: "BLUE_GOLD",
        sortOrder: 0,
        activeFrom: null,
        activeUntil: null,
        isActive: true,
      })).toThrowError(expect.objectContaining({ code: "STORE_INVALID_INPUT" }));
    },
  );

  it.each(["/store", "/store/vong-quay-may-man", "/store/resources/math/vong-quay"])("accepts the exact same-origin Store CTA %s", (ctaHref) => {
    expect(parseStoreBannerInput({
      id: null,
      name: "Ra mắt",
      headline: "Kho tiện ích",
      subheadline: "Dùng ngay",
      body: null,
      ctaLabel: "Khám phá",
      ctaHref,
      desktopAssetId: PREVIEW_ID,
      mobileAssetId: null,
      theme: "BLUE_GOLD",
      sortOrder: 0,
      activeFrom: null,
      activeUntil: null,
      isActive: true,
    })).toMatchObject({ ctaHref });
  });

  it("enforces UTF-8 body bytes before JSON parsing", () => {
    // Break caught: string-length limits undercount multi-byte Vietnamese request bodies.
    expect(() => parseBoundedJson(JSON.stringify({ value: "đ".repeat(40_000) }), 64 * 1024)).toThrowError(
      expect.objectContaining({ code: "STORE_INVALID_INPUT" }),
    );
  });

  it("serializes only allowlisted publication blockers on Admin errors", () => {
    // Break caught: reusing arbitrary StoreError.details would expose database/storage internals in JSON.
    const response = adminStoreErrorResponse(new StoreError("STORE_PUBLISH_BLOCKED", "blocked", [
      "PRIMARY_PREVIEW_REQUIRED", "postgres://secret", { object_path: "private/file.zip" },
    ]));
    expect(response).toEqual({ error: { code: "STORE_PUBLISH_BLOCKED", message: "blocked", blockers: ["PRIMARY_PREVIEW_REQUIRED"] } });
  });

  it("returns reviewer inspection data without private paths, signed URLs, tokens, or arbitrary validation details", async () => {
    // Break caught: forwarding raw store_assets or validation_report leaks immutable private object coordinates and cleanup internals.
    const service = new MemoryService({
      store_categories: [{ id: CATEGORY_ID, key: "MINI_GAME", name: "Mini Game", description: null, icon_key: "gamepad", item_type: "MINI_APP", sort_order: 1, is_active: true }],
      store_items: [itemRow({
        primary_preview_asset_id: null,
        price_amount: 125_000,
        demo_video_url: "https://www.youtube.com/watch?v=guided-demo",
        website_url: "https://example.edu.vn/guided-product",
      })],
      store_item_contacts: [{
        item_id: ITEM_ID,
        channel: "ZALO",
        destination_url: "https://zalo.me/84907654321",
        button_label: "Nhắn Zalo",
        phone: "+84900000000",
        price_label: null,
        turnaround_label: null,
        support_hours: null,
        use_global_fallback: false,
      }],
      store_item_versions: [validVersion()],
      store_assets: [validDownload({
        object_path: "private/secret.zip",
        validation_report: { code: "VALID", token: "signed-secret", object_path: "private/secret.zip", sourceSha256: "c".repeat(64) },
      })],
      store_item_stats: [{ item_id: ITEM_ID, view_count: 4, download_count: 2 }],
    });

    const catalog = await listAdminStore(service as never);
    expect(catalog.items[0]).toMatchObject({
      id: ITEM_ID,
      priceAmount: 125_000,
      demoVideoUrl: "https://www.youtube.com/watch?v=guided-demo",
      websiteUrl: "https://example.edu.vn/guided-product",
      contact: { phone: "+84900000000" },
      versions: [expect.objectContaining({ id: DRAFT_VERSION_ID, validationState: "VALID" })],
      publishBlockers: expect.arrayContaining(["PRIMARY_PREVIEW_REQUIRED"]),
    });
    expect(catalog.assets).toEqual([
      expect.objectContaining({ id: DOWNLOAD_ID, publicUrl: null, validationState: "VALID" }),
    ]);
    expect(JSON.stringify(catalog)).not.toMatch(/private\/secret|signed-secret|object_path|token/u);
  });

  it("accepts per-product contact metadata for non-service Store items", () => {
    expect(() => parseStoreAdminItemInput({
      categoryId: CATEGORY_ID,
      slug: "mini-game-contact",
      itemType: "MINI_APP",
      accessType: "FREE",
      title: "Mini Game có người phụ trách",
      summary: "Tài liệu tải về có liên hệ riêng.",
      descriptionMarkdown: "",
      badgeLabel: null,
      tags: [],
      educationLevels: [],
      subjects: [],
      gradeLevels: [],
      priceAmount: 0,
      demoVideoUrl: null,
      websiteUrl: "https://example.edu.vn/contact",
      primaryPreviewAssetId: null,
      sortOrder: 0,
      contact: {
        destinationUrl: "https://zalo.me/84901234567",
        buttonLabel: "Chat người phụ trách",
        phone: "0900000000",
        priceLabel: null,
        turnaroundLabel: null,
        supportHours: null,
        useGlobalFallback: false,
      },
    })).not.toThrow();
  });

  it("serializes real pg Date timestamps in Admin DTOs", async () => {
    // Break caught: accepting only string timestamptz values turns pg's default Date objects into empty DTO fields.
    const createdAt = new Date("2026-09-04T01:02:03.000Z");
    const updatedAt = new Date("2026-09-04T04:05:06.000Z");
    const service = new MemoryService({
      store_categories: [{ id: CATEGORY_ID, key: "MINI_GAME", name: "Mini Game", description: null, icon_key: "gamepad", item_type: "MINI_APP", sort_order: 1, is_active: true }],
      store_items: [itemRow({ created_at: createdAt, updated_at: updatedAt })],
      store_featured_collections: [{
        id: COLLECTION_ID, key: "WEEKLY", title: "Nổi bật tuần này", is_active: true,
        active_from: createdAt, active_until: updatedAt,
      }],
    });

    const catalog = await listAdminStore(service as never);

    expect(catalog.items[0]).toMatchObject({
      createdAt: "2026-09-04T01:02:03.000Z",
      updatedAt: "2026-09-04T04:05:06.000Z",
    });
    expect(catalog.collections[0]).toMatchObject({
      activeFrom: "2026-09-04T01:02:03.000Z",
      activeUntil: "2026-09-04T04:05:06.000Z",
    });
  });
});
