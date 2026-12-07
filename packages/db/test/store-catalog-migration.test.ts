import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const catalogMigrationUrl = new URL("../migrations/0109_store_catalog.sql", import.meta.url);
const metadataMigrationUrl = new URL("../migrations/0117_store_cms_product_metadata.sql", import.meta.url);
const commerceAttachmentMigrationUrl = new URL("../migrations/0128_store_commerce_attachment_and_phone.sql", import.meta.url);

describe("Store catalog migration contract", () => {
  it("keeps failed banners private and reserves public preview metadata for VALID banners", async () => {
    // Break caught: STAGING-only private metadata cannot persist a truthful rejected/quarantined banner result.
    const sql = await readFile(catalogMigrationUrl, "utf8");
    const assetTable = sql.slice(
      sql.indexOf("create table public.store_assets"),
      sql.indexOf("alter table public.store_items add constraint store_items_primary_preview_asset_fk"),
    );

    expect(assetTable).toContain(
      "validation_state in ('STAGING','REJECTED','QUARANTINED') and bucket = 'store-private-downloads'",
    );
    expect(assetTable).toContain(
      "validation_state = 'VALID' and bucket = 'store-public-previews'",
    );
    expect(assetTable).not.toContain(
      "validation_state = 'VALID' and bucket = 'store-private-downloads'",
    );
    expect(assetTable).not.toMatch(
      /validation_state in \([^)]*'REJECTED'[^)]*\) and bucket = 'store-public-previews'/u,
    );
  });

  it("keeps raw Store asset metadata server-only and indexes subject and grade search terms", async () => {
    // Break caught: granting authenticated SELECT exposes filenames, hashes, validation reports, and raw object paths.
    // Break caught: omitting subject/grade from the trigger makes approved discovery metadata unsearchable or stale after an edit.
    const sql = await readFile(catalogMigrationUrl, "utf8");
    const authenticatedGrant = sql.match(/grant select on ([\s\S]*?) to authenticated;/u)?.[1] ?? "";
    const policies = sql.slice(sql.indexOf("create policy store_categories_read_active"));
    const searchFunction = sql.slice(
      sql.indexOf("create function public.store_items_set_search_vector"),
      sql.indexOf("create function public.store_events_update_item_stats"),
    );

    expect(authenticatedGrant).not.toContain("store_assets");
    expect(policies).not.toContain("create policy store_assets_");
    expect(searchFunction).toContain("array_to_string(new.subjects, ' ')");
    expect(searchFunction).toContain("array_to_string(new.grade_levels, ' ')");
    expect(searchFunction).toContain("update of title, summary, description_markdown, tags, subjects, grade_levels");
  });

  it("adds backward-compatible product metadata without changing catalog access", async () => {
    // Break caught: old product rows must stay valid while the CMS gains price, demo, website, and contact phone fields.
    const [catalogSql, metadataSql] = await Promise.all([
      readFile(catalogMigrationUrl, "utf8"),
      readFile(metadataMigrationUrl, "utf8"),
    ]);

    expect(metadataSql).toMatch(/alter table public\.store_items\s+add column if not exists price_amount bigint not null default 0/iu);
    expect(metadataSql).toMatch(/alter table public\.store_items\s+add column if not exists demo_video_url text/iu);
    expect(metadataSql).toMatch(/alter table public\.store_items\s+add column if not exists website_url text/iu);
    expect(metadataSql).toMatch(/alter table public\.store_item_contacts\s+add column if not exists phone text/iu);
    expect(metadataSql).toContain("store_items_price_amount_nonnegative");
    expect(metadataSql).toContain("store_items_demo_video_url_https");
    expect(metadataSql).toContain("store_items_website_url_https");
    for (const constraintName of [
      "store_items_price_amount_nonnegative",
      "store_items_demo_video_url_https",
      "store_items_website_url_https",
    ]) {
      expect(metadataSql).toMatch(new RegExp(
        `conname = '${constraintName}'[\\s\\S]{0,240}conrelid = 'public\\.store_items'::regclass[\\s\\S]{0,120}contype = 'c'`,
        "u",
      ));
    }
    expect(metadataSql).not.toMatch(/\bdrop\s+column\b/iu);
    expect(metadataSql).not.toMatch(/\b(revoke|grant)\b[\s\S]*store_(item_contacts|assets)/iu);
    expect(catalogSql).toContain("check ((item_type = 'SERVICE') = (access_type = 'CONTACT'))");
    expect(catalogSql).toContain("grant select on public.store_categories, public.store_items, public.store_item_versions, public.store_banners");
  });

  it("permits a phone-only product contact and unrestricted private attachment MIME types", async () => {
    // Break caught: requiring a Zalo URL rejects a valid call-only seller, while a MIME allowlist blocks ordinary product files.
    const sql = await readFile(commerceAttachmentMigrationUrl, "utf8");

    expect(sql).toMatch(/alter table public\.store_item_contacts\s+alter column destination_url drop not null/iu);
    expect(sql).toMatch(/update storage\.buckets\s+set allowed_mime_types = null\s+where id = 'store-private-downloads'/iu);
    expect(sql).not.toMatch(/\bdrop\s+(table|schema|column)\b/iu);
  });
});
