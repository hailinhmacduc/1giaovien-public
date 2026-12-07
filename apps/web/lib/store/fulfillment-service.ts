import "server-only";

import type { StoreAccessType, StoreItemType } from "@soanday/db";
import type { SupabaseClient } from "@supabase/supabase-js";
import { assertEntitlement } from "../billing/service.js";
import { canonicalStoreDemo } from "./demo.js";
import { StoreError } from "./errors.js";
import { createStoreEventInput, recordStoreEvent } from "./event-service.js";
import type { StoreEventInput } from "./types.js";
import { canContactStoreItem, isPricedStoreItem } from "./public-presentation.js";
import { isAllowedZaloUrl, storePublicObjectUrl } from "./urls.js";

const DOWNLOAD_TTL_SECONDS = 60;

export type StoreFulfillmentItem = {
  id: string;
  slug: string;
  itemType: StoreItemType;
  accessType: StoreAccessType;
  /** Listed sale price in đồng. Any amount above zero is a purchase gate that no access mode settles. */
  priceAmount: number;
  version: {
    id: string;
    download: { privatePath: string; filename: string; sha256: string } | null;
    demo: { prefix: string; entrypoint: string } | null;
  } | null;
  preview?: { bucket: "store-public-previews"; objectPath: string } | null;
};

type SignedStorage = {
  createSignedUrl(path: string, expiresIn: number, options: { download: string }): Promise<{ url: string | null }>;
};

export type StoreFulfillmentDependencies = {
  storage: SignedStorage;
  insertEvent: (event: StoreEventInput) => Promise<{ recorded: boolean }>;
  assertEntitlement: (userId: string) => Promise<unknown>;
  getItemContact: (itemId: string) => Promise<{ destinationUrl: string | null; useGlobalFallback: boolean } | null>;
  getGlobalContact: () => Promise<string | null>;
  publicBaseUrl: string | undefined;
  now: () => Date;
};

export function createStoreFulfillmentDependencies(serviceDb: SupabaseClient): StoreFulfillmentDependencies {
  return {
    storage: {
      async createSignedUrl(path, expiresIn, options) {
        const signed = await serviceDb.storage
          .from("store-private-downloads")
          .createSignedUrl(path, expiresIn, { download: options.download });
        if (signed.error || !signed.data?.signedUrl) throw new StoreError("STORE_DOWNLOAD_UNAVAILABLE");
        return { url: signed.data.signedUrl };
      },
    },
    insertEvent: (event) => recordStoreEvent(serviceDb, event),
    assertEntitlement: (userId) => assertEntitlement(serviceDb, { userId, featureKey: "store.pro_included" }),
    async getItemContact(itemId) {
      const result = await serviceDb
        .from("store_item_contacts")
        .select("destination_url, use_global_fallback")
        .eq("item_id", itemId)
        .maybeSingle();
      if (result.error) throw result.error;
      if (!result.data) return null;
      return {
        destinationUrl: typeof result.data.destination_url === "string" ? result.data.destination_url : null,
        useGlobalFallback: result.data.use_global_fallback === true,
      };
    },
    async getGlobalContact() {
      const result = await serviceDb.from("store_settings").select("global_zalo_url").maybeSingle();
      if (result.error) throw result.error;
      return typeof result.data?.global_zalo_url === "string" ? result.data.global_zalo_url : null;
    },
    publicBaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
    now: () => new Date(),
  };
}

export async function resolveStoreDownload(
  deps: StoreFulfillmentDependencies,
  userId: string,
  item: StoreFulfillmentItem,
  idempotencyKey: string,
): Promise<{ url: string; expiresAt: string; filename: string; sha256: string }> {
  const version = item.version;
  if (!version) throw new StoreError("STORE_VERSION_NOT_AVAILABLE");
  const download = version.download;
  if (!download) throw new StoreError("STORE_DOWNLOAD_UNAVAILABLE");

  // A listed price is its own gate, checked before the access mode: an item sold
  // for 50.000 đ is never handed out by a FREE access mode or a Pro entitlement.
  if (isPricedStoreItem(item)) throw new StoreError("STORE_PURCHASE_REQUIRED");
  if (item.accessType === "PRO_INCLUDED") await requirePro(deps, userId);
  if (item.accessType !== "FREE" && item.accessType !== "PRO_INCLUDED" && item.accessType !== "CONTACT") throw new StoreError("STORE_DOWNLOAD_NOT_SUPPORTED");

  const eventNow = deps.now();
  const event = createStoreEventInput({
    userId,
    itemId: item.id,
    versionId: version.id,
    eventType: "DOWNLOAD",
    idempotencyKey,
  }, eventNow);
  const signedAt = deps.now();
  const signed = await deps.storage.createSignedUrl(download.privatePath, DOWNLOAD_TTL_SECONDS, { download: download.filename });
  if (!signed.url) throw new StoreError("STORE_DOWNLOAD_UNAVAILABLE");
  await deps.insertEvent(event);
  return {
    url: signed.url,
    expiresAt: new Date(signedAt.getTime() + DOWNLOAD_TTL_SECONDS * 1_000).toISOString(),
    filename: download.filename,
    sha256: download.sha256,
  };
}

