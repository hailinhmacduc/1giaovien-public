import "server-only";

import type { PoolClient } from "pg";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { StoreError, toStoreError, type StoreErrorCode } from "./errors.js";
import { parseStoreItemInput, storePhoneSchema } from "./input.js";
import type {
  StoreAdminAssetDto,
  StoreAdminCatalogDto,
  StoreAdminItemDto,
  StoreAdminItemMutationInput,
  StoreAdminVersionDto,
  StoreAssetKind,
  StoreBannerInput,
  StoreCategoryInput,
  StoreCollectionInput,
  StoreItemContactInput,
  StorePublishBlocker,
  StoreSettingsInput,
} from "./types.js";
import { isAllowedZaloUrl, storePublicObjectUrl } from "./urls.js";
import { cacheAdminRead, invalidateAdminReads } from "../admin/admin-read-cache.js";

export const STORE_ADMIN_BODY_BYTES = 64 * 1024;

const UUID = z.string().uuid();
const ITEM_TYPES = ["MINI_APP", "TEMPLATE", "RESOURCE", "SERVICE"] as const;
const CATEGORY_KEY = /^[A-Z][A-Z0-9_]{1,63}$/u;
const SHA256 = /^[a-f0-9]{64}$/u;
const SAFE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const PUBLISH_BLOCKERS = new Set<StorePublishBlocker>([
  "ITEM_ARCHIVED", "TITLE_REQUIRED", "SLUG_REQUIRED", "SUMMARY_REQUIRED", "TYPE_INVALID", "ACCESS_INVALID",
  "PAID_FUTURE_NOT_PUBLISHABLE", "CATEGORY_INACTIVE", "CATEGORY_TYPE_MISMATCH", "PRIMARY_PREVIEW_REQUIRED",
  "PRIMARY_PREVIEW_INVALID", "CURRENT_VERSION_REQUIRED", "CURRENT_VERSION_INVALID", "DOWNLOAD_ASSET_REQUIRED",
  "DOWNLOAD_ASSET_INVALID",
  "DELETE_NEVER_PUBLISHED_ONLY",
]);
const ADMIN_ITEM_ERROR_FIELDS = new Set(["categoryId", "priceAmount", "demoVideoUrl", "websiteUrl", "externalAccessUrl", "contactUrl", "phone"] as const);
type AdminItemErrorField = "categoryId" | "priceAmount" | "demoVideoUrl" | "websiteUrl" | "externalAccessUrl" | "contactUrl" | "phone";

type Row = Record<string, unknown>;

const text = (max: number, min = 0) => z.string()
  .transform((value) => value.trim().normalize("NFC"))
  .pipe(z.string().min(min).max(max));
const nullableText = (max: number) => text(max, 1).nullable();
const timestamp = z.string().datetime({ offset: true }).transform((value) => new Date(value).toISOString()).nullable();
const contactSchema = z.object({
  destinationUrl: text(512, 1).refine(isAllowedZaloUrl, "invalid Zalo URL").nullable(),
  buttonLabel: text(120, 1),
  phone: storePhoneSchema.nullable().optional().default(null),
  priceLabel: nullableText(120),
  turnaroundLabel: nullableText(120),
  supportHours: nullableText(240),
  useGlobalFallback: z.boolean(),
}).strict();

const categorySchema = z.object({
  id: UUID.nullable(),
  key: text(64, 2).refine((value) => CATEGORY_KEY.test(value), "invalid category key"),
  name: text(120, 1),
  description: nullableText(1_000),
  iconKey: text(80, 1).refine((value) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(value), "invalid icon key"),
  itemType: z.enum(ITEM_TYPES).nullable(),
  sortOrder: z.number().int().min(-1_000_000).max(1_000_000),
  isActive: z.boolean(),
}).strict();

const collectionSchema = z.object({
  id: UUID.nullable(),
  key: text(64, 2).refine((value) => CATEGORY_KEY.test(value), "invalid collection key"),
  title: text(160, 1),
  isActive: z.boolean(),
  activeFrom: timestamp,
  activeUntil: timestamp,
  itemIds: z.array(UUID).max(100),
}).strict().superRefine((value, context) => {
  if (new Set(value.itemIds).size !== value.itemIds.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["itemIds"], message: "duplicate item id" });
  }
  if (value.activeFrom && value.activeUntil && value.activeUntil <= value.activeFrom) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["activeUntil"], message: "invalid active window" });
  }
});

const bannerSchema = z.object({
  id: UUID.nullable(),
  name: text(120, 1),
  headline: text(200, 1),
  subheadline: text(240, 1),
  body: nullableText(1_000),
  ctaLabel: text(120, 1),
  ctaHref: text(512, 1).refine(isStoreCtaPath, "invalid Store CTA"),
  desktopAssetId: UUID,
  mobileAssetId: UUID.nullable(),
  theme: z.literal("BLUE_GOLD"),
  sortOrder: z.number().int().min(-1_000_000).max(1_000_000),
  activeFrom: timestamp,
  activeUntil: timestamp,
  isActive: z.boolean(),
}).strict().superRefine((value, context) => {
  if (value.activeFrom && value.activeUntil && value.activeUntil <= value.activeFrom) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["activeUntil"], message: "invalid active window" });
  }
});

const settingsSchema = z.object({
  globalZaloUrl: text(512, 1).refine(isAllowedZaloUrl, "invalid Zalo URL").nullable(),
  globalZaloLabel: text(120, 1),
  supportHours: nullableText(240),
}).strict();

const publishSchema = z.object({ versionId: UUID.nullable() }).strict();
const emptyActionSchema = z.object({}).strict();

export function parseBoundedJson(source: string, maximumBytes = STORE_ADMIN_BODY_BYTES): unknown {
  if (!Number.isSafeInteger(maximumBytes) || maximumBytes <= 0 || new TextEncoder().encode(source).byteLength > maximumBytes) {
    throw new StoreError("STORE_INVALID_INPUT");
  }
  if (source.trim() === "") return {};
  try {
    return JSON.parse(source) as unknown;
  } catch {
    throw new StoreError("STORE_INVALID_INPUT");
  }
}

export function parseStoreAdminItemInput(value: unknown): StoreAdminItemMutationInput {
  if (!isPlainObject(value)) throw new StoreError("STORE_INVALID_INPUT");
  const { contact, ...itemValue } = value;
  const item = parseStoreItemInput(itemValue);
  let parsedContact: StoreItemContactInput | null | undefined;
  if (Object.prototype.hasOwnProperty.call(value, "contact")) {
    if (contact === null) parsedContact = null;
    else {
      const parsed = contactSchema.safeParse(contact);
      if (!parsed.success) {
        const contactField = parsed.error.issues[0]?.path[0];
        const field = contactField === "destinationUrl" ? "contactUrl" : contactField === "phone" ? "phone" : undefined;
        throw new StoreError("STORE_INVALID_INPUT", "STORE_INVALID_INPUT", field ? { field } : undefined);
      }
      parsedContact = parsed.data;
    }
  }
  return parsedContact === undefined ? item : { ...item, contact: parsedContact };
}

