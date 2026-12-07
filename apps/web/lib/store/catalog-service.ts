import type { SupabaseClient } from "@supabase/supabase-js";
import type { StoreAccessType, StoreItemType } from "@soanday/db";
import { canonicalStoreDemo } from "./demo.js";
import { StoreError } from "./errors.js";
import { recordStoreViewEvent } from "./event-service.js";
import type { StoreFulfillmentItem } from "./fulfillment-service.js";
import { canContactStoreItem, isPricedStoreItem, normalizeStoreExternalUrl, normalizeStorePhone, normalizeStorePriceAmount } from "./public-presentation.js";
import type { StoreCardDto, StoreCompatibilityDto, StoreCurrentVersionDto, StoreHomeDto, StoreItemDetailDto, StoreListDto, StorePublicAccessType, StorePublicContactDto, StoreQuery } from "./types.js";
import { isAllowedZaloUrl, storePublicObjectUrl } from "./urls.js";

export type StoreCatalogAccess = {
  /** Null for a signed-out guest browsing the public storefront. */
  userId: string | null;
  proIncluded: boolean;
};

type StoreRow = Record<string, unknown>;

const RELATED_ITEM_LIMIT = 3;
const RAIL_SECTION_LIMIT = 4;
const PUBLIC_ASSET_BUCKET = "store-public-previews";

const ITEM_COLUMNS = "id, category_id, slug, item_type, access_type, lifecycle_state, title, summary, description_markdown, badge_label, tags, price_amount, demo_video_url, website_url, external_access_url, primary_preview_asset_id, sort_order";
const ASSET_COLUMNS = "id, item_id, asset_kind, bucket, object_path, validation_state";
const CONTACT_COLUMNS = "item_id, phone, destination_url, button_label, price_label, turnaround_label, support_hours, use_global_fallback";
const PRIVATE_ASSET_COLUMNS = "id, item_id, version_id, asset_kind, bucket, object_path, original_filename, sha256, validation_state";
const VERSION_COLUMNS = "id, item_id, version_label, version_number, status, file_format, offline_supported, requires_internet, recommended_browser, compatibility, download_asset_id, demo_prefix, entrypoint";

export async function getStoreHome(sessionDb: SupabaseClient, serviceDb: SupabaseClient, access: StoreCatalogAccess): Promise<StoreHomeDto> {
  const [categories, rawItems, versions, rawBanners, rawCollections, placements] = await Promise.all([
    selectRows(sessionDb, "store_categories", "id, is_active"),
    selectRows(sessionDb, "store_items", ITEM_COLUMNS),
    selectRows(sessionDb, "store_item_versions", VERSION_COLUMNS),
    selectRows(sessionDb, "store_banners", "id, headline, subheadline, body, cta_label, cta_href, desktop_asset_id, mobile_asset_id, theme, sort_order, is_active, active_from, active_until"),
    selectRows(sessionDb, "store_featured_collections", "id, key, is_active, active_from, active_until"),
    selectRows(sessionDb, "store_featured_collection_items", "collection_id, item_id, position"),
  ]);
  const items = publishedItems(rawItems, categories);
  // A guest reads through the service client, which skips RLS, so the policy
  // conditions of 0109 are applied here as well for every reader.
  const now = Date.now();
  const banners = rawBanners.filter((row) => isLiveNow(row, now));
  const collections = rawCollections.filter((row) => isLiveNow(row, now));
  const publicAssetIds = uniqueStrings([
    ...items.map((item) => stringValue(item.primary_preview_asset_id)),
    ...banners.flatMap((banner) => [stringValue(banner.desktop_asset_id), stringValue(banner.mobile_asset_id)]),
  ]);
  const [assets, downloadCounts, globalContact, contacts] = await Promise.all([
    selectRowsByIds(serviceDb, "store_assets", ASSET_COLUMNS, "id", publicAssetIds),
    loadDownloadCounts(serviceDb, items.map((item) => stringValue(item.id))),
    loadGlobalStoreContact(serviceDb),
    selectRowsByIds(serviceDb, "store_item_contacts", CONTACT_COLUMNS, "item_id", items.map((item) => stringValue(item.id))),
  ]);
  const context = cardContext(items, assets, versions, downloadCounts, contacts, globalContact, access);
  const cards = items.map((item) => toCard(item, context));
  const byId = new Map(cards.map((item) => [item.id, item]));
  const fromCollection = (key: string) => collectionCards(key, collections, placements, byId, RAIL_SECTION_LIMIT);

  return {
    banner: toBanner(banners, assets),
    weekly: fromCollection("WEEKLY"),
    freeForPro: fromCollection("FREE_FOR_PRO"),
    popularServices: fromCollection("POPULAR_SERVICE"),
    globalSupportAvailable: globalContact !== null,
  };
}

