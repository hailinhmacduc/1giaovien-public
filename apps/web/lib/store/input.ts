import { z } from "zod";
import { StoreError } from "./errors.js";
import { MAX_STORE_PRICE_AMOUNT, normalizeStoreExternalUrl, normalizeStorePhone } from "./public-presentation.js";
import type { StoreExternalUrlKind } from "./public-presentation.js";
import type { StoreFinalizeUploadInput, StoreItemInput, StoreQuery, StoreUploadInput } from "./types.js";

const STORE_ITEM_TYPES = ["MINI_APP", "TEMPLATE", "RESOURCE", "SERVICE"] as const;
const STORE_ACCESS_TYPES = ["FREE", "PRO_INCLUDED", "CONTACT"] as const;
const STORE_ADMIN_ACCESS_TYPES = ["FREE", "PRO_INCLUDED", "PAID_FUTURE", "CONTACT"] as const;
const STORE_ASSET_KINDS = ["PRIMARY_PREVIEW", "GALLERY", "DOWNLOAD", "DEMO_SOURCE", "BANNER_DESKTOP", "BANNER_MOBILE"] as const;
const UUID = z.string().uuid();
const SAFE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const SAFE_CATEGORY_KEY = /^[A-Z][A-Z0-9_]{1,63}$/u;
const SAFE_FILENAME = /^[^\\/\u0000-\u001f\u007f]+$/u;
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
export const priceAmountSchema = z.number().int().min(0).max(MAX_STORE_PRICE_AMOUNT);

export { MAX_STORE_PRICE_AMOUNT, normalizeStoreExternalUrl, normalizeStorePhone } from "./public-presentation.js";

const externalUrlSchema = (kind: StoreExternalUrlKind) => z.string().transform((value, context) => {
  const normalized = normalizeStoreExternalUrl(value, kind);
  if (normalized === null) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "invalid external URL" });
    return z.NEVER;
  }
  return normalized;
});

export const storePhoneSchema = z.string().transform((value, context) => {
  const normalized = normalizeStorePhone(value);
  if (normalized === null) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "invalid phone" });
    return z.NEVER;
  }
  return normalized;
});

const normalizedText = (max: number, min = 0) => z.string()
  .transform((value) => value.trim().normalize("NFC"))
  .pipe(z.string().min(min).max(max));

const normalizedArray = (maxItems: number, maxItemLength: number) => z.array(normalizedText(maxItemLength, 1))
  .max(maxItems)
  .transform((values) => [...new Set(values)]);

const storeItemSchema = z.object({
  categoryId: UUID,
  slug: normalizedText(80, 1).refine((value) => SAFE_SLUG.test(value), "slug must be lowercase and URL-safe"),
  itemType: z.enum(STORE_ITEM_TYPES),
  accessType: z.enum(STORE_ADMIN_ACCESS_TYPES),
  title: normalizedText(160, 1),
  summary: normalizedText(320, 1),
  descriptionMarkdown: normalizedText(20_000),
  badgeLabel: normalizedText(80, 1).nullable(),
  tags: normalizedArray(20, 50),
  educationLevels: normalizedArray(3, 32),
  subjects: normalizedArray(20, 120),
  gradeLevels: normalizedArray(20, 32),
  priceAmount: priceAmountSchema.optional().default(0),
  demoVideoUrl: externalUrlSchema("demoVideo").nullable().optional().default(null),
  websiteUrl: externalUrlSchema("website").nullable().optional().default(null),
  externalAccessUrl: externalUrlSchema("accessLink").nullable().optional().default(null),
  primaryPreviewAssetId: UUID.nullable(),
  sortOrder: z.number().int().min(-1_000_000).max(1_000_000),
}).strict().superRefine((value, context) => {
  if (value.itemType === "SERVICE" && value.accessType !== "CONTACT") {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["accessType"], message: "services require CONTACT access" });
  }
  if (value.itemType !== "SERVICE" && value.accessType === "CONTACT") {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["accessType"], message: "CONTACT access is reserved for services" });
  }
});

