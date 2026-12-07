import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getStoreFulfillmentItem, getStoreHome, getStoreItemDetail, listStoreItems } from "../lib/store/catalog-service.js";
import { createStoreEventInput, recordStoreViewEvent } from "../lib/store/event-service.js";
import type { StoreQuery } from "../lib/store/types.js";

type Row = Record<string, unknown>;

function chain(data: Row[] | Row | null, error: { code?: string } | null = null) {
  let rows = Array.isArray(data) ? [...data] : data ? [data] : [];
  const result = () => ({ data: Array.isArray(data) ? rows : rows[0] ?? null, error });
  const singleResult = () => ({ data: rows[0] ?? null, error });
  const query = {
    eq: vi.fn((column: string, value: unknown) => {
      rows = rows.filter((row) => row[column] === value);
      return query;
    }),
    in: vi.fn((column: string, values: unknown[]) => {
      rows = rows.filter((row) => values.includes(row[column]));
      return query;
    }),
    order: vi.fn(() => query),
    limit: vi.fn(() => query),
    maybeSingle: vi.fn(() => Promise.resolve(singleResult())),
    single: vi.fn(() => Promise.resolve(singleResult())),
    then: (onfulfilled: (value: ReturnType<typeof result>) => unknown, onrejected?: (reason: unknown) => unknown) => Promise.resolve(result()).then(onfulfilled, onrejected),
  };
  return query;
}

function sessionDb(tables: Record<string, Row[]>) {
  return {
    from: vi.fn((table: string) => ({ select: vi.fn(() => chain(tables[table] ?? [])) })),
  };
}

/** The storefront grid is served by listStoreItems, so tests drive it through the search RPC. */
function searchable(service: Record<string, unknown>, ids: string[]) {
  return { ...service, rpc: vi.fn(() => Promise.resolve({ data: ids.map((item_id) => ({ item_id, total_count: ids.length })), error: null })) };
}

const listQuery: StoreQuery = { q: "", types: [], category: null, accessType: null, page: 1, pageSize: 9 };

function storeItem(id: string, slug: string, overrides: Partial<Row> = {}): Row {
  return {
    id,
    category_id: "category-mini",
    slug,
    item_type: "MINI_APP",
    access_type: "FREE",
    lifecycle_state: "PUBLISHED",
    title: slug,
    summary: `${slug} summary`,
    description_markdown: `# ${slug}`,
    badge_label: null,
    tags: ["Toán"],
    primary_preview_asset_id: `${id}-preview`,
    sort_order: 1,
    ...overrides,
  };
}

const access = { userId: "user-1", proIncluded: false };
const originalSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://supabase.test";
});