export async function listStoreItems(
  sessionDb: SupabaseClient,
  serviceDb: SupabaseClient,
  query: StoreQuery,
  access: StoreCatalogAccess,
): Promise<StoreListDto> {
  const rpc = await serviceDb.rpc("store_search_published_item_ids", {
    p_query: query.q,
    p_types: query.types,
    p_category_key: query.category,
    p_access_type: query.accessType,
    p_offset: (query.page - 1) * query.pageSize,
    p_limit: query.pageSize,
  });
  if (rpc.error) throw rpc.error;
  const searchRows = (rpc.data ?? []) as unknown as StoreRow[];
  const orderedIds = searchRows
    .map((row: StoreRow) => stringValue(row.item_id))
    .filter(Boolean);
  if (orderedIds.length === 0) return { query, items: [], total: 0, pageCount: 0 };

  const [categories, rawItems, versions] = await Promise.all([
    selectRows(sessionDb, "store_categories", "id, is_active"),
    selectRowsByIds(sessionDb, "store_items", ITEM_COLUMNS, "id", orderedIds),
    selectRowsByIds(sessionDb, "store_item_versions", VERSION_COLUMNS, "item_id", orderedIds),
  ]);
  const visibleById = new Map(publishedItems(rawItems, categories)
    .filter((item) => orderedIds.includes(stringValue(item.id)))
    .map((item) => [stringValue(item.id), item]));
  const visibleItems = orderedIds.map((id: string) => visibleById.get(id)).filter((item: StoreRow | undefined): item is StoreRow => Boolean(item));
  const visibleItemIds = visibleItems.map((item) => stringValue(item.id));
  const [assets, counts, contacts, globalContact] = await Promise.all([
    selectRowsByIds(serviceDb, "store_assets", ASSET_COLUMNS, "id", uniqueStrings(visibleItems.map((item) => stringValue(item.primary_preview_asset_id)))),
    loadDownloadCounts(serviceDb, visibleItemIds),
    selectRowsByIds(serviceDb, "store_item_contacts", CONTACT_COLUMNS, "item_id", visibleItemIds),
    loadGlobalStoreContact(serviceDb),
  ]);
  const context = cardContext(visibleItems, assets, versions, counts, contacts, globalContact, access);
  const items = visibleItems.map((item: StoreRow) => toCard(item, context));
  const total = searchRows.length > 0 ? countValue(searchRows[0]?.total_count) : 0;
  return { query, items, total, pageCount: total === 0 ? 0 : Math.ceil(total / query.pageSize) };
}