export function parseStoreCategoryInput(value: unknown): StoreCategoryInput {
  return parseSchema(categorySchema, value);
}

export function parseStoreCollectionInput(value: unknown): StoreCollectionInput {
  return parseSchema(collectionSchema, value);
}

export function parseStoreBannerInput(value: unknown): StoreBannerInput {
  return parseSchema(bannerSchema, value);
}

export function parseStoreSettingsInput(value: unknown): StoreSettingsInput {
  return parseSchema(settingsSchema, value);
}

export function parseStorePublishInput(value: unknown): { versionId: string | null } {
  return parseSchema(publishSchema, value);
}

export function parseStoreEmptyAction(value: unknown): Record<string, never> {
  return parseSchema(emptyActionSchema, value) as Record<string, never>;
}

export function adminStoreErrorResponse(error: unknown): {
  error: { code: StoreErrorCode; message: string; blockers?: StorePublishBlocker[]; field?: AdminItemErrorField };
} {
  const resolved = toStoreError(error);
  const blockers = resolved.code === "STORE_PUBLISH_BLOCKED" && Array.isArray(resolved.details)
    ? uniqueBlockers(resolved.details)
    : [];
  const field = resolved.code === "STORE_INVALID_INPUT" ? safeAdminItemErrorField(resolved.details) : null;
  return {
    error: {
      code: resolved.code,
      message: resolved.message,
      ...(blockers.length > 0 ? { blockers } : {}),
      ...(field ? { field } : {}),
    },
  };
}

export function adminStoreAccessError(error: "unauthorized" | "forbidden") {
  const resolved = new StoreError(error === "unauthorized" ? "STORE_UNAUTHORIZED" : "STORE_FORBIDDEN", error);
  return { body: adminStoreErrorResponse(resolved), status: resolved.status };
}

export async function getAdminStoreForm(service: SupabaseClient, actorId?: string): Promise<Pick<StoreAdminCatalogDto, "categories" | "settings">> {
  if (actorId) return cacheAdminRead("store", actorId, ["form"], () => getAdminStoreForm(service));
  const [categories, settings] = await Promise.all([
    selectRows(service, "store_categories", "id, key, name, description, icon_key, item_type, sort_order, is_active"),
    selectRows(service, "store_settings", "singleton, global_zalo_url, global_zalo_label, support_hours"),
  ]);
  return { categories: categories.map(toCategory), settings: toSettings(settings[0]) };
}

export async function getAdminStoreItem(service: SupabaseClient, itemId: string) {
  if (!UUID.safeParse(itemId).success) return { item: null, categories: [], settings: toSettings(undefined) };
  const catalog = await listAdminStore(service, { itemId });
  return { item: catalog.items[0] ?? null, categories: catalog.categories, settings: catalog.settings };
}

export async function getAdminStoreBanners(service: SupabaseClient) {
  return (await selectRows(service, "store_banners", "id, name, headline, subheadline, body, cta_label, cta_href, desktop_asset_id, mobile_asset_id, theme, sort_order, active_from, active_until, is_active")).map(toBanner);
}

export async function getAdminStoreCollections(service: SupabaseClient): Promise<StoreAdminCatalogDto["collections"]> {
  const [collections, placements] = await Promise.all([
    selectRows(service, "store_featured_collections", "id, key, title, is_active, active_from, active_until"),
    selectRows(service, "store_featured_collection_items", "collection_id, item_id, position"),
  ]);
  return collections.map(collection => ({ id: stringValue(collection.id), key: stringValue(collection.key), title: stringValue(collection.title), isActive: collection.is_active === true, activeFrom: nullableTimestamp(collection.active_from), activeUntil: nullableTimestamp(collection.active_until), itemIds: placements.filter(placement => placement.collection_id === collection.id).sort((a, b) => numberValue(a.position) - numberValue(b.position)).map(placement => stringValue(placement.item_id)) }));
}

export type AdminStorePageQuery = { page?: number; pageSize?: number; search?: string; itemType?: string; categoryId?: string; lifecycleState?: string };
export type AdminStorePageData = { store: StoreAdminCatalogDto; page: number; pageSize: number; total: number; summary: { total: number; published: number; downloads: number } };
export async function getAdminStorePage(service: SupabaseClient, query: AdminStorePageQuery = {}, actorId?: string): Promise<AdminStorePageData> {
  const { page = 1, pageSize = 20, search = "", itemType = "ALL", categoryId = "ALL", lifecycleState = "ALL" } = query;
  if (!Number.isSafeInteger(page) || page < 1 || page > 1_000_000 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100 || search.length > 160
    || !["ALL", ...ITEM_TYPES].includes(itemType) || !["ALL", "DRAFT", "PUBLISHED", "HIDDEN", "ARCHIVED"].includes(lifecycleState) || (categoryId !== "ALL" && !UUID.safeParse(categoryId).success)) throw new StoreError("STORE_INVALID_INPUT");
  if (actorId) return cacheAdminRead("store", actorId, ["catalog", page, pageSize, search.trim(), itemType, categoryId, lifecycleState], () => getAdminStorePage(service, query));
  const result = await service.rpc("admin_store_page", { p_page: page, p_page_size: pageSize, p_search: search.trim(), p_item_type: itemType, p_category_id: categoryId === "ALL" ? null : categoryId, p_lifecycle: lifecycleState });
  if (result.error || !result.data || !Array.isArray(result.data.itemIds)) throw new StoreError("STORE_INTERNAL_ERROR");
  const store = await listAdminStore(service, { itemIds: result.data.itemIds as string[] });
  const order = new Map((result.data.itemIds as string[]).map((id, index) => [id, index]));
  store.items.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  return { store, page, pageSize, total: result.data.total as number, summary: result.data.summary as AdminStorePageData["summary"] };
}

