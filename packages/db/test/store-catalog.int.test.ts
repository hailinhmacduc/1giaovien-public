import { config } from "dotenv";
import { readFile } from "node:fs/promises";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

config({ path: new URL("../../../.env", import.meta.url).pathname });

const databaseUrl = process.env.DATABASE_URL!;
const pool = new pg.Pool({ connectionString: databaseUrl, allowExitOnIdle: true });
const metadataMigrationUrl = new URL("../migrations/0117_store_cms_product_metadata.sql", import.meta.url);
const cleanupItemIds: string[] = [];
const cleanupAssetIds: string[] = [];
const cleanupUserIds: string[] = [];

async function seedPublishedItem() {
  const userId = crypto.randomUUID();
  const suffix = crypto.randomUUID();
  await pool.query("insert into auth.users (id, email) values ($1, $2)", [userId, `store-catalog-${suffix}@example.test`]);
  const category = await pool.query<{ id: string }>("select id from public.store_categories where key = 'MINI_GAME'");
  const item = await pool.query<{ id: string }>(
    `insert into public.store_items (
       category_id, slug, item_type, access_type, lifecycle_state, title, summary,
       description_markdown, tags, created_by, updated_by, published_at
     ) values ($1, $2, 'MINI_APP', 'FREE', 'PUBLISHED', 'Vòng quay gọi tên',
       'Chọn ngẫu nhiên học sinh trong lớp', 'Vòng quay không dấu', array['hoat dong'], $3, $3, now())
     returning id`,
    [category.rows[0]!.id, `vong-quay-goi-ten-${suffix}`, userId],
  );
  cleanupItemIds.push(item.rows[0]!.id);
  cleanupUserIds.push(userId);
  return { itemId: item.rows[0]!.id, userId };
}

async function createStoreAuthor() {
  const userId = crypto.randomUUID();
  await pool.query("insert into auth.users (id, email) values ($1, $2)", [userId, `store-author-${userId}@example.test`]);
  cleanupUserIds.push(userId);
  const category = await pool.query<{ id: string }>("select id from public.store_categories where key = 'MINI_GAME'");
  return { userId, categoryId: category.rows[0]!.id };
}