export async function getStoreItemDetail(
  sessionDb: SupabaseClient,
  serviceDb: SupabaseClient,
  itemKey: string,
  access: StoreCatalogAccess,
): Promise<StoreItemDetailDto> {
  const [categories, rawItems] = await Promise.all([
    selectRows(sessionDb, "store_categories", "id, is_active"),
    selectRowsByValue(sessionDb, "store_items", ITEM_COLUMNS, "slug", itemKey),
  ]);
  const item = publishedItems(rawItems, categories).find((candidate) => stringValue(candidate.slug) === itemKey);
  if (!item) throw new StoreError("STORE_ITEM_NOT_FOUND");

  const itemId = stringValue(item.id);
  const relatedRows = await selectRowsByValue(sessionDb, "store_items", ITEM_COLUMNS, "category_id", stringValue(item.category_id));
  const relatedRowsForItem = publishedItems(relatedRows, categories)
    .filter((candidate) => stringValue(candidate.category_id) === stringValue(item.category_id) && stringValue(candidate.id) !== itemId)
    .sort(compareItems)
    .slice(0, RELATED_ITEM_LIMIT);
  const detailItemIds = [itemId, ...relatedRowsForItem.map((candidate) => stringValue(candidate.id))];
  const [versions, assets, counts, contacts, globalContact] = await Promise.all([
    selectRowsByIds(sessionDb, "store_item_versions", VERSION_COLUMNS, "item_id", detailItemIds),
    selectRowsByIds(serviceDb, "store_assets", ASSET_COLUMNS, "item_id", detailItemIds),
    loadDownloadCounts(serviceDb, detailItemIds),
    selectRowsByIds(serviceDb, "store_item_contacts", CONTACT_COLUMNS, "item_id", detailItemIds),
    loadGlobalStoreContact(serviceDb),
  ]);
  const context = cardContext([item, ...relatedRowsForItem], assets, versions, counts, contacts, globalContact, access);
  const card = toCard(item, context);
  const relatedItems = relatedRowsForItem
    .map((candidate) => toCard(candidate, context));
  const version = currentVersion(itemId, versions);
  // Guests have no user row to attach a view event to; the catalogue stays viewable.
  if (access.userId) {
    await recordStoreViewEvent(serviceDb, { userId: access.userId, itemId, versionId: version ? stringValue(version.id) : null });
  }

  return {
    ...card,
    descriptionMarkdown: stringValue(item.description_markdown),
    galleryUrls: assets
      .filter((asset) => stringValue(asset.item_id) === itemId && asset.asset_kind === "GALLERY")
      .map(publicAssetUrl)
      .filter((url): url is string => Boolean(url)),
    currentVersion: version ? toCurrentVersion(version) : null,
    contact: toPublicContact(item, contacts.find((candidate) => stringValue(candidate.item_id) === itemId), globalContact),
    relatedItems,
  };
}

/**
 * Server-only action lookup. Published item/version truth stays RLS-bound;
 * the service client hydrates only bounded preview fields and the exact private
 * download asset selected by that published version.
 */
export async function getStoreFulfillmentItem(
  sessionDb: SupabaseClient,
  serviceDb: SupabaseClient,
  itemKey: string,
): Promise<StoreFulfillmentItem> {
  const [categories, rawItems] = await Promise.all([
    selectRows(sessionDb, "store_categories", "id, is_active"),
    selectRowsByValue(sessionDb, "store_items", ITEM_COLUMNS, "slug", itemKey),
  ]);
  const item = publishedItems(rawItems, categories).find((candidate) => stringValue(candidate.slug) === itemKey);
  if (!item) throw new StoreError("STORE_ITEM_NOT_FOUND");

  const itemId = stringValue(item.id);
  const versions = await selectRowsByValue(sessionDb, "store_item_versions", VERSION_COLUMNS, "item_id", itemId);
  const version = currentVersion(itemId, versions);
  const downloadAssetId = version ? stringValue(version.download_asset_id) : "";
  const [assets, privateAssets] = await Promise.all([
    selectRowsByIds(serviceDb, "store_assets", ASSET_COLUMNS, "id", uniqueStrings([stringValue(item.primary_preview_asset_id)])),
    downloadAssetId
      ? selectRowsByValue(serviceDb, "store_assets", PRIVATE_ASSET_COLUMNS, "id", downloadAssetId)
      : Promise.resolve([]),
  ]);
  const previewAsset = assets.find((asset) => stringValue(asset.id) === stringValue(item.primary_preview_asset_id)
    && asset.asset_kind === "PRIMARY_PREVIEW"
    && asset.bucket === "store-public-previews");
  const downloadAsset = privateAssets.find((asset) => stringValue(asset.id) === downloadAssetId
    && stringValue(asset.item_id) === itemId
    && stringValue(asset.version_id) === stringValue(version?.id)
    && asset.asset_kind === "DOWNLOAD"
    && asset.bucket === "store-private-downloads"
    && asset.validation_state === "VALID");

  return {
    id: itemId,
    slug: stringValue(item.slug),
    itemType: item.item_type as StoreItemType,
    accessType: item.access_type as StoreAccessType,
    priceAmount: normalizeStorePriceAmount(item.price_amount),
    version: version ? {
      id: stringValue(version.id),
      download: downloadAsset ? {
        privatePath: stringValue(downloadAsset.object_path),
        filename: stringValue(downloadAsset.original_filename),
        sha256: stringValue(downloadAsset.sha256),
      } : null,
      demo: item.item_type === "MINI_APP" ? demoForVersion(itemId, version) : null,
    } : null,
    preview: previewAsset ? {
      bucket: "store-public-previews",
      objectPath: stringValue(previewAsset.object_path),
    } : null,
  };
}