export async function listAdminStore(service: SupabaseClient, scope?: { itemId: string } | { itemIds: string[] }): Promise<StoreAdminCatalogDto> {
  const read = (table: string, columns: string) => {
    if (scope && ["store_banners", "store_featured_collections", "store_featured_collection_items"].includes(table)) return Promise.resolve([] as Row[]);
    const column = table === "store_items" ? "id" : ["store_item_versions", "store_assets", "store_item_contacts", "store_item_stats"].includes(table) ? "item_id" : null;
    if (scope && column && "itemIds" in scope && scope.itemIds.length === 0) return Promise.resolve([] as Row[]);
    return selectRows(service, table, columns, scope && column ? [column, "itemId" in scope ? scope.itemId : scope.itemIds] : undefined);
  };
  const [categories, items, versions, assets, contacts, settingsRows, banners, collections, placements, stats] = await Promise.all([
    read("store_categories", "id, key, name, description, icon_key, item_type, sort_order, is_active"),
    read("store_items", "id, category_id, slug, item_type, access_type, lifecycle_state, title, summary, description_markdown, badge_label, tags, education_levels, subjects, grade_levels, price_amount, demo_video_url, website_url, external_access_url, primary_preview_asset_id, sort_order, published_at, published_by, created_at, updated_at"),
    read("store_item_versions", "id, item_id, version_label, version_number, status, entrypoint, file_format, compatibility, download_asset_id, demo_prefix, published_at, published_by"),
    read("store_assets", `id, item_id, version_id, asset_kind, bucket, object_path, original_filename, mime_type, byte_size, sha256, validation_state, ${scope && "itemId" in scope ? "validation_report" : "validation_code:validation_report->>code, validation_source_sha:validation_report->>sourceSha256"}`),
    read("store_item_contacts", "item_id, channel, destination_url, button_label, phone, price_label, turnaround_label, support_hours, use_global_fallback"),
    read("store_settings", "singleton, global_zalo_url, global_zalo_label, support_hours"),
    read("store_banners", "id, name, headline, subheadline, body, cta_label, cta_href, desktop_asset_id, mobile_asset_id, theme, sort_order, active_from, active_until, is_active"),
    read("store_featured_collections", "id, key, title, is_active, active_from, active_until"),
    read("store_featured_collection_items", "collection_id, item_id, position"),
    read("store_item_stats", "item_id, view_count, demo_open_count, download_count, preview_open_count, contact_zalo_count, upgrade_click_count"),
  ]);
  for (const asset of assets) {
    if (!scope || "itemIds" in scope) asset.validation_report = { code: asset.validation_code, sourceSha256: asset.validation_source_sha };
  }
  const settings = toSettings(settingsRows[0]);
  const assetDtos = assets.map(toAssetDto);
  const contactsByItem = new Map(contacts.map((row) => [stringValue(row.item_id), toContact(row)]));
  const statsByItem = new Map(stats.map((row) => [stringValue(row.item_id), row]));
  const versionsByItem = groupBy(versions, "item_id");
  const assetsByItem = groupBy(assets, "item_id");
  const categoryById = new Map(categories.map((row) => [stringValue(row.id), row]));

  return {
    items: items.map((item) => {
      const itemId = stringValue(item.id);
      const itemVersions = versionsByItem.get(itemId) ?? [];
      const selected = selectAdminVersion(itemVersions);
      const blockers = collectPublishBlockers({
        item,
        category: categoryById.get(stringValue(item.category_id)) ?? null,
        assets,
        version: selected,
        requestedVersionId: selected ? stringValue(selected.id) : null,
        contact: contacts.find((row) => stringValue(row.item_id) === itemId) ?? null,
        settings: settingsRows[0] ?? null,
      });
      return {
        ...toItemDto(item),
        contact: contactsByItem.get(itemId) ?? null,
        versions: itemVersions.map((row) => toVersionDto(row, assets)),
        assets: (assetsByItem.get(itemId) ?? []).map((row) => assetDtos[assets.indexOf(row)]!),
        stats: toStats(statsByItem.get(itemId)),
        publishBlockers: blockers,
      };
    }),
    assets: assetDtos,
    categories: categories.map(toCategory),
    collections: collections.map((collection) => ({
      id: stringValue(collection.id),
      key: stringValue(collection.key),
      title: stringValue(collection.title),
      isActive: collection.is_active === true,
      activeFrom: nullableTimestamp(collection.active_from),
      activeUntil: nullableTimestamp(collection.active_until),
      itemIds: placements
        .filter((placement) => stringValue(placement.collection_id) === stringValue(collection.id))
        .sort((left, right) => numberValue(left.position) - numberValue(right.position))
        .map((placement) => stringValue(placement.item_id)),
    })),
    banners: banners.map(toBanner),
    settings,
  };
}

export async function createStoreItem(
  service: SupabaseClient,
  actorUserId: string,
  input: StoreAdminItemMutationInput,
): Promise<StoreAdminItemDto> {
  requireUuid(actorUserId, "STORE_FORBIDDEN");
  await requireCompatibleCategory(service, input.categoryId, input.itemType);
  const { contact, ...metadata } = input;
  const inserted = await service.from("store_items").insert({
    ...itemWrite(metadata),
    lifecycle_state: "DRAFT",
    created_by: actorUserId,
    updated_by: actorUserId,
  }).select("id, category_id, slug, item_type, access_type, lifecycle_state, title, summary, description_markdown, badge_label, tags, education_levels, subjects, grade_levels, price_amount, demo_video_url, website_url, external_access_url, primary_preview_asset_id, sort_order, created_at, updated_at").single();
  if (inserted.error || !inserted.data) throw new StoreError("STORE_INTERNAL_ERROR");
  try {
    if (contact) await writeContact(service, stringValue(inserted.data.id), actorUserId, contact);
  } catch (error) {
    await service.from("store_items").delete().eq("id", stringValue(inserted.data.id)).eq("lifecycle_state", "DRAFT");
    throw error;
  }
  invalidateAdminReads("store");
  return toItemDto(inserted.data as unknown as Row);
}

