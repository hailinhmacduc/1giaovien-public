import { describe, expect, it } from "vitest";
import { getAdminStoreBanners, getAdminStoreCollections, getAdminStoreForm, getAdminStoreItem, getAdminStorePage, listAdminStore } from "../lib/store/admin-service.js";

function database() {
  const reads: Array<{ table: string; columns: string; filters: Array<[string, unknown]> }> = [];
  const rows: Record<string, Record<string, unknown>[]> = {
    store_items: [{ id: "22222222-2222-4222-8222-222222222222", title: "Requested", item_type: "RESOURCE", access_type: "FREE", lifecycle_state: "DRAFT" }, { id: "other", title: "Other" }],
    store_categories: [{ id: "category", key: "TEST", name: "Danh mục", is_active: true }],
    store_assets: [{ id: "asset", item_id: "22222222-2222-4222-8222-222222222222", validation_report: { code: "VALID", huge: "private" } }],
  };
  return { reads, service: { from(table: string) {
    return { select(columns: string) {
      const read = { table, columns, filters: [] as Array<[string, unknown]> };
      reads.push(read);
      const query = {
        order() { return query; },
        range() { return query; },
        eq(column: string, value: unknown) { read.filters.push([column, value]); return query; },
        in(column: string, value: unknown[]) { read.filters.push([column, value]); return query; },
        then(resolve: (value: unknown) => unknown) { return Promise.resolve(resolve({ data: (rows[table] ?? []).filter(row => read.filters.every(([key, value]) => Array.isArray(value) ? value.includes(row[key]) : row[key] === value)).map(row => Object.fromEntries(columns.split(",").map(column => [column.trim(), row[column.trim()]]))), error: null })); },
      };
      return query;
    } };
  } } };
}

describe("Admin Store scoped reads", () => {
  it("reads banner and collection endpoints without loading item assets or validation history", async () => {
    const db = database();
    expect(await getAdminStoreBanners(db.service as never)).toEqual([]);
    expect(await getAdminStoreCollections(db.service as never)).toEqual([]);
    expect(db.reads.map(read => read.table)).toEqual(["store_banners", "store_featured_collections", "store_featured_collection_items"]);
  });
  it("treats a malformed item id as missing without querying catalog tables", async () => {
    const db = database();
    expect((await getAdminStoreItem(db.service as never, "missing")).item).toBeNull();
    expect(db.reads).toEqual([]);
  });
  it("loads a true counted catalog page and only that page's children", async () => {
    const db = database();
    const service = { ...db.service, rpc: async () => ({ data: { itemIds: ["22222222-2222-4222-8222-222222222222"], total: 125, summary: { total: 200, published: 100, downloads: 300 } }, error: null }) };
    const result = await getAdminStorePage(service as never, { page: 7, pageSize: 20 });
    expect(result.total).toBe(125);
    expect(result.store.items.map(item => item.title)).toEqual(["Requested"]);
    expect(db.reads.find(read => read.table === "store_assets")?.filters).toEqual([["item_id", ["22222222-2222-4222-8222-222222222222"]]]);
  });
  it("opens a new form using categories and settings only", async () => {
    const db = database();
    const form = await getAdminStoreForm(db.service as never);
    expect(form.categories[0]?.name).toBe("Danh mục");
    expect(db.reads.map(read => read.table).sort()).toEqual(["store_categories", "store_settings"]);
  });

  it("loads the exact edited item and restricts its children to that id", async () => {
    const db = database();
    const result = await getAdminStoreItem(db.service as never, "22222222-2222-4222-8222-222222222222");
    expect(result.item?.title).toBe("Requested");
    expect(db.reads.find(read => read.table === "store_items")?.filters).toEqual([["id", "22222222-2222-4222-8222-222222222222"]]);
    for (const table of ["store_assets", "store_item_versions", "store_item_contacts", "store_item_stats"]) {
      expect(db.reads.find(read => read.table === table)?.filters).toEqual([["item_id", "22222222-2222-4222-8222-222222222222"]]);
    }
    expect(db.reads.some(read => ["store_banners", "store_featured_collections", "store_featured_collection_items"].includes(read.table))).toBe(false);
  });

  it("keeps large validation reports out of catalog reads", async () => {
    const db = database();
    const catalog = await listAdminStore(db.service as never);
    expect(catalog.items).toHaveLength(2);
    expect(db.reads.find(read => read.table === "store_assets")?.columns.split(",").map(column => column.trim())).not.toContain("validation_report");
  });
});