async function selectRows(db: SupabaseClient, table: string, columns: string): Promise<StoreRow[]> {
  const result = await db.from(table).select(columns);
  if (result.error) throw result.error;
  return ((result.data ?? []) as unknown as StoreRow[]);
}

async function selectRowsByValue(db: SupabaseClient, table: string, columns: string, column: string, value: string): Promise<StoreRow[]> {
  const result = await db.from(table).select(columns).eq(column, value);
  if (result.error) throw result.error;
  return ((result.data ?? []) as unknown as StoreRow[]);
}

async function selectRowsByIds(db: SupabaseClient, table: string, columns: string, column: string, values: string[]): Promise<StoreRow[]> {
  if (values.length === 0) return [];
  const result = await db.from(table).select(columns).in(column, values);
  if (result.error) throw result.error;
  return ((result.data ?? []) as unknown as StoreRow[]);
}

function publishedItems(items: StoreRow[], categories: StoreRow[]): StoreRow[] {
  const activeCategoryIds = new Set(categories.filter((category) => category.is_active === true).map((category) => stringValue(category.id)));
  return items.filter((item) => item.lifecycle_state === "PUBLISHED" && activeCategoryIds.has(stringValue(item.category_id)) && isPublicAccessType(item.access_type));
}

/** Mirrors the store_banners / store_featured_collections read policies of 0109. */
function isLiveNow(row: StoreRow, now: number): boolean {
  if (row.is_active !== true) return false;
  const from = typeof row.active_from === "string" ? Date.parse(row.active_from) : null;
  const until = typeof row.active_until === "string" ? Date.parse(row.active_until) : null;
  if (row.active_from != null && (from === null || Number.isNaN(from) || from > now)) return false;
  if (row.active_until != null && (until === null || Number.isNaN(until) || until <= now)) return false;
  return true;
}

function isPublicAccessType(value: unknown): value is StorePublicAccessType {
  return value === "FREE" || value === "PRO_INCLUDED" || value === "CONTACT";
}

function cardContext(items: StoreRow[], assets: StoreRow[], versions: StoreRow[], downloadCounts: Map<string, number>, contacts: StoreRow[], globalContact: string | null, access: StoreCatalogAccess) {
  return { items, assets, versions, downloadCounts, contacts, globalContact, access };
}