export async function updateStoreItem(
  client: PoolClient,
  itemId: string,
  actorUserId: string,
  input: StoreAdminItemMutationInput,
): Promise<StoreAdminItemDto> {
  requireUuid(itemId, "STORE_ITEM_NOT_FOUND");
  requireUuid(actorUserId, "STORE_FORBIDDEN");
  const existing = await lockItem(client, itemId);
  if (existing.lifecycle_state === "ARCHIVED") throw new StoreError("STORE_INVALID_INPUT");
  if (existing.published_at !== null && existing.published_at !== undefined && existing.item_type !== input.itemType) {
    throw new StoreError("STORE_INVALID_INPUT");
  }
  const { contact, ...metadata } = input;
  const snapshot: Row = { ...existing, ...itemWrite(metadata) };
  const category = await firstRow(client, "select * from public.store_categories where id = $1::uuid for share", [input.categoryId]);

  if (existing.lifecycle_state === "PUBLISHED") {
    const preview = input.primaryPreviewAssetId
      ? await firstRow(client, "select * from public.store_assets where item_id = $1::uuid and id = $2::uuid for share", [itemId, input.primaryPreviewAssetId])
      : null;
    const version = await firstRow(client, "select * from public.store_item_versions where item_id = $1::uuid and status = 'PUBLISHED' for share", [itemId]);
    const download = version && typeof version.download_asset_id === "string"
      ? await firstRow(client, "select * from public.store_assets where item_id = $1::uuid and id = $2::uuid for share", [itemId, version.download_asset_id])
      : null;
    const existingContact = await firstRow(client, "select * from public.store_item_contacts where item_id = $1::uuid for update", [itemId]);
    const finalContact = contact === null ? null : contact === undefined ? existingContact : contactRow(itemId, actorUserId, contact);
    const settings = await firstRow(client, "select * from public.store_settings where singleton = true for share");
    const blockers = collectPublishBlockers({
      item: snapshot,
      category,
      assets: [preview, download].filter((row): row is Row => Boolean(row)),
      version,
      requestedVersionId: version ? stringValue(version.id) : null,
      contact: finalContact,
      settings,
    });
    if (blockers.length > 0) throw new StoreError("STORE_PUBLISH_BLOCKED", "STORE_PUBLISH_BLOCKED", blockers);
  } else if (!category || (category.item_type !== null && category.item_type !== input.itemType)) {
    throw new StoreError("STORE_INVALID_INPUT");
  }

  const updated = await client.query(
    `update public.store_items set
       category_id = $2::uuid, slug = $3, item_type = $4, access_type = $5,
       title = $6, summary = $7, description_markdown = $8, badge_label = $9,
       tags = $10::text[], education_levels = $11::text[], subjects = $12::text[], grade_levels = $13::text[],
       price_amount = $14::bigint, demo_video_url = $15, website_url = $16, external_access_url = $17,
       primary_preview_asset_id = $18::uuid, sort_order = $19, updated_by = $20::uuid, updated_at = now()
     where id = $1::uuid returning *`,
    [
      itemId, input.categoryId, input.slug, input.itemType, input.accessType, input.title, input.summary,
      input.descriptionMarkdown, input.badgeLabel, input.tags, input.educationLevels, input.subjects, input.gradeLevels,
      input.priceAmount, input.demoVideoUrl, input.websiteUrl, input.externalAccessUrl ?? null, input.primaryPreviewAssetId, input.sortOrder, actorUserId,
    ],
  );
  if (!updated.rows[0]) throw new StoreError("STORE_ITEM_NOT_FOUND");
  if (contact === null) {
    await client.query("delete from public.store_item_contacts where item_id = $1::uuid", [itemId]);
  } else if (contact !== undefined) {
    await writeContactTransaction(client, itemId, actorUserId, contact);
  }
  return toItemDto(updated.rows[0] as Row);
}

export async function publishStoreItem(
  client: PoolClient,
  itemId: string,
  actorUserId: string,
  versionId: string | null = null,
): Promise<StoreAdminItemDto> {
  requireUuid(itemId, "STORE_ITEM_NOT_FOUND");
  requireUuid(actorUserId, "STORE_FORBIDDEN");
  if (versionId !== null) requireUuid(versionId, "STORE_INVALID_INPUT");
  const item = await lockItem(client, itemId);
  const category = await firstRow(client, "select * from public.store_categories where id = $1::uuid for share", [item.category_id]);
  const preview = typeof item.primary_preview_asset_id === "string"
    ? await firstRow(client, "select * from public.store_assets where item_id = $1::uuid and id = $2::uuid for share", [itemId, item.primary_preview_asset_id])
    : null;
  const version = versionId
    ? await firstRow(client, "select * from public.store_item_versions where item_id = $1::uuid and id = $2::uuid for update", [itemId, versionId])
    : null;
  const download = version && typeof version.download_asset_id === "string"
    ? await firstRow(client, "select * from public.store_assets where item_id = $1::uuid and id = $2::uuid for share", [itemId, version.download_asset_id])
    : null;
  const contact = await firstRow(client, "select * from public.store_item_contacts where item_id = $1::uuid for share", [itemId]);
  const settings = await firstRow(client, "select * from public.store_settings where singleton = true for share");
  const assets = [preview, download].filter((row): row is Row => Boolean(row));
  const blockers = collectPublishBlockers({ item, category, assets, version, requestedVersionId: versionId, contact, settings });
  if (blockers.length > 0) throw new StoreError("STORE_PUBLISH_BLOCKED", "STORE_PUBLISH_BLOCKED", blockers);

  if (version) {
    await client.query(
      "update public.store_item_versions set status = 'ARCHIVED', updated_at = now() where item_id = $1::uuid and id <> $2::uuid and status = 'PUBLISHED'",
      [itemId, versionId],
    );
    await client.query(
      "update public.store_item_versions set status = 'PUBLISHED', published_at = coalesce(published_at, now()), published_by = $3::uuid, updated_at = now() where item_id = $1::uuid and id = $2::uuid returning *",
      [itemId, versionId, actorUserId],
    );
  }
  const updated = await client.query(
    "update public.store_items set lifecycle_state = 'PUBLISHED', published_at = coalesce(published_at, now()), published_by = $2::uuid, updated_by = $2::uuid, updated_at = now() where id = $1::uuid returning *",
    [itemId, actorUserId],
  );
  return toItemDto((updated.rows[0] ?? item) as Row);
}

export async function hideStoreItem(client: PoolClient, itemId: string, actorUserId: string): Promise<StoreAdminItemDto> {
  const item = await lockItem(client, itemId);
  requireUuid(actorUserId, "STORE_FORBIDDEN");
  if (item.lifecycle_state === "ARCHIVED" || item.lifecycle_state === "DRAFT") throw new StoreError("STORE_INVALID_INPUT");
  const updated = await client.query(
    "update public.store_items set lifecycle_state = 'HIDDEN', updated_by = $2::uuid, updated_at = now() where id = $1::uuid returning *",
    [itemId, actorUserId],
  );
  await removePlacements(client, item, actorUserId);
  return toItemDto((updated.rows[0] ?? item) as Row);
}

export async function archiveStoreItem(client: PoolClient, itemId: string, actorUserId: string): Promise<StoreAdminItemDto> {
  const item = await lockItem(client, itemId);
  requireUuid(actorUserId, "STORE_FORBIDDEN");
  if (item.lifecycle_state === "ARCHIVED") throw new StoreError("STORE_INVALID_INPUT");
  const updated = await client.query(
    "update public.store_items set lifecycle_state = 'ARCHIVED', updated_by = $2::uuid, updated_at = now() where id = $1::uuid returning *",
    [itemId, actorUserId],
  );
  await removePlacements(client, item, actorUserId);
  return toItemDto((updated.rows[0] ?? item) as Row);
}