const storeUploadSchema = z.object({
  itemId: UUID.nullable().optional().default(null),
  assetKind: z.enum(STORE_ASSET_KINDS),
  filename: normalizedText(255, 1).refine((value) => value !== "." && value !== ".." && SAFE_FILENAME.test(value), "filename must be safe"),
  mimeType: normalizedText(127, 1).refine((value) => /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/iu.test(value), "mime type must be valid"),
  byteSize: z.number().int().positive().max(MAX_UPLOAD_BYTES),
}).strict().superRefine((value, context) => {
  const isBanner = value.assetKind === "BANNER_DESKTOP" || value.assetKind === "BANNER_MOBILE";
  if (isBanner && value.itemId !== null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["itemId"], message: "banner uploads cannot have an item id" });
  }
  if (!isBanner && value.itemId === null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["itemId"], message: "item uploads require an item id" });
  }
});

const httpsOrigin = normalizedText(256, 1).refine((value) => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.origin === value && !url.username && !url.password;
  } catch {
    return false;
  }
}, "origin must be an exact HTTPS origin");

const storeFinalizeUploadSchema = z.object({
  version: z.object({
    versionLabel: normalizedText(40, 1),
    releaseNotes: normalizedText(5_000, 1).nullable(),
    offlineSupported: z.boolean().nullable(),
    requiresInternet: z.boolean(),
    recommendedBrowser: normalizedText(120, 1).nullable(),
    allowedConnectOrigins: z.array(httpsOrigin).max(20).transform((origins) => [...new Set(origins)]),
  }).strict().nullable(),
}).strict();

export function parseStoreQuery(url: URL): StoreQuery {
  const params = url.searchParams;
  const allowed = new Set(["q", "type", "category", "access", "page", "pageSize"]);
  for (const key of params.keys()) {
    if (!allowed.has(key)) throw new StoreError("STORE_INVALID_QUERY");
  }

  const q = parseQueryText(singleParam(params, "q"), 100) ?? "";
  const type = parseEnum(singleParam(params, "type"), STORE_ITEM_TYPES);
  const category = parseCategory(singleParam(params, "category"));
  const accessType = parseEnum(singleParam(params, "access"), STORE_ACCESS_TYPES);
  const page = parsePage(singleParam(params, "page"), 1_000, 1);
  const pageSize = parsePage(singleParam(params, "pageSize"), 24, 9);

  return {
    q,
    types: type === "RESOURCE" ? ["TEMPLATE", "RESOURCE"] : type ? [type] : [],
    category,
    accessType,
    page,
    pageSize,
  };
}

export function parseStoreItemInput(value: unknown): StoreItemInput {
  const parsed = storeItemSchema.safeParse(value);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    throw new StoreError(
      "STORE_INVALID_INPUT",
      "STORE_INVALID_INPUT",
      typeof field === "string" ? { field } : undefined,
    );
  }
  return parsed.data;
}

export function parseStoreUploadInput(value: unknown): StoreUploadInput {
  const parsed = storeUploadSchema.safeParse(value);
  if (!parsed.success) throw new StoreError("STORE_INVALID_INPUT");
  return parsed.data;
}

export function parseStoreFinalizeUploadInput(value: unknown): StoreFinalizeUploadInput {
  const parsed = storeFinalizeUploadSchema.safeParse(value);
  if (!parsed.success) throw new StoreError("STORE_INVALID_INPUT");
  return parsed.data;
}

function singleParam(params: URLSearchParams, key: string): string | null {
  const values = params.getAll(key);
  if (values.length > 1) throw new StoreError("STORE_INVALID_QUERY");
  return values[0] ?? null;
}

function parseQueryText(value: string | null, max: number): string | null {
  if (value === null) return null;
  const normalized = value.trim().normalize("NFC");
  if (normalized.length > max) throw new StoreError("STORE_INVALID_QUERY");
  return normalized;
}

function parseEnum<T extends readonly string[]>(value: string | null, values: T): T[number] | null {
  if (value === null || value === "") return null;
  if (!(values as readonly string[]).includes(value)) throw new StoreError("STORE_INVALID_QUERY");
  return value as T[number];
}

function parseCategory(value: string | null): string | null {
  if (value === null || value === "") return null;
  if (!SAFE_CATEGORY_KEY.test(value)) throw new StoreError("STORE_INVALID_QUERY");
  return value;
}

function parsePage(value: string | null, max: number, fallback: number): number {
  if (value === null || value === "") return fallback;
  if (!/^\d+$/u.test(value)) throw new StoreError("STORE_INVALID_QUERY");
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new StoreError("STORE_INVALID_QUERY");
  return Math.min(parsed, max);
}