function toCard(item: StoreRow, context: ReturnType<typeof cardContext>): StoreCardDto {
  const itemId = stringValue(item.id);
  const version = currentVersion(itemId, context.versions);
  const preview = context.assets.find((asset) => stringValue(asset.id) === stringValue(item.primary_preview_asset_id));
  const accessType = item.access_type as StorePublicAccessType;
  const hasDownload = Boolean(version && stringValue(version.download_asset_id));
  const canPreview = (item.item_type === "TEMPLATE" || item.item_type === "RESOURCE") && Boolean(preview && publicAssetUrl(preview));
  const priceAmount = normalizeStorePriceAmount(item.price_amount);
  const itemType = item.item_type as StoreItemType;
  // A listed price turns any item into a purchase: the free download disappears
  // and the buyer is sent to the seller's contact instead.
  const entitled = !isPricedStoreItem({ priceAmount })
    && (accessType === "FREE" || accessType === "CONTACT" || (accessType === "PRO_INCLUDED" && context.access.proIncluded));
  const canDownload = hasDownload && entitled;
  // A product delivered by link is gated exactly like one delivered by file, and
  // the address itself only leaves the server once the gate has opened.
  const externalAccessUrl = typeof item.external_access_url === "string" ? normalizeStoreExternalUrl(item.external_access_url, "accessLink") : null;
  const canOpenExternal = Boolean(externalAccessUrl) && entitled;
  const contact = context.contacts.find((candidate) => stringValue(candidate.item_id) === itemId);
  return {
    id: itemId,
    slug: stringValue(item.slug),
    itemType,
    accessType,
    title: stringValue(item.title),
    summary: stringValue(item.summary),
    badgeLabel: nullableString(item.badge_label),
    tags: stringArray(item.tags),
    previewUrl: preview ? publicAssetUrl(preview) : null,
    priceAmount,
    demoVideoUrl: typeof item.demo_video_url === "string" ? normalizeStoreExternalUrl(item.demo_video_url, "demoVideo") : null,
    websiteUrl: typeof item.website_url === "string" ? normalizeStoreExternalUrl(item.website_url, "website") : null,
    externalAccessUrl: canOpenExternal ? externalAccessUrl : null,
    phone: contact && typeof contact.phone === "string" ? normalizeStorePhone(contact.phone) : null,
    downloadCount: context.downloadCounts.get(itemId) ?? 0,
    capabilities: {
      canPreview,
      canDemo: item.item_type === "MINI_APP" && Boolean(version && demoForVersion(itemId, version)),
      canDownload,
      canOpenExternal,
      requiresUpgrade: accessType === "PRO_INCLUDED" && !context.access.proIncluded && !isPricedStoreItem({ priceAmount }),
      canContact: canContactStoreItem({ itemType, accessType, priceAmount }) && hasResolvableStoreContact(contact, context.globalContact),
    },
  };
}

function currentVersion(itemId: string, versions: StoreRow[]): StoreRow | null {
  return versions.find((version) => stringValue(version.item_id) === itemId && (version.status === undefined || version.status === "PUBLISHED")) ?? null;
}

function demoForVersion(itemId: string, version: StoreRow) {
  return canonicalStoreDemo(itemId, stringValue(version.id), {
    prefix: version.demo_prefix,
    entrypoint: version.entrypoint,
  });
}

function toCurrentVersion(version: StoreRow): StoreCurrentVersionDto {
  return {
    id: stringValue(version.id),
    label: stringValue(version.version_label),
    fileFormat: nullableString(version.file_format),
    offlineSupported: typeof version.offline_supported === "boolean" ? version.offline_supported : null,
    requiresInternet: version.requires_internet === true,
    recommendedBrowser: nullableString(version.recommended_browser),
    compatibility: safeCompatibility(version.compatibility),
  };
}

function safeCompatibility(value: unknown): StoreCompatibilityDto {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { allowedConnectOrigins: [] };
  const origins = (value as Record<string, unknown>).allowed_connect_origins;
  if (!Array.isArray(origins)) return { allowedConnectOrigins: [] };
  return {
    allowedConnectOrigins: origins.filter(isHttpsOrigin),
  };
}

function isHttpsOrigin(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.origin === value && !url.username && !url.password;
  } catch {
    return false;
  }
}

function collectionCards(key: string, collections: StoreRow[], placements: StoreRow[], byId: Map<string, StoreCardDto>, limit: number): StoreCardDto[] {
  const collectionIds = new Set(collections.filter((collection) => collection.key === key).map((collection) => stringValue(collection.id)));
  return placements
    .filter((placement) => collectionIds.has(stringValue(placement.collection_id)))
    .sort((left, right) => numberValue(left.position) - numberValue(right.position))
    .map((placement) => byId.get(stringValue(placement.item_id)))
    .filter((card): card is StoreCardDto => Boolean(card))
    .slice(0, limit);
}