export async function deleteStoreItem(client: PoolClient, itemId: string, actorUserId: string): Promise<void> {
  const item = await lockItem(client, itemId);
  requireUuid(actorUserId, "STORE_FORBIDDEN");
  const versionHistory = await client.query(
    "select id from public.store_item_versions where item_id = $1::uuid and (status <> 'DRAFT' or published_at is not null or published_by is not null) limit 1",
    [itemId],
  );
  const eventHistory = await client.query("select id from public.store_events where item_id = $1::uuid limit 1", [itemId]);
  if (item.lifecycle_state !== "DRAFT" || item.published_at !== null || item.published_by !== null || versionHistory.rows.length > 0 || eventHistory.rows.length > 0) {
    throw new StoreError("STORE_PUBLISH_BLOCKED", "STORE_PUBLISH_BLOCKED", ["DELETE_NEVER_PUBLISHED_ONLY"] satisfies StorePublishBlocker[]);
  }
  const removed = await client.query("delete from public.store_items where id = $1::uuid returning id", [itemId]);
  if (removed.rows.length !== 1) throw new StoreError("STORE_ITEM_NOT_FOUND");
}

export async function upsertStoreCategory(service: SupabaseClient, actorUserId: string, input: StoreCategoryInput): Promise<StoreCategoryInput> {
  requireUuid(actorUserId, "STORE_FORBIDDEN");
  const row = {
    key: input.key, name: input.name, description: input.description, icon_key: input.iconKey,
    item_type: input.itemType, sort_order: input.sortOrder, is_active: input.isActive, updated_at: new Date().toISOString(),
  };
  const query = input.id
    ? service.from("store_categories").update(row).eq("id", input.id)
    : service.from("store_categories").insert(row);
  const result = await query.select("id, key, name, description, icon_key, item_type, sort_order, is_active").single();
  if (result.error || !result.data) throw new StoreError("STORE_INTERNAL_ERROR");
  invalidateAdminReads("store");
  return toCategory(result.data as unknown as Row);
}

export async function upsertStoreCollection(client: PoolClient, actorUserId: string, input: StoreCollectionInput): Promise<StoreCollectionInput> {
  requireUuid(actorUserId, "STORE_FORBIDDEN");
  if (input.id !== null) {
    requireUuid(input.id, "STORE_INVALID_INPUT");
    const existing = await firstRow(
      client,
      "select * from public.store_featured_collections where id = $1::uuid for update",
      [input.id],
    );
    if (!existing) throw new StoreError("STORE_INVALID_INPUT");
  }

  const sortedItemIds = [...input.itemIds].sort();
  if (input.itemIds.length > 0) {
    const items = await client.query(
      "select item.id, item.lifecycle_state from public.store_items item where item.id = any($1::uuid[]) order by item.id for update",
      [sortedItemIds],
    );
    const rows = items.rows as Row[];
    if (rows.length !== sortedItemIds.length || rows.some((item, index) => item.id !== sortedItemIds[index] || item.lifecycle_state !== "PUBLISHED")) {
      throw new StoreError("STORE_INVALID_INPUT");
    }
  }

  const result = input.id
    ? await client.query(
      `update public.store_featured_collections set
         key = $2, title = $3, is_active = $4, active_from = $5::timestamptz, active_until = $6::timestamptz,
         updated_by = $7::uuid, updated_at = now()
       where id = $1::uuid returning *`,
      [input.id, input.key, input.title, input.isActive, input.activeFrom, input.activeUntil, actorUserId],
    )
    : await client.query(
      `insert into public.store_featured_collections (
         key, title, is_active, active_from, active_until, created_by, updated_by
       ) values ($1, $2, $3, $4::timestamptz, $5::timestamptz, $6::uuid, $6::uuid) returning *`,
      [input.key, input.title, input.isActive, input.activeFrom, input.activeUntil, actorUserId],
    );
  const collection = result.rows[0] as Row | undefined;
  if (!collection) throw new StoreError("STORE_INTERNAL_ERROR");
  const id = stringValue(collection.id);
  await client.query("delete from public.store_featured_collection_items where collection_id = $1::uuid", [id]);
  if (input.itemIds.length > 0) {
    await client.query(
      `insert into public.store_featured_collection_items (collection_id, item_id, position, created_by)
       select $1::uuid, placement.item_id, (placement.ordinality - 1)::integer, $3::uuid
       from unnest($2::uuid[]) with ordinality as placement(item_id, ordinality)`,
      [id, input.itemIds, actorUserId],
    );
  }
  return { ...toCollection(collection), itemIds: [...input.itemIds] };
}

export async function upsertStoreBanner(service: SupabaseClient, actorUserId: string, input: StoreBannerInput): Promise<StoreBannerInput> {
  requireUuid(actorUserId, "STORE_FORBIDDEN");
  const assetIds = [input.desktopAssetId, input.mobileAssetId].filter((id): id is string => Boolean(id));
  const assets = await service.from("store_assets")
    .select("id, item_id, version_id, asset_kind, bucket, object_path, sha256, validation_state, validation_report")
    .in("id", assetIds);
  if (assets.error) throw new StoreError("STORE_INTERNAL_ERROR");
  const rows = (assets.data ?? []) as unknown as Row[];
  if (!isValidBannerAsset(rows.find((row) => row.id === input.desktopAssetId), "BANNER_DESKTOP")
    || (input.mobileAssetId !== null && !isValidBannerAsset(rows.find((row) => row.id === input.mobileAssetId), "BANNER_MOBILE"))) {
    throw new StoreError("STORE_INVALID_INPUT");
  }
  const row = {
    name: input.name, headline: input.headline, subheadline: input.subheadline, body: input.body,
    cta_label: input.ctaLabel, cta_href: input.ctaHref, desktop_asset_id: input.desktopAssetId,
    mobile_asset_id: input.mobileAssetId, theme: input.theme, sort_order: input.sortOrder,
    active_from: input.activeFrom, active_until: input.activeUntil, is_active: input.isActive,
    updated_by: actorUserId, updated_at: new Date().toISOString(),
  };
  const query = input.id
    ? service.from("store_banners").update(row).eq("id", input.id)
    : service.from("store_banners").insert({ ...row, created_by: actorUserId });
  const result = await query.select("id, name, headline, subheadline, body, cta_label, cta_href, desktop_asset_id, mobile_asset_id, theme, sort_order, active_from, active_until, is_active").single();
  if (result.error || !result.data) throw new StoreError("STORE_INTERNAL_ERROR");
  invalidateAdminReads("store");
  return toBanner(result.data as unknown as Row);
}