afterAll(() => {
  if (originalSupabaseUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  else process.env.NEXT_PUBLIC_SUPABASE_URL = originalSupabaseUrl;
});

describe("published Store catalog service", () => {
  it("maps only safe product presentation metadata and a normalized contact phone", async () => {
    // Break caught: selecting a service contact wholesale leaks its Zalo destination, while unvalidated product fields can become public link sinks.
    const selected: Array<{ table: string; columns: string }> = [];
    const session = {
      from: vi.fn((table: string) => ({
        select: vi.fn((columns: string) => {
          selected.push({ table, columns });
          return chain(table === "store_categories" ? [{ id: "category-mini", is_active: true }]
            : table === "store_items" ? [storeItem("mini", "mini", {
              price_amount: 125_000,
              demo_video_url: "https://www.youtube-nocookie.com/embed/product-demo",
              website_url: "https://example.edu.vn/product",
            })]
              : table === "store_item_versions" ? []
                : []);
        }),
      })),
    };
    const service = {
      from: vi.fn((table: string) => ({
        select: vi.fn((columns: string) => {
          selected.push({ table, columns });
          return chain(table === "store_item_contacts" ? [{ item_id: "mini", phone: "0900 000 000", destination_url: "https://zalo.me/private-destination" }]
            : table === "store_settings" ? [{ singleton: true, global_zalo_url: null }]
              : []);
        }),
      })),
    };

    const home = await listStoreItems(session as never, searchable(service, ["mini"]) as never, listQuery, access);

    expect(home.items[0]).toMatchObject({
      priceAmount: 125_000,
      demoVideoUrl: "https://www.youtube-nocookie.com/embed/product-demo",
      websiteUrl: "https://example.edu.vn/product",
      phone: "+84900000000",
    });
    expect(selected).toContainEqual({
      table: "store_items",
      columns: expect.stringContaining("price_amount, demo_video_url, website_url"),
    });
    expect(selected).toContainEqual({ table: "store_item_contacts", columns: expect.stringContaining("item_id, phone") });
    expect(JSON.stringify(home)).not.toContain("private-destination");
  });

  it("omits invalid legacy presentation metadata instead of returning a public link target", async () => {
    // Break caught: trusting old DB values would make HTTP or unallowlisted video URLs render in the teacher-facing catalog.
    const session = sessionDb({
      store_categories: [{ id: "category-mini", is_active: true }],
      store_items: [storeItem("mini", "mini", {
        price_amount: -1,
        demo_video_url: "https://bucket.s3.amazonaws.com/demo.webm?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=secret",
        website_url: "https://project.supabase.co/storage/v1/object/sign/store-private-downloads/product.pdf?token=secret",
      })],
      store_item_versions: [],
      store_banners: [],
      store_featured_collections: [],
      store_featured_collection_items: [],
    });
    const service = {
      from: vi.fn((table: string) => ({
        select: vi.fn(() => chain(table === "store_item_contacts" ? [{ item_id: "mini", phone: "not a phone" }]
          : table === "store_settings" ? [{ singleton: true, global_zalo_url: null }]
            : [])),
      })),
    };

    const home = await listStoreItems(session as never, searchable(service, ["mini"]) as never, listQuery, access);

    expect(home.items[0]).toMatchObject({ priceAmount: 0, demoVideoUrl: null, websiteUrl: null, phone: null });
    expect(JSON.stringify(home)).not.toMatch(/X-Amz-Signature|object\/sign|not a phone/u);
  });

  it("omits double-encoded private routes and Signature V2 metadata at the catalog boundary", async () => {
    // Break caught: URL parsing leaves encoded path segments intact and legacy S3 signatures do not use X-Amz-* keys.
    const session = sessionDb({
      store_categories: [{ id: "category-mini", is_active: true }],
      store_items: [storeItem("encoded", "encoded", {
        demo_video_url: "https://project.supabase.co/storage/v1/object/%2573ign/store-private-downloads/demo.webm?token=secret",
        website_url: "https://bucket.s3.amazonaws.com/product.pdf?AWSAccessKeyId=public-key&Expires=1999999999&Signature=secret",
      })],
      store_item_versions: [],
      store_banners: [],
      store_featured_collections: [],
      store_featured_collection_items: [],
    });
    const service = {
      from: vi.fn((table: string) => ({
        select: vi.fn(() => chain(table === "store_settings" ? [{ singleton: true, global_zalo_url: null }] : [])),
      })),
    };

    const home = await listStoreItems(session as never, searchable(service, ["encoded"]) as never, listQuery, access);

    expect(home.items[0]).toMatchObject({ demoVideoUrl: null, websiteUrl: null });
    expect(JSON.stringify(home)).not.toMatch(/AWSAccessKeyId|Signature|object\/%2573ign/u);
  });

  it("hydrates bounded public asset fields through the server-only service client without leaking raw metadata", async () => {
    // Break caught: direct session-client asset reads expose raw store_assets metadata to ordinary authenticated teachers.
    const session = sessionDb({
      store_categories: [{ id: "category-mini", is_active: true }],
      store_items: [storeItem("mini", "mini", { primary_preview_asset_id: "mini-preview" })],
      store_item_versions: [],
      store_banners: [],
      store_featured_collections: [],
      store_featured_collection_items: [],
    });
    const selected: Array<{ table: string; columns: string }> = [];
    const service = {
      from: vi.fn((table: string) => ({
        select: vi.fn((columns: string) => {
          selected.push({ table, columns });
          return chain(table === "store_assets" ? [{
            id: "mini-preview", item_id: "mini", asset_kind: "PRIMARY_PREVIEW", bucket: "store-public-previews",
            object_path: "mini/cover.webp", validation_state: "VALID", original_filename: "secret-name.webp",
            sha256: "a".repeat(64), validation_report: { internal: "must-not-leak" }, created_by: "admin-1",
          }] : table === "store_settings" ? [{ singleton: true, global_zalo_url: null }] : []);
        }),
      })),
    };

    const home = await listStoreItems(session as never, searchable(service, ["mini"]) as never, listQuery, access);

    expect(home.items[0]?.previewUrl).toBe("https://supabase.test/storage/v1/object/public/store-public-previews/mini/cover.webp");
    expect(selected).toContainEqual({
      table: "store_assets",
      columns: "id, item_id, asset_kind, bucket, object_path, validation_state",
    });
    expect(session.from).not.toHaveBeenCalledWith("store_assets");
    expect(JSON.stringify(home)).not.toMatch(/secret-name|sha256|validation_report|created_by|object_path/u);
  });

  it("derives the public capability matrix from item type, download asset, and the teacher's Pro entitlement", async () => {
    // Break caught: treating any preview as previewable, or any Pro item as downloadable, exposes unsupported fulfillment actions.
    const publicAssets = [
      { id: "mini-preview", item_id: "mini", asset_kind: "PRIMARY_PREVIEW", bucket: "store-public-previews", object_path: "mini/cover.webp", validation_state: "VALID" },
      { id: "resource-preview", item_id: "resource", asset_kind: "PRIMARY_PREVIEW", bucket: "store-public-previews", object_path: "resource/cover.webp", validation_state: "VALID" },
      { id: "pro-resource-preview", item_id: "pro-resource", asset_kind: "PRIMARY_PREVIEW", bucket: "store-public-previews", object_path: "pro-resource/cover.webp", validation_state: "VALID" },
      { id: "service-preview", item_id: "service", asset_kind: "PRIMARY_PREVIEW", bucket: "store-public-previews", object_path: "service/cover.webp", validation_state: "VALID" },
    ];
    const session = sessionDb({
      store_categories: [
        { id: "category-mini", is_active: true },
        { id: "category-resource", is_active: true },
        { id: "category-service", is_active: true },
      ],
      store_items: [
        storeItem("mini", "mini", { primary_preview_asset_id: "mini-preview" }),
        storeItem("resource", "resource", { item_type: "RESOURCE", category_id: "category-resource", primary_preview_asset_id: "resource-preview" }),
        storeItem("pro-resource", "pro-resource", { item_type: "RESOURCE", category_id: "category-resource", access_type: "PRO_INCLUDED", primary_preview_asset_id: "pro-resource-preview" }),
        storeItem("service", "service", { item_type: "SERVICE", category_id: "category-service", access_type: "CONTACT", primary_preview_asset_id: "service-preview" }),
      ],
      store_item_versions: [
        { id: "mini-v1", item_id: "mini", status: "PUBLISHED", download_asset_id: "mini-download", demo_prefix: "mini/mini-v1/", entrypoint: "index.html" },
        { id: "resource-v1", item_id: "resource", status: "PUBLISHED", download_asset_id: "resource-download" },
        { id: "pro-resource-v1", item_id: "pro-resource", status: "PUBLISHED", download_asset_id: "pro-resource-download" },
        { id: "service-v1", item_id: "service", status: "PUBLISHED", download_asset_id: "service-download" },
      ],
      store_banners: [],
      store_featured_collections: [],
      store_featured_collection_items: [],
    });
    const service = {
      from: vi.fn((table: string) => ({ select: vi.fn(() => chain(table === "store_assets" ? publicAssets : table === "store_settings" ? [{ global_zalo_url: null }] : [])) })),
    };

    const catalogIds = ["mini", "resource", "pro-resource", "service"];
    const lite = await listStoreItems(session as never, searchable(service, catalogIds) as never, listQuery, { userId: "lite", proIncluded: false });
    const pro = await listStoreItems(session as never, searchable(service, catalogIds) as never, listQuery, { userId: "pro", proIncluded: true });
    const bySlug = (catalog: Awaited<ReturnType<typeof listStoreItems>>, slug: string) => catalog.items.find((item) => item.slug === slug)!;

    expect(bySlug(lite, "mini").capabilities).toMatchObject({ canPreview: false, canDemo: true, canDownload: true, requiresUpgrade: false, canContact: false });
    expect(bySlug(lite, "resource").capabilities).toMatchObject({ canPreview: true, canDemo: false, canDownload: true, requiresUpgrade: false, canContact: false });
    expect(bySlug(lite, "pro-resource").capabilities).toMatchObject({ canPreview: true, canDemo: false, canDownload: false, requiresUpgrade: true, canContact: false });
    expect(bySlug(pro, "pro-resource").capabilities).toMatchObject({ canPreview: true, canDownload: true, requiresUpgrade: false });
    expect(bySlug(lite, "service").capabilities).toMatchObject({ canPreview: false, canDemo: false, canDownload: true, requiresUpgrade: false, canContact: false });
  });

  it("derives contact capability from a resolvable validated direct or global destination without exposing it", async () => {
    // Break caught: CONTACT access alone advertises a Zalo action that can only fail for a contactless service.
    const session = sessionDb({
      store_categories: [{ id: "category-service", is_active: true }],
      store_items: [
        storeItem("contactless", "contactless", { item_type: "SERVICE", access_type: "CONTACT", category_id: "category-service" }),
        storeItem("direct", "direct", { item_type: "SERVICE", access_type: "CONTACT", category_id: "category-service" }),
        storeItem("fallback", "fallback", { item_type: "SERVICE", access_type: "CONTACT", category_id: "category-service" }),
      ],
      store_item_versions: [],
      store_banners: [],
      store_featured_collections: [],
      store_featured_collection_items: [],
    });
    const service = {
      from: vi.fn((table: string) => ({
        select: vi.fn(() => chain(table === "store_item_contacts" ? [
          { item_id: "direct", phone: null, destination_url: "https://zalo.me/direct", use_global_fallback: false },
          { item_id: "fallback", phone: null, destination_url: null, use_global_fallback: true },
        ] : table === "store_settings" ? [{ singleton: true, global_zalo_url: "https://zalo.me/support" }] : [])),
      })),
    };

    const home = await listStoreItems(session as never, searchable(service, ["contactless", "direct", "fallback"]) as never, listQuery, access);
    const cards = new Map(home.items.map((card) => [card.slug, card]));

    expect(cards.get("contactless")?.capabilities.canContact).toBe(false);
    expect(cards.get("direct")?.capabilities.canContact).toBe(true);
    expect(cards.get("fallback")?.capabilities.canContact).toBe(true);
    expect(JSON.stringify(home)).not.toMatch(/zalo\.me|destination_url|use_global_fallback/u);

    const invalidGlobalService = {
      from: vi.fn((table: string) => ({
        select: vi.fn(() => chain(table === "store_item_contacts" ? [
          { item_id: "direct", phone: null, destination_url: "https://example.test/not-zalo", use_global_fallback: true },
          { item_id: "fallback", phone: null, destination_url: null, use_global_fallback: true },
        ] : table === "store_settings" ? [{ singleton: true, global_zalo_url: "https://example.test/not-zalo" }] : [])),
      })),
    };
    expect((await getStoreHome(session as never, invalidGlobalService as never, access)).globalSupportAvailable).toBe(false);
    const invalidGlobalList = await listStoreItems(session as never, searchable(invalidGlobalService, ["direct", "fallback"]) as never, listQuery, access);
    expect(invalidGlobalList.items.find((card) => card.slug === "direct")?.capabilities.canContact).toBe(false);
    expect(invalidGlobalList.items.find((card) => card.slug === "fallback")?.capabilities.canContact).toBe(false);
  });

  it("turns a priced item of any type into a purchase instead of a free download", async () => {
    // Break caught: gating only on access_type let a Mini Game listed at 50.000 đ be downloaded for free,
    // because the price lives in a separate column that the capability check never read.
    const session = sessionDb({
      store_categories: [{ id: "category-mini", is_active: true }],
      store_items: [
        storeItem("free-game", "free-game"),
        storeItem("paid-game", "paid-game", { price_amount: 50_000 }),
        storeItem("paid-pro-game", "paid-pro-game", { access_type: "PRO_INCLUDED", price_amount: 50_000 }),
      ],
      store_item_versions: [
        { id: "v-free", item_id: "free-game", status: "PUBLISHED", download_asset_id: "a-free", version_label: "1.0.0", demo_prefix: null, entrypoint: null },
        { id: "v-paid", item_id: "paid-game", status: "PUBLISHED", download_asset_id: "a-paid", version_label: "1.0.0", demo_prefix: null, entrypoint: null },
        { id: "v-paid-pro", item_id: "paid-pro-game", status: "PUBLISHED", download_asset_id: "a-paid-pro", version_label: "1.0.0", demo_prefix: null, entrypoint: null },
      ],
      store_banners: [],
      store_featured_collections: [],
      store_featured_collection_items: [],
    });
    const service = {
      from: vi.fn((table: string) => ({
        select: vi.fn(() => chain(table === "store_item_contacts"
          ? [{ item_id: "paid-game", phone: null, destination_url: "https://zalo.me/seller", use_global_fallback: false }]
          : table === "store_settings" ? [{ singleton: true, global_zalo_url: null }] : [])),
      })),
    };

    const home = await listStoreItems(session as never, searchable(service, ["free-game", "paid-game", "paid-pro-game"]) as never, listQuery, { userId: "user-1", proIncluded: true });
    const cards = new Map(home.items.map((card) => [card.slug, card]));

    expect(cards.get("free-game")?.capabilities).toMatchObject({ canDownload: true, canContact: false });
    expect(cards.get("paid-game")?.capabilities).toMatchObject({ canDownload: false, canContact: true });
    // A Pro entitlement does not settle a price, and the item is a purchase rather than an upsell.
    expect(cards.get("paid-pro-game")?.capabilities).toMatchObject({ canDownload: false, requiresUpgrade: false });
    expect(cards.get("paid-game")?.priceAmount).toBe(50_000);
  });

  it("gates an access-link product exactly like a downloadable one", async () => {
    // Break caught: a product delivered by link instead of by file would hand the destination to every visitor,
    // including buyers who have not paid and teachers without the Pro entitlement the item is sold under.
    const items = [
      storeItem("free-link", "free-link", { external_access_url: "https://docs.google.com/spreadsheets/d/free/edit#gid=0" }),
      storeItem("paid-link", "paid-link", { price_amount: 200_000, external_access_url: "https://docs.google.com/spreadsheets/d/paid/edit" }),
      storeItem("pro-link", "pro-link", { access_type: "PRO_INCLUDED", external_access_url: "https://docs.google.com/spreadsheets/d/pro/edit" }),
    ];
    const tables = {
      store_categories: [{ id: "category-mini", is_active: true }],
      store_items: items,
      store_item_versions: [],
      store_banners: [],
      store_featured_collections: [],
      store_featured_collection_items: [],
    };
    const service = {
      from: vi.fn((table: string) => ({
        select: vi.fn(() => chain(table === "store_settings" ? [{ singleton: true, global_zalo_url: null }] : [])),
      })),
    };
    const slugs = ["free-link", "paid-link", "pro-link"];

    const lite = await listStoreItems(sessionDb(tables) as never, searchable(service, slugs) as never, listQuery, { userId: "user-1", proIncluded: false });
    const liteCards = new Map(lite.items.map((card) => [card.slug, card]));

    expect(liteCards.get("free-link")?.capabilities).toMatchObject({ canOpenExternal: true });
    expect(liteCards.get("free-link")?.externalAccessUrl).toBe("https://docs.google.com/spreadsheets/d/free/edit#gid=0");
    expect(liteCards.get("paid-link")?.capabilities).toMatchObject({ canOpenExternal: false, canDownload: false });
    expect(liteCards.get("paid-link")?.externalAccessUrl).toBeNull();
    expect(liteCards.get("pro-link")?.capabilities).toMatchObject({ canOpenExternal: false, requiresUpgrade: true });
    expect(liteCards.get("pro-link")?.externalAccessUrl).toBeNull();
    expect(JSON.stringify(lite)).not.toContain("/d/paid/");
    expect(JSON.stringify(lite)).not.toContain("/d/pro/");

    const pro = await listStoreItems(sessionDb(tables) as never, searchable(service, slugs) as never, listQuery, { userId: "user-1", proIncluded: true });
    const proCards = new Map(pro.items.map((card) => [card.slug, card]));

    expect(proCards.get("pro-link")?.capabilities).toMatchObject({ canOpenExternal: true });
    expect(proCards.get("pro-link")?.externalAccessUrl).toBe("https://docs.google.com/spreadsheets/d/pro/edit");
    expect(proCards.get("paid-link")?.externalAccessUrl).toBeNull();
  });

  it("drops a legacy access link that is no longer a safe destination", async () => {
    // Break caught: rows written before the URL rules tightened must not resurface as a live CTA target.
    const session = sessionDb({
      store_categories: [{ id: "category-mini", is_active: true }],
      store_items: [storeItem("legacy", "legacy", {
        external_access_url: "https://project.supabase.co/storage/v1/object/sign/store-private-downloads/guide.pdf?token=secret",
      })],
      store_item_versions: [],
      store_banners: [],
      store_featured_collections: [],
      store_featured_collection_items: [],
    });
    const service = {
      from: vi.fn((table: string) => ({
        select: vi.fn(() => chain(table === "store_settings" ? [{ singleton: true, global_zalo_url: null }] : [])),
      })),
    };

    const home = await listStoreItems(session as never, searchable(service, ["legacy"]) as never, listQuery, access);

    expect(home.items[0]).toMatchObject({ externalAccessUrl: null, capabilities: expect.objectContaining({ canOpenExternal: false }) });
    expect(JSON.stringify(home)).not.toMatch(/object\/sign|token=secret/u);
  });

  it("returns curated rails without capped sections or protected catalog data", async () => {
    const publicAssets = [
      { id: "first-preview", item_id: "first", asset_kind: "PRIMARY_PREVIEW", bucket: "store-public-previews", object_path: "first/cover.webp", validation_state: "VALID" },
    ];
    const session = sessionDb({
      store_categories: [
        { id: "category-mini", is_active: true },
        { id: "category-resource", is_active: true },
        { id: "category-service", is_active: true },
      ],
      store_items: [
        storeItem("first", "first", { sort_order: 4 }),
        storeItem("second", "second", { sort_order: 3 }),
        storeItem("third", "third", { sort_order: 2 }),
        storeItem("fourth", "fourth", { sort_order: 1 }),
        storeItem("resource", "resource", { item_type: "RESOURCE", category_id: "category-resource" }),
        storeItem("service", "service", { item_type: "SERVICE", access_type: "CONTACT", category_id: "category-service" }),
        storeItem("pro", "pro", { access_type: "PRO_INCLUDED", sort_order: 8 }),
        storeItem("draft", "draft", { lifecycle_state: "DRAFT" }),
      ],
      store_banners: [],
      store_featured_collections: [
        { id: "weekly", key: "WEEKLY", is_active: true, active_from: null, active_until: null },
        { id: "free-pro", key: "FREE_FOR_PRO", is_active: true, active_from: null, active_until: null },
        { id: "popular-service", key: "POPULAR_SERVICE", is_active: true, active_from: null, active_until: null },
      ],
      store_featured_collection_items: [
        { collection_id: "weekly", item_id: "second", position: 2 },
        { collection_id: "weekly", item_id: "first", position: 1 },
        { collection_id: "weekly", item_id: "draft", position: 0 },
        { collection_id: "free-pro", item_id: "pro", position: 0 },
        { collection_id: "popular-service", item_id: "service", position: 0 },
      ],
      store_item_versions: [],
    });
    const service = {
      from: vi.fn((table: string) => ({
        select: vi.fn(() => chain(table === "store_assets" ? publicAssets : table === "store_item_stats"
          ? [{ item_id: "first", download_count: 7 }, { item_id: "pro", download_count: 3 }]
          : [{ singleton: true, global_zalo_url: "https://zalo.me/support" }],
        )),
      })),
    };

    const home = await getStoreHome(session as never, service as never, access);

    // Break caught: capping the storefront at three cards per type hid every newer product.
    expect(home).not.toHaveProperty("miniApps");
    const list = await listStoreItems(session as never, searchable(service, ["fourth", "third", "second", "first", "pro"]) as never, listQuery, access);
    expect(list.items.map((item) => item.slug)).toEqual(["fourth", "third", "second", "first", "pro"]);
    expect(list.total).toBe(5);
    expect(home.weekly.map((item) => item.slug)).toEqual(["first", "second"]);
    expect(home.freeForPro).toEqual([expect.objectContaining({ slug: "pro", capabilities: expect.objectContaining({ requiresUpgrade: true, canDownload: false }) })]);
    expect(home.globalSupportAvailable).toBe(true);
    expect(JSON.stringify(home)).not.toMatch(/object_path|destination_url|view_count|contact_zalo_count|metadata/u);
  });

  it("applies the 0109 banner and collection read policies itself, so a guest reading without RLS sees only live content", async () => {
    const past = "2020-01-01T00:00:00Z";
    const future = "2999-01-01T00:00:00Z";
    const banner = (id: string, sort: number, overrides: Partial<Row>): Row => ({
      id, headline: id, subheadline: "", body: null, cta_label: "Xem", cta_href: "/store", desktop_asset_id: `${id}-desktop`, mobile_asset_id: null,
      theme: "BLUE_GOLD", sort_order: sort, is_active: true, active_from: null, active_until: null, ...overrides,
    });
    const reader = sessionDb({
      store_categories: [{ id: "category-mini", is_active: true }],
      store_items: [storeItem("live", "live"), storeItem("draft", "draft", { lifecycle_state: "DRAFT" })],
      store_item_versions: [],
      store_banners: [
        banner("switched-off", 0, { is_active: false }),
        banner("scheduled", 1, { active_from: future }),
        banner("expired", 2, { active_until: past }),
        banner("live-banner", 3, { active_from: past, active_until: future }),
      ],
      store_featured_collections: [
        { id: "weekly-off", key: "WEEKLY", is_active: false, active_from: null, active_until: null },
        { id: "free-expired", key: "FREE_FOR_PRO", is_active: true, active_from: null, active_until: past },
        { id: "service-live", key: "POPULAR_SERVICE", is_active: true, active_from: past, active_until: null },
      ],
      store_featured_collection_items: [
        { collection_id: "weekly-off", item_id: "live", position: 0 },
        { collection_id: "free-expired", item_id: "live", position: 0 },
        { collection_id: "service-live", item_id: "live", position: 0 },
        { collection_id: "service-live", item_id: "draft", position: 1 },
      ],
    });
    const assets = ["switched-off", "scheduled", "expired", "live-banner"].map((id) => ({
      id: `${id}-desktop`, item_id: null, asset_kind: "BANNER_DESKTOP", bucket: "store-public-previews", object_path: `banners/${id}.webp`, validation_state: "VALID",
    }));
    const service = {
      from: vi.fn((table: string) => ({
        select: vi.fn(() => chain(table === "store_assets" ? assets : table === "store_item_stats" ? [] : null)),
      })),
    };

    const home = await getStoreHome(reader as never, service as never, { userId: null, proIncluded: false });

    expect(home.banner?.id).toBe("live-banner");
    expect(home.weekly).toEqual([]);
    expect(home.freeForPro).toEqual([]);
    expect(home.popularServices.map((item) => item.slug)).toEqual(["live"]);
  });

  it("hydrates search ids through RLS, preserves RPC order, and excludes ids no longer visible", async () => {
    const session = sessionDb({
      store_categories: [{ id: "category-mini", is_active: true }],
      store_items: [storeItem("first", "first"), storeItem("second", "second"), storeItem("hidden", "hidden", { lifecycle_state: "HIDDEN" })],
      store_assets: [],
    });
    const service = {
      rpc: vi.fn(() => Promise.resolve({
        data: [
          { item_id: "second", total_count: 3 },
          { item_id: "first", total_count: 3 },
          { item_id: "removed-after-search", total_count: 3 },
        ],
        error: null,
      })),
      from: vi.fn(() => ({ select: vi.fn(() => chain([])) })),
    };

    const result = await listStoreItems(session as never, service as never, {
      q: "vong quay",
      types: ["MINI_APP"],
      category: null,
      accessType: null,
      page: 1,
      pageSize: 18,
    }, access);

    expect(service.rpc).toHaveBeenCalledWith("store_search_published_item_ids", {
      p_query: "vong quay",
      p_types: ["MINI_APP"],
      p_category_key: null,
      p_access_type: null,
      p_offset: 0,
      p_limit: 18,
    });
    expect(result.items.map((item) => item.slug)).toEqual(["second", "first"]);
    expect(result.total).toBe(3);
    expect(JSON.stringify(result)).not.toMatch(/search_rank|object_path|view_count/u);
  });

  it("collapses missing, hidden, and archived detail keys to the same not-found error", async () => {
    const session = sessionDb({
      store_categories: [{ id: "category-mini", is_active: true }],
      store_items: [storeItem("visible", "visible")],
      store_assets: [],
      store_item_versions: [],
    });
    const service = { from: vi.fn(() => ({ select: vi.fn(() => chain([])) })) };

    await expect(getStoreItemDetail(session as never, service as never, "hidden", access)).rejects.toMatchObject({ code: "STORE_ITEM_NOT_FOUND" });
    await expect(getStoreItemDetail(session as never, service as never, "archived", access)).rejects.toMatchObject({ code: "STORE_ITEM_NOT_FOUND" });
  });

  it("returns a safe published detail with same-category related cards only", async () => {
    const publicAssets = [
      { id: "detail-preview", item_id: "detail", asset_kind: "PRIMARY_PREVIEW", bucket: "store-public-previews", object_path: "detail/cover.webp", validation_state: "VALID" },
      { id: "detail-gallery", item_id: "detail", asset_kind: "GALLERY", bucket: "store-public-previews", object_path: "detail/gallery.webp", validation_state: "VALID" },
      { id: "related-preview", item_id: "related", asset_kind: "PRIMARY_PREVIEW", bucket: "store-public-previews", object_path: "related/cover.webp", validation_state: "VALID" },
    ];
    const session = sessionDb({
      store_categories: [{ id: "category-one", is_active: true }, { id: "category-two", is_active: true }],
      store_items: [
        storeItem("detail", "detail", { category_id: "category-one", primary_preview_asset_id: "detail-preview" }),
        storeItem("related", "related", { category_id: "category-one", primary_preview_asset_id: "related-preview" }),
        storeItem("other", "other", { category_id: "category-two" }),
      ],
      store_item_versions: [{
        id: "version-1", item_id: "detail", version_label: "1.0.0", file_format: "zip", offline_supported: true,
        requires_internet: false, recommended_browser: "Chrome", compatibility: { allowed_connect_origins: ["https://api.example.test"], private_path: "never-return-this" },
      }, {
        id: "related-version", item_id: "related", version_label: "2.0.0", file_format: "zip", offline_supported: true,
        requires_internet: false, recommended_browser: "Chrome", compatibility: {}, download_asset_id: "related-download", demo_prefix: "related/related-version/", entrypoint: "index.html",
      }],
    });
    const stats = [
      { item_id: "detail", download_count: 9 },
      { item_id: "related", download_count: 4 },
    ];
    const service = {
      from: vi.fn((table: string) => table === "store_events"
        ? { insert: vi.fn(() => Promise.resolve({ data: null, error: null })) }
        : table === "store_item_stats"
          ? { select: vi.fn(() => ({ in: vi.fn((_column: string, ids: string[]) => Promise.resolve({ data: stats.filter((row) => ids.includes(row.item_id)), error: null })) })) }
          : { select: vi.fn(() => chain(table === "store_assets" ? publicAssets : [])) }),
    };

    const detail = await getStoreItemDetail(session as never, service as never, "detail", access);

    expect(detail.downloadCount).toBe(9);
    expect(detail.relatedItems.map((item) => item.slug)).toEqual(["related"]);
    expect(detail.relatedItems[0]?.downloadCount).toBe(4);
    expect(detail.relatedItems[0]).toMatchObject({
      previewUrl: "https://supabase.test/storage/v1/object/public/store-public-previews/related/cover.webp",
      capabilities: { canDemo: true, canDownload: true },
    });
    expect(detail.currentVersion).toEqual(expect.objectContaining({ compatibility: { allowedConnectOrigins: ["https://api.example.test"] } }));
    expect(JSON.stringify(detail)).not.toMatch(/object_path|private_path|destination_url|view_count|contact_zalo_count/u);
  });

  it("keeps a guest detail read working without recording a user event", async () => {
    // Break caught: a signed-out visitor has no user id, and inserting a null
    // user_id into store_events would fail the read the visitor came for.
    const session = sessionDb({
      store_categories: [{ id: "category-mini", is_active: true }],
      store_items: [storeItem("guest", "guest")],
      store_item_versions: [],
    });
    const insert = vi.fn(() => Promise.resolve({ data: null, error: null }));
    const service = {
      from: vi.fn((table: string) => table === "store_events"
        ? { insert }
        : table === "store_item_stats"
          ? { select: vi.fn(() => ({ in: vi.fn(() => Promise.resolve({ data: [], error: null })) })) }
          : { select: vi.fn(() => chain([])) }),
    };

    const detail = await getStoreItemDetail(session as never, service as never, "guest", { userId: null, proIncluded: false });

    expect(detail.slug).toBe("guest");
    expect(insert).not.toHaveBeenCalled();
  });

  it("maps validated product contact details into the public detail DTO", async () => {
    // Break caught: Admin contact fields may be persisted but omitted from the customer-facing detail payload.
    const session = sessionDb({
      store_categories: [{ id: "category-mini", is_active: true }],
      store_items: [storeItem("contact-detail", "contact-detail", {
        website_url: "https://example.edu.vn/product",
      })],
      store_item_versions: [],
    });
    const service = {
      from: vi.fn((table: string) => table === "store_events"
        ? { insert: vi.fn(() => Promise.resolve({ data: null, error: null })) }
        : table === "store_item_stats"
          ? { select: vi.fn(() => ({ in: vi.fn(() => Promise.resolve({ data: [], error: null })) })) }
          : {
            select: vi.fn(() => chain(table === "store_item_contacts" ? [{
              item_id: "contact-detail",
              destination_url: "https://zalo.me/0900000000",
              button_label: "Nhắn Zalo với cô Lan",
              phone: "0900 000 000",
              price_label: "Liên hệ để nhận báo giá",
              turnaround_label: "Phản hồi trong 1 ngày",
              support_hours: "08:00 – 20:00",
              use_global_fallback: false,
            }] : table === "store_settings" ? [{ singleton: true, global_zalo_url: null }] : [])),
          }),
    };

    const detail = await getStoreItemDetail(session as never, service as never, "contact-detail", access);

    expect(detail.contact).toEqual({
      destinationUrl: "https://zalo.me/0900000000",
      buttonLabel: "Nhắn Zalo với cô Lan",
      phone: "+84900000000",
      websiteUrl: "https://example.edu.vn/product",
      priceLabel: "Liên hệ để nhận báo giá",
      turnaroundLabel: "Phản hồi trong 1 ngày",
      supportHours: "08:00 – 20:00",
    });
    expect(JSON.stringify(detail.contact)).not.toMatch(/destination_url|use_global_fallback/u);
  });

  it("fails closed instead of inventing a public URL when a preview exists without Supabase configuration", async () => {
    const publicAssets = [{ id: "previewed-preview", item_id: "previewed", asset_kind: "PRIMARY_PREVIEW", bucket: "store-public-previews", object_path: "previewed/cover.webp", validation_state: "VALID" }];
    const session = sessionDb({
      store_categories: [{ id: "category-mini", is_active: true }],
      store_items: [storeItem("previewed", "previewed")],
      store_assets: [{ id: "previewed-preview", item_id: "previewed", asset_kind: "PRIMARY_PREVIEW", bucket: "store-public-previews", object_path: "previewed/cover.webp" }],
      store_item_versions: [],
      store_banners: [],
      store_featured_collections: [],
      store_featured_collection_items: [],
    });
    const service = {
      from: vi.fn((table: string) => ({ select: vi.fn(() => chain(table === "store_assets" ? publicAssets : table === "store_settings" ? [{ global_zalo_url: null }] : [])) })),
    };
    const originalUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    try {
      await expect(getStoreHome(session as never, service as never, access)).rejects.toMatchObject({ code: "STORE_INTERNAL_ERROR" });
    } finally {
      if (originalUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
      else process.env.NEXT_PUBLIC_SUPABASE_URL = originalUrl;
    }
  });

  it("fails closed when a preview exists with a non-empty invalid Supabase URL", async () => {
    // Break caught: checking only that configuration is non-empty could emit attacker-controlled or malformed public asset URLs.
    const session = sessionDb({
      store_categories: [{ id: "category-mini", is_active: true }],
      store_items: [storeItem("previewed", "previewed")],
      store_assets: [{ id: "previewed-preview", item_id: "previewed", asset_kind: "PRIMARY_PREVIEW", bucket: "store-public-previews", object_path: "previewed/cover.webp" }],
      store_item_versions: [],
      store_banners: [],
      store_featured_collections: [],
      store_featured_collection_items: [],
    });
    const publicAssets = [{ id: "previewed-preview", item_id: "previewed", asset_kind: "PRIMARY_PREVIEW", bucket: "store-public-previews", object_path: "previewed/cover.webp", validation_state: "VALID" }];
    const service = {
      from: vi.fn((table: string) => ({ select: vi.fn(() => chain(table === "store_assets" ? publicAssets : table === "store_settings" ? [{ global_zalo_url: null }] : [])) })),
    };
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://user:secret@supabase.test";

    await expect(getStoreHome(session as never, service as never, access)).rejects.toMatchObject({ code: "STORE_INTERNAL_ERROR" });
  });

  it("keeps previewUrl null without Supabase configuration when an item has no preview asset", async () => {
    const session = sessionDb({
      store_categories: [{ id: "category-mini", is_active: true }],
      store_items: [storeItem("no-preview", "no-preview", { primary_preview_asset_id: null })],
      store_assets: [],
      store_item_versions: [],
      store_banners: [],
      store_featured_collections: [],
      store_featured_collection_items: [],
    });
    const service = {
      from: vi.fn((table: string) => ({ select: vi.fn(() => chain(table === "store_settings" ? [{ global_zalo_url: null }] : [])) })),
    };
    const originalUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    try {
      const home = await listStoreItems(session as never, searchable(service, ["no-preview"]) as never, listQuery, access);
      expect(home.items[0]?.previewUrl).toBeNull();
    } finally {
      if (originalUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
      else process.env.NEXT_PUBLIC_SUPABASE_URL = originalUrl;
    }
  });

  it("treats a duplicate daily VIEW insert as an already-recorded success", async () => {
    const insert = vi.fn(() => Promise.resolve({ data: null, error: { code: "23505" } }));
    const service = { from: vi.fn(() => ({ insert })) };

    await expect(recordStoreViewEvent(service as never, { userId: "user-1", itemId: "item-1", versionId: "version-1" }, new Date("2026-09-04T05:00:00.000Z"))).resolves.toEqual({ recorded: false });
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({
      item_id: "item-1",
      version_id: "version-1",
      user_id: "user-1",
      event_type: "VIEW",
      metadata: {},
      dedupe_key: expect.any(String),
    }));
  });

  it("deduplicates non-download events by the Vietnam day without version churn", () => {
    // Break caught: adding a version to daily events causes a revised item to inflate engagement counters that should remain daily.
    const now = new Date("2026-09-04T17:30:00.000Z");
    const first = createStoreEventInput({ userId: "user-1", itemId: "item-1", versionId: "version-1", eventType: "PREVIEW_OPEN" }, now);
    const revised = createStoreEventInput({ userId: "user-1", itemId: "item-1", versionId: "version-2", eventType: "PREVIEW_OPEN" }, now);

    expect(first.dedupeKey).toBe(revised.dedupeKey);
    expect(first.metadata).toEqual({});
  });

  it("deduplicates downloads by user, item, version, and Vietnam day instead of caller UUID", () => {
    // Break caught: using a fresh valid transport UUID as analytics identity lets one account inflate download rankings.
    const beforeMidnight = new Date("2026-09-04T16:59:59.000Z");
    const afterMidnight = new Date("2026-09-04T17:00:00.000Z");
    const first = createStoreEventInput({
      userId: "user-1", itemId: "item-1", versionId: "version-1", eventType: "DOWNLOAD",
      idempotencyKey: "11111111-1111-4111-8111-111111111111",
    }, beforeMidnight);
    const freshUuid = createStoreEventInput({
      userId: "user-1", itemId: "item-1", versionId: "version-1", eventType: "DOWNLOAD",
      idempotencyKey: "22222222-2222-4222-8222-222222222222",
    }, beforeMidnight);
    const nextDay = createStoreEventInput({
      userId: "user-1", itemId: "item-1", versionId: "version-1", eventType: "DOWNLOAD",
      idempotencyKey: "33333333-3333-4333-8333-333333333333",
    }, afterMidnight);

    expect(first.dedupeKey).toBe(freshUuid.dedupeKey);
    expect(nextDay.dedupeKey).not.toBe(first.dedupeKey);
  });

  it("does not advertise a Mini App demo when its published metadata is not bound to that release", async () => {
    // Break caught: a card that advertises a misbound demo can lead teachers to an arbitrary public bundle URL.
    const session = sessionDb({
      store_categories: [{ id: "category-mini", is_active: true }],
      store_items: [storeItem("item-1", "vong-quay")],
      store_assets: [],
      store_item_versions: [{
        id: "version-1", item_id: "item-1", status: "PUBLISHED", version_label: "1.0.0", version_number: 1,
        demo_prefix: "other-item/version-1/", entrypoint: "index.html",
      }],
      store_banners: [],
      store_featured_collections: [],
      store_featured_collection_items: [],
    });
    const service = {
      from: vi.fn((table: string) => ({ select: vi.fn(() => chain(table === "store_settings" ? [{ global_zalo_url: null }] : [])) })),
    };

    const home = await listStoreItems(session as never, searchable(service, ["item-1"]) as never, listQuery, access);

    expect(home.items[0]?.capabilities.canDemo).toBe(false);
  });

  it("loads fulfillment state through RLS before selecting its current immutable private asset", async () => {
    // Break caught: using service-role catalog lookup could fulfill a hidden item or a mismatched private asset.
    const session = sessionDb({
      store_categories: [{ id: "category-mini", is_active: true }],
      store_items: [storeItem("item-1", "vong-quay", { primary_preview_asset_id: "preview-1", access_type: "FREE" })],
      store_item_versions: [{
        id: "version-1", item_id: "item-1", status: "PUBLISHED", version_label: "1.0.0", version_number: 1,
        download_asset_id: "download-1", demo_prefix: "item-1/version-1/", entrypoint: "index.html",
      }],
    });
    const service = {
      from: vi.fn((table: string) => ({
        select: vi.fn((columns: string) => chain(table === "store_assets" ? columns.includes("original_filename") ? [{
          id: "download-1", item_id: "item-1", version_id: "version-1", asset_kind: "DOWNLOAD", bucket: "store-private-downloads",
          object_path: "item-1/version-1/app.zip", original_filename: "app.zip", sha256: "b".repeat(64), validation_state: "VALID",
        }] : [{
          id: "preview-1", item_id: "item-1", asset_kind: "PRIMARY_PREVIEW", bucket: "store-public-previews",
          object_path: "item-1/cover.webp", validation_state: "VALID",
        }] : [])),
      })),
    };

    const item = await getStoreFulfillmentItem(session as never, service as never, "vong-quay");

    expect(item).toMatchObject({
      id: "item-1",
      version: {
        id: "version-1",
        download: { privatePath: "item-1/version-1/app.zip", filename: "app.zip" },
        demo: { prefix: "item-1/version-1/", entrypoint: "index.html" },
      },
      preview: { bucket: "store-public-previews", objectPath: "item-1/cover.webp" },
    });
    expect(service.from).toHaveBeenCalledWith("store_assets");
    expect(session.from).not.toHaveBeenCalledWith("store_assets");
  });

  it.each([
    ["another item's bundle", "other-item/version-1/", "index.html"],
    ["another version's bundle", "item-1/version-2/", "index.html"],
    ["a traversal-like bundle path", "item-1/../version-1/", "index.html"],
    ["an absolute-like bundle path", "/item-1/version-1/", "index.html"],
    ["a non-index entrypoint", "item-1/version-1/", "play.html"],
  ])("withholds a Mini App demo when published metadata points to %s", async (_label, demoPrefix, entrypoint) => {
    // Break caught: stale or poisoned version metadata could make the teacher event endpoint synthesize an arbitrary public bundle URL.
    const session = sessionDb({
      store_categories: [{ id: "category-mini", is_active: true }],
      store_items: [storeItem("item-1", "vong-quay", { primary_preview_asset_id: null, access_type: "FREE" })],
      store_item_versions: [{
        id: "version-1", item_id: "item-1", status: "PUBLISHED", version_label: "1.0.0", version_number: 1,
        download_asset_id: null, demo_prefix: demoPrefix, entrypoint,
      }],
      store_assets: [],
    });
    const service = { from: vi.fn(() => ({ select: vi.fn(() => chain([])) })) };

    const item = await getStoreFulfillmentItem(session as never, service as never, "vong-quay");

    expect(item.version?.demo).toBeNull();
  });
});