describe("Store catalog schema", () => {
  beforeAll(async () => {
    await pool.query("select 1");
  });

  afterAll(async () => {
    if (cleanupItemIds.length) await pool.query("delete from public.store_events where item_id = any($1::uuid[])", [cleanupItemIds]);
    if (cleanupAssetIds.length) await pool.query("delete from public.store_assets where id = any($1::uuid[])", [cleanupAssetIds]);
    if (cleanupItemIds.length) await pool.query("delete from public.store_items where id = any($1::uuid[])", [cleanupItemIds]);
    if (cleanupUserIds.length) await pool.query("delete from auth.users where id = any($1::uuid[])", [cleanupUserIds]);
    await pool.end();
  });

  it("creates the Store catalog tables with catalog-only authenticated privileges", async () => {
    const tables = await pool.query<{ table_name: string }>(
      `select table_name
         from information_schema.tables
        where table_schema = 'public'
          and table_name like 'store_%'
        order by table_name`,
    );
    const tableNames = tables.rows.map((row) => row.table_name);
    expect(tableNames).toEqual(expect.arrayContaining([
      "store_categories", "store_items", "store_item_versions", "store_assets",
      "store_item_contacts", "store_settings", "store_banners",
      "store_featured_collections", "store_featured_collection_items",
      "store_events", "store_item_stats",
    ]));

    const privileges = await pool.query<{ can_read_items: boolean; anon_can_read_items: boolean; can_read_contacts: boolean; can_read_events: boolean }>(
      `select has_table_privilege('authenticated', 'public.store_items', 'select') as can_read_items,
              has_table_privilege('anon', 'public.store_items', 'select') as anon_can_read_items,
              has_table_privilege('authenticated', 'public.store_item_contacts', 'select') as can_read_contacts,
              has_table_privilege('authenticated', 'public.store_events', 'select') as can_read_events`,
    );
    expect(privileges.rows[0]).toEqual({ can_read_items: true, anon_can_read_items: false, can_read_contacts: false, can_read_events: false });

    const policies = await pool.query<{ tablename: string }>(
      `select distinct tablename
         from pg_policies
        where schemaname = 'public' and tablename like 'store_%'`,
    );
    expect(policies.rows.map((row) => row.tablename).sort()).toEqual([
      "store_banners", "store_categories", "store_featured_collection_items",
      "store_featured_collections", "store_item_versions", "store_items",
    ]);

    const rls = await pool.query<{ relname: string; relrowsecurity: boolean }>(
      `select relname, relrowsecurity
         from pg_class
        where relnamespace = 'public'::regnamespace and relname = any($1::text[])
        order by relname`,
      [tableNames],
    );
    expect(rls.rows).toHaveLength(11);
    expect(rls.rows.every((row) => row.relrowsecurity)).toBe(true);

    const rolePrivileges = await pool.query<{ grantee: string; table_name: string; privilege_type: string }>(
      `select grantee, table_name, privilege_type
         from information_schema.role_table_grants
        where table_schema = 'public'
          and table_name = any($1::text[])
          and grantee = any(array['anon', 'authenticated', 'service_role'])
        order by grantee, table_name, privilege_type`,
      [tableNames],
    );
    expect(rolePrivileges.rows.filter((row) => row.grantee === "anon")).toEqual([]);
    expect(rolePrivileges.rows.filter((row) => row.grantee === "authenticated")).toEqual([
      { grantee: "authenticated", table_name: "store_banners", privilege_type: "SELECT" },
      { grantee: "authenticated", table_name: "store_categories", privilege_type: "SELECT" },
      { grantee: "authenticated", table_name: "store_featured_collection_items", privilege_type: "SELECT" },
      { grantee: "authenticated", table_name: "store_featured_collections", privilege_type: "SELECT" },
      { grantee: "authenticated", table_name: "store_item_versions", privilege_type: "SELECT" },
      { grantee: "authenticated", table_name: "store_items", privilege_type: "SELECT" },
    ]);
    expect(new Set(rolePrivileges.rows.filter((row) => row.grantee === "service_role").map((row) => row.privilege_type))).toEqual(
      new Set(["DELETE", "INSERT", "SELECT", "UPDATE"]),
    );
  });

  it("seeds Store plan entitlement modes for all billing plans", async () => {
    const entitlements = await pool.query<{ key: string; access_mode: string }>(
      `select plan.key, entitlement.access_mode
         from public.plan_entitlements entitlement
         join public.billing_plans plan on plan.id = entitlement.plan_id
        where entitlement.feature_key = 'store.pro_included'
        order by plan.key`,
    );
    const entitlementMode = (planKey: string, featureKey: string) =>
      entitlements.rows.find((row) => row.key === planKey && featureKey === "store.pro_included")?.access_mode;
    expect(entitlementMode("LITE", "store.pro_included")).toBe("DISABLED");
    expect(entitlementMode("STANDARD", "store.pro_included")).toBe("DISABLED");
    expect(entitlementMode("PRO", "store.pro_included")).toBe("ENABLED");
    expect(entitlementMode("TEAM", "store.pro_included")).toBe("ENABLED");
  });

  it("rejects a PAID_FUTURE item inserted directly as published", async () => {
    const author = await createStoreAuthor();
    await expect(pool.query(
      `insert into public.store_items (
         category_id, slug, item_type, access_type, lifecycle_state, title, summary, created_by, updated_by, published_at
       ) values ($1, $2, 'MINI_APP', 'PAID_FUTURE', 'PUBLISHED', 'Future paid item', 'Not supported in the MVP', $3, $3, now())`,
      [author.categoryId, `future-paid-direct-${crypto.randomUUID()}`, author.userId],
    )).rejects.toMatchObject({ code: "23514" });
  });

  it("rejects transitioning a PAID_FUTURE draft to published", async () => {
    const author = await createStoreAuthor();
    const draft = await pool.query<{ id: string }>(
      `insert into public.store_items (
         category_id, slug, item_type, access_type, lifecycle_state, title, summary, created_by, updated_by
       ) values ($1, $2, 'MINI_APP', 'PAID_FUTURE', 'DRAFT', 'Future paid draft', 'Not supported in the MVP', $3, $3)
       returning id`,
      [author.categoryId, `future-paid-transition-${crypto.randomUUID()}`, author.userId],
    );
    cleanupItemIds.push(draft.rows[0]!.id);
    await expect(pool.query(
      "update public.store_items set lifecycle_state = 'PUBLISHED', published_at = now() where id = $1",
      [draft.rows[0]!.id],
    )).rejects.toMatchObject({ code: "23514" });
  });

  it("keeps old-style items valid while enforcing product metadata defaults and HTTPS URLs", async () => {
    const author = await createStoreAuthor();
    const item = await pool.query<{ id: string; price_amount: string; demo_video_url: string | null; website_url: string | null }>(
      `insert into public.store_items (
         category_id, slug, item_type, access_type, lifecycle_state, title, summary, created_by, updated_by
       ) values ($1, $2, 'MINI_APP', 'FREE', 'DRAFT', 'Metadata-compatible item', 'Old write shape remains valid', $3, $3)
       returning id, price_amount, demo_video_url, website_url`,
      [author.categoryId, `metadata-defaults-${crypto.randomUUID()}`, author.userId],
    );
    cleanupItemIds.push(item.rows[0]!.id);
    expect(item.rows[0]).toMatchObject({ price_amount: "0", demo_video_url: null, website_url: null });

    const serviceCategory = await pool.query<{ id: string }>("select id from public.store_categories where key = 'SERVICE'");
    const contactItem = await pool.query<{ id: string }>(
      `insert into public.store_items (
         category_id, slug, item_type, access_type, lifecycle_state, title, summary, created_by, updated_by
       ) values ($1, $2, 'SERVICE', 'CONTACT', 'DRAFT', 'Metadata contact item', 'Old contact write shape remains valid', $3, $3)
       returning id`,
      [serviceCategory.rows[0]!.id, `metadata-contact-${crypto.randomUUID()}`, author.userId],
    );
    cleanupItemIds.push(contactItem.rows[0]!.id);
    const contact = await pool.query<{ phone: string | null }>(
      "insert into public.store_item_contacts (item_id, destination_url, updated_by) values ($1, $2, $3) returning phone",
      [contactItem.rows[0]!.id, "https://zalo.me/example", author.userId],
    );
    expect(contact.rows[0]).toEqual({ phone: null });

    await expect(pool.query(
      "update public.store_items set price_amount = -1 where id = $1",
      [item.rows[0]!.id],
    )).rejects.toMatchObject({ code: "23514" });
    await expect(pool.query(
      "update public.store_items set demo_video_url = 'http://youtu.be/demo' where id = $1",
      [item.rows[0]!.id],
    )).rejects.toMatchObject({ code: "23514" });
    await expect(pool.query(
      "update public.store_items set website_url = 'http://example.test' where id = $1",
      [item.rows[0]!.id],
    )).rejects.toMatchObject({ code: "23514" });
  });

  it("reruns the metadata migration idempotently against target-bound constraints", async () => {
    const url = new URL(databaseUrl);
    if (!["127.0.0.1", "localhost", "::1"].includes(url.hostname)) {
      throw new Error("Store catalog migration rerun requires a local disposable database");
    }
    url.username = "supabase_admin";
    const owner = new pg.Client({ connectionString: url.toString() });
    const migration = await readFile(metadataMigrationUrl, "utf8");
    await owner.connect();
    try {
      await expect(owner.query(migration)).resolves.toBeDefined();
      await expect(owner.query(migration)).resolves.toBeDefined();
      const constraints = await owner.query<{ conname: string; contype: string }>(
        `select conname, contype from pg_constraint
          where conrelid = 'public.store_items'::regclass
            and conname = any($1::text[])
          order by conname`,
        [[
          "store_items_demo_video_url_https",
          "store_items_price_amount_nonnegative",
          "store_items_website_url_https",
        ]],
      );
      expect(constraints.rows).toEqual([
        { conname: "store_items_demo_video_url_https", contype: "c" },
        { conname: "store_items_price_amount_nonnegative", contype: "c" },
        { conname: "store_items_website_url_https", contype: "c" },
      ]);
    } finally {
      await owner.end();
    }
  });

  it("keeps failed banners private while permitting only valid banners in the public preview bucket", async () => {
    // Break caught: the original constraint could not persist truthful REJECTED/QUARANTINED banner outcomes.
    const author = await createStoreAuthor();
    for (const state of ["REJECTED", "QUARANTINED"] as const) {
      const asset = await pool.query<{ id: string }>(
        `insert into public.store_assets (
           asset_kind, bucket, object_path, original_filename, mime_type, byte_size, sha256,
           validation_state, validation_report, created_by
         ) values ('BANNER_DESKTOP', 'store-private-downloads', $1, 'banner.png', 'image/png', 1, $2, $3, '{}', $4)
         returning id`,
        [`_staging/${crypto.randomUUID()}/banner.png`, "0".repeat(64), state, author.userId],
      );
      cleanupAssetIds.push(asset.rows[0]!.id);
    }

    await expect(pool.query(
      `insert into public.store_assets (
         asset_kind, bucket, object_path, original_filename, mime_type, byte_size, sha256,
         validation_state, validation_report, created_by
       ) values ('BANNER_DESKTOP', 'store-private-downloads', $1, 'banner.webp', 'image/webp', 1, $2, 'VALID', '{}', $3)`,
      [`banners/${crypto.randomUUID()}.webp`, "a".repeat(64), author.userId],
    )).rejects.toMatchObject({ code: "23514" });

    await expect(pool.query(
      `insert into public.store_assets (
         asset_kind, bucket, object_path, original_filename, mime_type, byte_size, sha256,
         validation_state, validation_report, created_by
       ) values ('BANNER_DESKTOP', 'store-public-previews', $1, 'banner.png', 'image/png', 1, $2, 'REJECTED', '{}', $3)`,
      [`banners/${crypto.randomUUID()}.webp`, "0".repeat(64), author.userId],
    )).rejects.toMatchObject({ code: "23514" });
  });

  it("finds accent-insensitive published items and updates download statistics once per dedupe key", async () => {
    const fixture = await seedPublishedItem();
    const accented = await pool.query<{ item_id: string }>(
      "select item_id from public.store_search_published_item_ids($1, $2, $3, $4, $5, $6)",
      ["Vòng quay", [], null, null, 0, 24],
    );
    const unaccented = await pool.query<{ item_id: string }>(
      "select item_id from public.store_search_published_item_ids($1, $2, $3, $4, $5, $6)",
      ["vong quay", [], null, null, 0, 24],
    );
    const searchIds = await pool.query<{ title: string }>(
      "select title from public.store_items where id = any($1::uuid[])",
      [accented.rows.map((row) => row.item_id)],
    );
    expect(searchIds.rows.map((row) => row.title)).toContain("Vòng quay gọi tên");
    expect(unaccented.rows.map((row) => row.item_id)).toEqual(accented.rows.map((row) => row.item_id));

    await pool.query(
      `insert into public.store_events (item_id, user_id, event_type, dedupe_key)
       values ($1, $2, 'DOWNLOAD', 'download-once'), ($1, $2, 'DOWNLOAD', 'download-once')
       on conflict do nothing`,
      [fixture.itemId, fixture.userId],
    );
    const stats = await pool.query<{ download_count: number }>(
      "select download_count from public.store_item_stats where item_id = $1",
      [fixture.itemId],
    );
    expect(Number(stats.rows[0]!.download_count)).toBe(1);
  });

  it("finds published items by subject or grade and refreshes those terms after metadata updates", async () => {
    // Break caught: leaving subjects/grade_levels out of the tsvector or trigger update list makes discovery incomplete and stale.
    const author = await createStoreAuthor();
    const item = await pool.query<{ id: string }>(
      `insert into public.store_items (
         category_id, slug, item_type, access_type, lifecycle_state, title, summary,
         description_markdown, tags, subjects, grade_levels, created_by, updated_by, published_at
       ) values ($1, $2, 'MINI_APP', 'FREE', 'PUBLISHED', 'Hộp công cụ lớp học',
         'Hoạt động tương tác', '', '{}', array['Sinh học'], array['Lớp 9'], $3, $3, now())
       returning id`,
      [author.categoryId, `subject-grade-search-${crypto.randomUUID()}`, author.userId],
    );
    cleanupItemIds.push(item.rows[0]!.id);

    const search = async (query: string) => pool.query<{ item_id: string }>(
      "select item_id from public.store_search_published_item_ids($1, $2, $3, $4, $5, $6)",
      [query, [], null, null, 0, 24],
    );
    expect((await search("sinh hoc")).rows.map((row) => row.item_id)).toContain(item.rows[0]!.id);
    expect((await search("lop 9")).rows.map((row) => row.item_id)).toContain(item.rows[0]!.id);

    await pool.query(
      "update public.store_items set subjects = array['Vật lý'], grade_levels = array['Lớp 10'] where id = $1",
      [item.rows[0]!.id],
    );
    expect((await search("sinh hoc")).rows.map((row) => row.item_id)).not.toContain(item.rows[0]!.id);
    expect((await search("lop 9")).rows.map((row) => row.item_id)).not.toContain(item.rows[0]!.id);
    expect((await search("vat ly")).rows.map((row) => row.item_id)).toContain(item.rows[0]!.id);
    expect((await search("lop 10")).rows.map((row) => row.item_id)).toContain(item.rows[0]!.id);
  });
});