export async function updateStoreSettings(service: SupabaseClient, actorUserId: string, input: StoreSettingsInput): Promise<StoreSettingsInput> {
  requireUuid(actorUserId, "STORE_FORBIDDEN");
  const result = await service.from("store_settings").upsert({
    singleton: true,
    global_zalo_url: input.globalZaloUrl,
    global_zalo_label: input.globalZaloLabel,
    support_hours: input.supportHours,
    updated_by: actorUserId,
    updated_at: new Date().toISOString(),
  }).select("global_zalo_url, global_zalo_label, support_hours").single();
  if (result.error || !result.data) throw new StoreError("STORE_INTERNAL_ERROR");
  invalidateAdminReads("store");
  return toSettings(result.data as unknown as Row);
}

function collectPublishBlockers(input: {
  item: Row;
  category: Row | null;
  assets: Row[];
  version: Row | null;
  requestedVersionId: string | null;
  contact: Row | null;
  settings: Row | null;
}): StorePublishBlocker[] {
  const blockers: StorePublishBlocker[] = [];
  const { item, category, assets, version, requestedVersionId, contact, settings } = input;
  const itemId = stringValue(item.id);
  if (item.lifecycle_state === "ARCHIVED") blockers.push("ITEM_ARCHIVED");
  if (!nonempty(item.title)) blockers.push("TITLE_REQUIRED");
  if (!nonempty(item.slug) || !SAFE_SLUG.test(stringValue(item.slug))) blockers.push("SLUG_REQUIRED");
  if (!nonempty(item.summary)) blockers.push("SUMMARY_REQUIRED");
  if (!ITEM_TYPES.includes(item.item_type as never)) blockers.push("TYPE_INVALID");
  const accessValid = ["FREE", "PRO_INCLUDED", "PAID_FUTURE", "CONTACT"].includes(String(item.access_type))
    && ((item.item_type === "SERVICE") === (item.access_type === "CONTACT"));
  if (!accessValid) blockers.push("ACCESS_INVALID");
  if (item.access_type === "PAID_FUTURE") blockers.push("PAID_FUTURE_NOT_PUBLISHABLE");
  if (!category || category.is_active !== true) blockers.push("CATEGORY_INACTIVE");
  else if (category.item_type !== null && category.item_type !== item.item_type) blockers.push("CATEGORY_TYPE_MISMATCH");

  if (!nonempty(item.primary_preview_asset_id)) blockers.push("PRIMARY_PREVIEW_REQUIRED");
  else {
    const preview = assets.find((asset) => asset.id === item.primary_preview_asset_id);
    if (!isValidItemAsset(preview, itemId, null, "PRIMARY_PREVIEW", "store-public-previews")) blockers.push("PRIMARY_PREVIEW_INVALID");
  }

  // An attachment is optional for a normal product or service. When a caller
  // supplies one, validate the exact private asset; publishing without a file
  // remains valid for contact-only services and external products.
  if (requestedVersionId !== null) {
    if (!version || version.item_id !== itemId || !["DRAFT", "PUBLISHED"].includes(String(version.status))) {
      blockers.push("CURRENT_VERSION_INVALID");
    }
    if (!version || !nonempty(version.download_asset_id)) blockers.push("DOWNLOAD_ASSET_REQUIRED");
    else {
      const download = assets.find((asset) => asset.id === version.download_asset_id);
      if (!isValidItemAsset(download, itemId, stringValue(version.id), "DOWNLOAD", "store-private-downloads")) blockers.push("DOWNLOAD_ASSET_INVALID");
    }
  }
  return uniqueBlockers(blockers);
}

function isValidItemAsset(asset: Row | undefined, itemId: string, versionId: string | null, kind: StoreAssetKind, bucket: string): boolean {
  if (!asset || asset.item_id !== itemId || asset.version_id !== versionId || asset.asset_kind !== kind || asset.bucket !== bucket
    || asset.validation_state !== "VALID" || !SHA256.test(stringValue(asset.sha256)) || numberValue(asset.byte_size) <= 0) return false;
  const report = isPlainObject(asset.validation_report) ? asset.validation_report : {};
  if (report.code !== "VALID") return false;
  const path = stringValue(asset.object_path);
  if (kind === "PRIMARY_PREVIEW") return path === `${itemId}/${stringValue(asset.id)}/${stringValue(asset.sha256)}.webp`;
  if (kind === "DOWNLOAD") {
    return versionId !== null && path.startsWith(`${itemId}/${versionId}/${stringValue(asset.sha256)}-`)
      && report.sourceSha256 === asset.sha256;
  }
  return false;
}

function isValidBannerAsset(asset: Row | undefined, kind: "BANNER_DESKTOP" | "BANNER_MOBILE"): boolean {
  if (!asset || asset.item_id !== null || asset.version_id !== null || asset.asset_kind !== kind || asset.bucket !== "store-public-previews"
    || asset.validation_state !== "VALID" || !SHA256.test(stringValue(asset.sha256))) return false;
  const report = isPlainObject(asset.validation_report) ? asset.validation_report : {};
  return report.code === "VALID" && asset.object_path === `banners/${stringValue(asset.id)}/${stringValue(asset.sha256)}.webp`;
}

async function lockItem(client: PoolClient, itemId: string): Promise<Row> {
  requireUuid(itemId, "STORE_ITEM_NOT_FOUND");
  const result = await client.query("select item.* from public.store_items item where item.id = $1::uuid for update", [itemId]);
  if (!result.rows[0]) throw new StoreError("STORE_ITEM_NOT_FOUND");
  return result.rows[0] as Row;
}

async function firstRow(client: PoolClient, sql: string, values: unknown[] = []): Promise<Row | null> {
  const result = await client.query(sql, values);
  return (result.rows[0] as Row | undefined) ?? null;
}

async function removePlacements(client: PoolClient, item: Row, actorUserId: string): Promise<void> {
  const itemId = stringValue(item.id);
  const slug = stringValue(item.slug);
  await client.query("delete from public.store_featured_collection_items where item_id = $1::uuid", [itemId]);
  await client.query(
    "update public.store_banners set is_active = false, updated_by = $2::uuid, updated_at = now() where is_active and cta_href = any($1::text[])",
    [[`/store/${slug}`, `/store/${slug}/`, `/store/${itemId}`, `/store/${itemId}/`], actorUserId],
  );
}

async function requireCompatibleCategory(service: SupabaseClient, categoryId: string, itemType: string): Promise<void> {
  const result = await service.from("store_categories").select("id, item_type").eq("id", categoryId).maybeSingle();
  if (result.error) throw new StoreError("STORE_INTERNAL_ERROR");
  if (!result.data || (result.data.item_type !== null && result.data.item_type !== itemType)) throw new StoreError("STORE_INVALID_INPUT");
}