export async function resolveStoreDemo(
  deps: StoreFulfillmentDependencies,
  userId: string,
  item: StoreFulfillmentItem,
): Promise<{ url: string }> {
  if (item.itemType !== "MINI_APP" || !item.version) throw new StoreError("STORE_VERSION_NOT_AVAILABLE");
  const demo = canonicalStoreDemo(item.id, item.version.id, item.version.demo);
  if (!demo) throw new StoreError("STORE_VERSION_NOT_AVAILABLE");
  const url = storePublicObjectUrl(requiredPublicBaseUrl(deps), "store-demo-bundles", `${demo.prefix}${demo.entrypoint}`);
  await deps.insertEvent(createStoreEventInput({
    userId,
    itemId: item.id,
    versionId: item.version.id,
    eventType: "DEMO_OPEN",
  }, deps.now()));
  return { url };
}

export async function resolveStorePreview(
  deps: StoreFulfillmentDependencies,
  userId: string,
  item: StoreFulfillmentItem,
): Promise<{ url: string }> {
  if ((item.itemType !== "TEMPLATE" && item.itemType !== "RESOURCE") || !item.preview) {
    throw new StoreError("STORE_VERSION_NOT_AVAILABLE");
  }
  const url = storePublicObjectUrl(requiredPublicBaseUrl(deps), item.preview.bucket, item.preview.objectPath);
  await deps.insertEvent(createStoreEventInput({
    userId,
    itemId: item.id,
    versionId: item.version?.id ?? null,
    eventType: "PREVIEW_OPEN",
  }, deps.now()));
  return { url };
}

export async function resolveStoreContact(
  deps: StoreFulfillmentDependencies,
  userId: string,
  item: StoreFulfillmentItem,
): Promise<URL> {
  if (!canContactStoreItem(item)) throw new StoreError("STORE_CONTACT_UNAVAILABLE");
  const contact = await deps.getItemContact(item.id);
  const destination = contact?.destinationUrl ?? (contact?.useGlobalFallback ? await deps.getGlobalContact() : null);
  if (!isAllowedZaloUrl(destination)) throw new StoreError("STORE_CONTACT_UNAVAILABLE");
  await deps.insertEvent(createStoreEventInput({
    userId,
    itemId: item.id,
    versionId: null,
    eventType: "CONTACT_ZALO",
  }, deps.now()));
  return new URL(destination);
}

export async function resolveGlobalStoreContact(deps: StoreFulfillmentDependencies): Promise<URL> {
  const destination = await deps.getGlobalContact();
  if (!isAllowedZaloUrl(destination)) throw new StoreError("STORE_CONTACT_UNAVAILABLE");
  return new URL(destination);
}

export async function resolveStoreUpgrade(
  deps: StoreFulfillmentDependencies,
  userId: string,
  item: StoreFulfillmentItem,
): Promise<{ href: string }> {
  if (item.accessType !== "PRO_INCLUDED") throw new StoreError("STORE_ITEM_NOT_FOUND");
  await deps.insertEvent(createStoreEventInput({
    userId,
    itemId: item.id,
    versionId: item.version?.id ?? null,
    eventType: "UPGRADE_CLICK",
  }, deps.now()));
  return { href: `/pricing?source=store&item=${encodeURIComponent(item.slug)}&recommended=PRO` };
}

async function requirePro(deps: StoreFulfillmentDependencies, userId: string): Promise<void> {
  try {
    await deps.assertEntitlement(userId);
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error ? (error as { code?: unknown }).code : null;
    if (code === "SUBSCRIPTION_REQUIRED" || code === "ENTITLEMENT_DISABLED" || code === "ENTITLEMENT_DEMO_ONLY") {
      throw new StoreError("STORE_PRO_REQUIRED");
    }
    throw error;
  }
}

function requiredPublicBaseUrl(deps: StoreFulfillmentDependencies): string {
  if (!deps.publicBaseUrl) throw new StoreError("STORE_INTERNAL_ERROR");
  return deps.publicBaseUrl;
}