function toBanner(banners: StoreRow[], assets: StoreRow[]): StoreHomeDto["banner"] {
  const banner = [...banners].sort((left, right) => numberValue(left.sort_order) - numberValue(right.sort_order))[0];
  if (!banner || banner.theme !== "BLUE_GOLD") return null;
  const desktop = assets.find((asset) => stringValue(asset.id) === stringValue(banner.desktop_asset_id));
  const desktopImageUrl = desktop ? publicAssetUrl(desktop) : null;
  if (!desktopImageUrl) return null;
  const mobile = assets.find((asset) => stringValue(asset.id) === stringValue(banner.mobile_asset_id));
  return {
    id: stringValue(banner.id),
    headline: stringValue(banner.headline),
    subheadline: stringValue(banner.subheadline),
    body: nullableString(banner.body),
    ctaLabel: stringValue(banner.cta_label),
    ctaHref: stringValue(banner.cta_href),
    desktopImageUrl,
    mobileImageUrl: mobile ? publicAssetUrl(mobile) : null,
    theme: "BLUE_GOLD",
  };
}

function publicAssetUrl(asset: StoreRow): string | null {
  if (asset.bucket !== PUBLIC_ASSET_BUCKET || asset.validation_state !== "VALID") return null;
  const baseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (typeof baseUrl !== "string" || baseUrl.trim() === "") throw new StoreError("STORE_INTERNAL_ERROR");
  try {
    return storePublicObjectUrl(baseUrl, PUBLIC_ASSET_BUCKET, stringValue(asset.object_path));
  } catch {
    throw new StoreError("STORE_INTERNAL_ERROR");
  }
}

async function loadDownloadCounts(serviceDb: SupabaseClient, itemIds: string[]): Promise<Map<string, number>> {
  if (itemIds.length === 0) return new Map();
  const result = await serviceDb.from("store_item_stats").select("item_id, download_count").in("item_id", itemIds);
  if (result.error) throw result.error;
  return new Map(((result.data ?? []) as unknown as StoreRow[]).map((row) => [stringValue(row.item_id), Math.max(0, numberValue(row.download_count))]));
}

async function loadGlobalStoreContact(serviceDb: SupabaseClient): Promise<string | null> {
  const result = await serviceDb.from("store_settings").select("global_zalo_url").eq("singleton", true).maybeSingle();
  if (result.error) throw result.error;
  const destination = (result.data as StoreRow | null)?.global_zalo_url;
  return isAllowedZaloUrl(destination) ? destination : null;
}

function hasResolvableStoreContact(contact: StoreRow | undefined, globalContact: string | null): boolean {
  if (!contact) return false;
  const destination = typeof contact.destination_url === "string"
    ? contact.destination_url
    : contact.use_global_fallback === true ? globalContact : null;
  return isAllowedZaloUrl(destination);
}

function toPublicContact(item: StoreRow, contact: StoreRow | undefined, globalContact: string | null): StorePublicContactDto | null {
  const rawDestination = typeof contact?.destination_url === "string"
    ? contact.destination_url
    : contact?.use_global_fallback === true ? globalContact : null;
  const destinationUrl = isAllowedZaloUrl(rawDestination) ? rawDestination : null;
  const phone = contact && typeof contact.phone === "string" ? normalizeStorePhone(contact.phone) : null;
  const websiteUrl = typeof item.website_url === "string" ? normalizeStoreExternalUrl(item.website_url, "website") : null;
  const buttonLabel = destinationUrl ? displayText(contact?.button_label) : null;
  const priceLabel = displayText(contact?.price_label);
  const turnaroundLabel = displayText(contact?.turnaround_label);
  const supportHours = displayText(contact?.support_hours);
  if (!destinationUrl && !phone && !websiteUrl && !priceLabel && !turnaroundLabel && !supportHours) return null;
  return { destinationUrl, buttonLabel, phone, websiteUrl, priceLabel, turnaroundLabel, supportHours };
}

function compareItems(left: StoreRow, right: StoreRow): number {
  return numberValue(left.sort_order) - numberValue(right.sort_order) || stringValue(left.id).localeCompare(stringValue(right.id));
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function nullableString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function displayText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  return normalized === "" ? null : normalized;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function numberValue(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function countValue(value: unknown): number {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return value;
  if (typeof value === "string" && /^\d+$/u.test(value)) {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) ? parsed : 0;
  }
  return 0;
}

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}