async function writeContact(service: SupabaseClient, itemId: string, actorUserId: string, contact: StoreItemContactInput): Promise<void> {
  const result = await service.from("store_item_contacts").upsert({
    item_id: itemId, channel: "ZALO", destination_url: contact.destinationUrl, button_label: contact.buttonLabel,
    phone: contact.phone ?? null, price_label: contact.priceLabel, turnaround_label: contact.turnaroundLabel, support_hours: contact.supportHours,
    use_global_fallback: contact.useGlobalFallback, updated_by: actorUserId, updated_at: new Date().toISOString(),
  });
  if (result.error) throw new StoreError("STORE_INTERNAL_ERROR");
}

async function writeContactTransaction(client: PoolClient, itemId: string, actorUserId: string, contact: StoreItemContactInput): Promise<void> {
  await client.query(
    `insert into public.store_item_contacts (
       item_id, channel, destination_url, button_label, phone, price_label, turnaround_label, support_hours, use_global_fallback, updated_by, updated_at
     ) values ($1::uuid, 'ZALO', $2, $3, $4, $5, $6, $7, $8, $9::uuid, now())
     on conflict (item_id) do update set
       channel = 'ZALO', destination_url = excluded.destination_url, button_label = excluded.button_label,
       phone = excluded.phone, price_label = excluded.price_label, turnaround_label = excluded.turnaround_label,
       support_hours = excluded.support_hours, use_global_fallback = excluded.use_global_fallback,
       updated_by = excluded.updated_by, updated_at = now()`,
    [
      itemId, contact.destinationUrl, contact.buttonLabel, contact.phone ?? null, contact.priceLabel, contact.turnaroundLabel,
      contact.supportHours, contact.useGlobalFallback, actorUserId,
    ],
  );
}

function contactRow(itemId: string, actorUserId: string, contact: StoreItemContactInput): Row {
  return {
    item_id: itemId,
    channel: "ZALO",
    destination_url: contact.destinationUrl,
    button_label: contact.buttonLabel,
    phone: contact.phone ?? null,
    price_label: contact.priceLabel,
    turnaround_label: contact.turnaroundLabel,
    support_hours: contact.supportHours,
    use_global_fallback: contact.useGlobalFallback,
    updated_by: actorUserId,
  };
}

function itemWrite(input: Omit<StoreAdminItemMutationInput, "contact">): Row {
  return {
    category_id: input.categoryId, slug: input.slug, item_type: input.itemType, access_type: input.accessType,
    title: input.title, summary: input.summary, description_markdown: input.descriptionMarkdown,
    badge_label: input.badgeLabel, tags: input.tags, education_levels: input.educationLevels, subjects: input.subjects,
    grade_levels: input.gradeLevels, price_amount: input.priceAmount, demo_video_url: input.demoVideoUrl,
    website_url: input.websiteUrl, external_access_url: input.externalAccessUrl ?? null,
    primary_preview_asset_id: input.primaryPreviewAssetId, sort_order: input.sortOrder,
  };
}

function toItemDto(row: Row): StoreAdminItemDto {
  return {
    id: stringValue(row.id),
    categoryId: stringValue(row.category_id),
    slug: stringValue(row.slug),
    itemType: row.item_type as StoreAdminItemDto["itemType"],
    accessType: row.access_type as StoreAdminItemDto["accessType"],
    lifecycleState: row.lifecycle_state as StoreAdminItemDto["lifecycleState"],
    title: stringValue(row.title),
    summary: stringValue(row.summary),
    descriptionMarkdown: stringValue(row.description_markdown),
    badgeLabel: nullableString(row.badge_label),
    tags: stringArray(row.tags),
    educationLevels: stringArray(row.education_levels),
    subjects: stringArray(row.subjects),
    gradeLevels: stringArray(row.grade_levels),
    priceAmount: numberValue(row.price_amount),
    demoVideoUrl: nullableString(row.demo_video_url),
    websiteUrl: nullableString(row.website_url),
    externalAccessUrl: nullableString(row.external_access_url),
    primaryPreviewAssetId: nullableString(row.primary_preview_asset_id),
    sortOrder: numberValue(row.sort_order),
    createdAt: timestampValue(row.created_at),
    updatedAt: timestampValue(row.updated_at),
  };
}

function toVersionDto(row: Row, assets: Row[]): StoreAdminVersionDto {
  const download = assets.find((asset) => asset.id === row.download_asset_id && asset.item_id === row.item_id && asset.version_id === row.id);
  const validationState = typeof download?.validation_state === "string" ? download.validation_state : null;
  return {
    id: stringValue(row.id), itemId: stringValue(row.item_id), versionLabel: stringValue(row.version_label),
    versionNumber: numberValue(row.version_number), status: row.status as StoreAdminVersionDto["status"],
    validationState,
  };
}

function toAssetDto(row: Row): StoreAdminAssetDto {
  const bucket = row.bucket as StoreAdminAssetDto["bucket"];
  return {
    id: stringValue(row.id), itemId: nullableString(row.item_id), versionId: nullableString(row.version_id),
    assetKind: row.asset_kind as StoreAdminAssetDto["assetKind"], bucket,
    originalFilename: stringValue(row.original_filename), mimeType: stringValue(row.mime_type), byteSize: numberValue(row.byte_size),
    sha256: stringValue(row.sha256), validationState: row.validation_state as StoreAdminAssetDto["validationState"],
    validationReport: safeValidationReport(row.validation_report),
    publicUrl: publicAssetUrl(bucket, row.object_path),
  };
}

function safeValidationReport(value: unknown): StoreAdminAssetDto["validationReport"] {
  const row = isPlainObject(value) ? value : {};
  return {
    code: typeof row.code === "string" ? row.code.slice(0, 80) : "UNKNOWN",
    ...(typeof row.sourceSha256 === "string" && SHA256.test(row.sourceSha256) ? { sourceSha256: row.sourceSha256 } : {}),
    ...(Number.isSafeInteger(row.fileCount) && Number(row.fileCount) >= 0 ? { fileCount: Number(row.fileCount) } : {}),
    ...(Number.isSafeInteger(row.expandedBytes) && Number(row.expandedBytes) >= 0 ? { expandedBytes: Number(row.expandedBytes) } : {}),
    ...(typeof row.normalizedFormat === "string" ? { normalizedFormat: row.normalizedFormat.slice(0, 40) } : {}),
    ...(row.cleanupPending === true ? { cleanupPending: true } : {}),
  };
}

function publicAssetUrl(bucket: StoreAdminAssetDto["bucket"], path: unknown): string | null {
  if (bucket !== "store-public-previews" && bucket !== "store-demo-bundles") return null;
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!base || typeof path !== "string") return null;
  try { return storePublicObjectUrl(base, bucket, path); } catch { return null; }
}

function toContact(row: Row): StoreItemContactInput {
  return {
    destinationUrl: nullableString(row.destination_url), buttonLabel: stringValue(row.button_label),
    phone: nullableString(row.phone), priceLabel: nullableString(row.price_label), turnaroundLabel: nullableString(row.turnaround_label),
    supportHours: nullableString(row.support_hours), useGlobalFallback: row.use_global_fallback === true,
  };
}

function toCategory(row: Row): StoreCategoryInput {
  return {
    id: nullableString(row.id), key: stringValue(row.key), name: stringValue(row.name), description: nullableString(row.description),
    iconKey: stringValue(row.icon_key), itemType: row.item_type as StoreCategoryInput["itemType"], sortOrder: numberValue(row.sort_order),
    isActive: row.is_active === true,
  };
}

function toCollection(row: Row): Omit<StoreCollectionInput, "itemIds"> {
  return {
    id: nullableString(row.id), key: stringValue(row.key), title: stringValue(row.title), isActive: row.is_active === true,
    activeFrom: nullableTimestamp(row.active_from), activeUntil: nullableTimestamp(row.active_until),
  };
}

function toBanner(row: Row): StoreBannerInput {
  return {
    id: nullableString(row.id), name: stringValue(row.name), headline: stringValue(row.headline), subheadline: stringValue(row.subheadline),
    body: nullableString(row.body), ctaLabel: stringValue(row.cta_label), ctaHref: stringValue(row.cta_href),
    desktopAssetId: stringValue(row.desktop_asset_id), mobileAssetId: nullableString(row.mobile_asset_id), theme: "BLUE_GOLD",
    sortOrder: numberValue(row.sort_order), activeFrom: nullableTimestamp(row.active_from), activeUntil: nullableTimestamp(row.active_until),
    isActive: row.is_active === true,
  };
}

function toSettings(row: Row | undefined): StoreSettingsInput {
  return {
    globalZaloUrl: nullableString(row?.global_zalo_url),
    globalZaloLabel: nonempty(row?.global_zalo_label) ? stringValue(row?.global_zalo_label) : "Chat Zalo với 1giaovien",
    supportHours: nullableString(row?.support_hours),
  };
}

function toStats(row: Row | undefined) {
  return {
    viewCount: numberValue(row?.view_count), demoOpenCount: numberValue(row?.demo_open_count),
    downloadCount: numberValue(row?.download_count), previewOpenCount: numberValue(row?.preview_open_count),
    contactZaloCount: numberValue(row?.contact_zalo_count), upgradeClickCount: numberValue(row?.upgrade_click_count),
  };
}

function selectAdminVersion(versions: Row[]): Row | null {
  return [...versions].sort((left, right) => {
    const status = Number(right.status === "PUBLISHED") - Number(left.status === "PUBLISHED");
    return status || numberValue(right.version_number) - numberValue(left.version_number);
  })[0] ?? null;
}

async function selectRows(service: SupabaseClient, table: string, columns: string, filter?: [string, string | string[]]): Promise<Row[]> {
  const rows: Row[] = [];
  const orderColumn = table === "store_settings" ? "singleton" : table === "store_featured_collection_items" ? "collection_id" : ["store_item_stats", "store_item_contacts"].includes(table) ? "item_id" : "id";
  for (let offset = 0; ; offset += 1000) {
    let query = service.from(table).select(columns).order(orderColumn);
    if (table === "store_featured_collection_items") query = query.order("item_id");
    if (filter) query = Array.isArray(filter[1]) ? query.in(filter[0], filter[1]) : query.eq(filter[0], filter[1]);
    const result = await query.range(offset, offset + 999);
    if (result.error) throw new StoreError("STORE_INTERNAL_ERROR");
    const page = (result.data ?? []) as unknown as Row[];
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

function groupBy(rows: Row[], key: string): Map<string, Row[]> {
  const grouped = new Map<string, Row[]>();
  for (const row of rows) {
    const value = stringValue(row[key]);
    const current = grouped.get(value) ?? [];
    current.push(row);
    grouped.set(value, current);
  }
  return grouped;
}

function isStoreCtaPath(value: string): boolean {
  let decoded = value;
  try {
    for (let pass = 0; pass < value.length; pass += 1) {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    }
  } catch {
    return false;
  }
  if (!decoded.startsWith("/") || decoded.includes("//") || /[?#\\:\u0000-\u001f\u007f]/u.test(decoded)
    || decoded.split("/").some((segment) => segment === "." || segment === "..")) return false;
  try {
    const base = new URL("https://store-admin.invalid/");
    const parsed = new URL(decoded, base);
    if (parsed.origin !== base.origin || parsed.username || parsed.password || parsed.search || parsed.hash) return false;
    return parsed.pathname === decoded && (parsed.pathname === "/store" || parsed.pathname.startsWith("/store/"));
  } catch {
    return false;
  }
}

function parseSchema<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new StoreError("STORE_INVALID_INPUT");
  return result.data;
}

function uniqueBlockers(values: unknown[]): StorePublishBlocker[] {
  return [...new Set(values.filter((value): value is StorePublishBlocker => typeof value === "string" && PUBLISH_BLOCKERS.has(value as StorePublishBlocker)))];
}

function safeAdminItemErrorField(value: unknown): AdminItemErrorField | null {
  if (!isPlainObject(value) || typeof value.field !== "string") return null;
  return ADMIN_ITEM_ERROR_FIELDS.has(value.field as AdminItemErrorField) ? value.field as AdminItemErrorField : null;
}

function isPlainObject(value: unknown): value is Row {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireUuid(value: string, code: StoreErrorCode): void {
  if (!UUID.safeParse(value).success) throw new StoreError(code);
}

function stringValue(value: unknown): string { return typeof value === "string" ? value : ""; }
function timestampValue(value: unknown): string { return value instanceof Date ? value.toISOString() : stringValue(value); }
function nullableString(value: unknown): string | null { return typeof value === "string" && value !== "" ? value : null; }
function nullableTimestamp(value: unknown): string | null { const timestamp = timestampValue(value); return timestamp === "" ? null : timestamp; }
function numberValue(value: unknown): number { const result = Number(value); return Number.isFinite(result) ? result : 0; }
function stringArray(value: unknown): string[] { return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []; }
function nonempty(value: unknown): boolean { return typeof value === "string" && value.trim() !== ""; }
