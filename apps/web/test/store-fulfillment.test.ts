import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  createStoreFulfillmentDependencies,
  resolveStoreContact,
  resolveStoreDemo,
  resolveStoreDownload,
  resolveStorePreview,
  type StoreFulfillmentItem,
} from "../lib/store/fulfillment-service.js";

const privatePath = "item-1/version-1/vong-quay-goi-ten.zip";
const originalFilename = "vong-quay-goi-ten.zip";
const actionId = "11111111-1111-4111-8111-111111111111";

const freeUser = "teacher-free";
const proUser = "teacher-pro";

const proItem: StoreFulfillmentItem = {
  id: "item-1",
  slug: "vong-quay-goi-ten",
  itemType: "MINI_APP",
  accessType: "PRO_INCLUDED",
  priceAmount: 0,
  version: {
    id: "version-1",
    download: { privatePath, filename: originalFilename, sha256: "a".repeat(64) },
    demo: { prefix: "item-1/version-1/", entrypoint: "index.html" },
  },
};

const freeItem: StoreFulfillmentItem = { ...proItem, accessType: "FREE" };

const serviceItem: StoreFulfillmentItem = {
  id: "service-1",
  slug: "thiet-ke-giao-an",
  itemType: "SERVICE",
  accessType: "CONTACT",
  priceAmount: 0,
  version: null,
};

const pricedItem: StoreFulfillmentItem = { ...proItem, id: "item-2", slug: "ai-la-trieu-phu", accessType: "FREE", priceAmount: 50_000 };

function dependencies(overrides: Partial<ReturnType<typeof createStoreFulfillmentDependencies>> = {}) {
  return {
    storage: {
      createSignedUrl: vi.fn().mockResolvedValue({ url: "https://storage.test/signed" }),
    },
    insertEvent: vi.fn().mockResolvedValue({ recorded: true }),
    assertEntitlement: vi.fn().mockResolvedValue(undefined),
    getItemContact: vi.fn().mockResolvedValue({ destinationUrl: "https://zalo.me/84901234567", useGlobalFallback: false }),
    getGlobalContact: vi.fn().mockResolvedValue("https://zalo.me/84901234567"),
    publicBaseUrl: "https://storage.test",
    now: () => new Date("2026-09-04T05:00:00.000Z"),
    ...overrides,
  };
}

describe("Store fulfillment", () => {
  it("denies a Pro-included download before signing or recording an event", async () => {
    // Break caught: removing the authoritative entitlement gate would issue a signed URL to Lite/Standard.
    const deps = dependencies({ assertEntitlement: vi.fn().mockRejectedValue(Object.assign(new Error("disabled"), { code: "ENTITLEMENT_DISABLED" })) });

    await expect(resolveStoreDownload(deps, freeUser, proItem, randomUUID())).rejects.toMatchObject({ code: "STORE_PRO_REQUIRED" });

    expect(deps.storage.createSignedUrl).not.toHaveBeenCalled();
    expect(deps.insertEvent).not.toHaveBeenCalled();
  });

  it("signs the private object before recording a durable event and returns only after persistence", async () => {
    // Break caught: recording before signing counts a failed fulfillment, while returning before persistence exposes an unmeasured URL.
    const deps = dependencies();

    const result = await resolveStoreDownload(deps, proUser, proItem, actionId);

    expect(deps.storage.createSignedUrl).toHaveBeenCalledWith(privatePath, 60, { download: originalFilename });
    expect(vi.mocked(deps.storage.createSignedUrl).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(deps.insertEvent).mock.invocationCallOrder[0]!);
    expect(result).toEqual({
      url: "https://storage.test/signed",
      expiresAt: "2026-09-04T05:01:00.000Z",
      filename: originalFilename,
      sha256: "a".repeat(64),
    });
  });

  it("fulfills every same-day FREE request while counting one daily download and skipping entitlement", async () => {
    // Break caught: coupling signing to analytics uniqueness would suppress a valid later request, while gating FREE would add an invalid Pro lookup.
    const deps = dependencies();

    const first = await resolveStoreDownload(deps, freeUser, freeItem, "11111111-1111-4111-8111-111111111111");
    const second = await resolveStoreDownload(deps, freeUser, freeItem, "22222222-2222-4222-8222-222222222222");

    expect(deps.assertEntitlement).not.toHaveBeenCalled();
    expect(deps.insertEvent).toHaveBeenCalledTimes(2);
    expect(vi.mocked(deps.insertEvent).mock.calls[0]?.[0].dedupeKey).toBe(vi.mocked(deps.insertEvent).mock.calls[1]?.[0].dedupeKey);
    expect(deps.storage.createSignedUrl).toHaveBeenCalledTimes(2);
    expect(vi.mocked(deps.storage.createSignedUrl).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(deps.insertEvent).mock.invocationCallOrder[0]!);
    expect(vi.mocked(deps.storage.createSignedUrl).mock.invocationCallOrder[1]).toBeLessThan(vi.mocked(deps.insertEvent).mock.invocationCallOrder[1]!);
    expect(first.expiresAt).toBe("2026-09-04T05:01:00.000Z");
    expect(second.expiresAt).toBe("2026-09-04T05:01:00.000Z");
  });

  it("withholds the signed fulfillment response when durable event persistence fails", async () => {
    // Break caught: returning immediately after signing exposes an unmeasured URL when the required event write fails.
    const deps = dependencies({ insertEvent: vi.fn().mockRejectedValue(new Error("store_events unavailable")) });

    await expect(resolveStoreDownload(deps, proUser, proItem, actionId)).rejects.toThrow("store_events unavailable");

    expect(deps.storage.createSignedUrl).toHaveBeenCalledWith(privatePath, 60, { download: originalFilename });
  });

  it("does not record a download when private signing fails", async () => {
    // Break caught: counting before signing inflates downloads for requests that never receive a fulfillment.
    const deps = dependencies({
      storage: { createSignedUrl: vi.fn().mockRejectedValue(new Error("storage signing failed")) },
    });

    await expect(resolveStoreDownload(deps, proUser, proItem, actionId)).rejects.toThrow("storage signing failed");

    expect(deps.insertEvent).not.toHaveBeenCalled();
  });

  it("keeps an intentional retry on the same download action idempotent in the event ledger", async () => {
    // Break caught: incorporating a request timestamp/random value would double-count a retry.
    const deps = dependencies();

    await resolveStoreDownload(deps, proUser, proItem, actionId);
    await resolveStoreDownload(deps, proUser, proItem, actionId);

    expect(deps.insertEvent).toHaveBeenCalledTimes(2);
    expect(vi.mocked(deps.insertEvent).mock.calls[0]?.[0].dedupeKey).toBe(vi.mocked(deps.insertEvent).mock.calls[1]?.[0].dedupeKey);
    expect(vi.mocked(deps.insertEvent).mock.calls[0]?.[0]).toMatchObject({ eventType: "DOWNLOAD", metadata: {} });
  });

  it("requires a UUID download action id before signing or recording", async () => {
    // Break caught: accepting arbitrary idempotency keys makes download event dedupe unbounded and inconsistent.
    const deps = dependencies();

    await expect(resolveStoreDownload(deps, proUser, proItem, "retry-1")).rejects.toMatchObject({ code: "STORE_INVALID_INPUT" });

    expect(deps.storage.createSignedUrl).not.toHaveBeenCalled();
    expect(deps.insertEvent).not.toHaveBeenCalled();
  });

  it("records a Mini App demo before returning its public bundle entry URL", async () => {
    // Break caught: returning a URL without measurement would bypass the event ledger.
    const deps = dependencies();

    const result = await resolveStoreDemo(deps, freeUser, proItem);

    expect(result).toEqual({ url: "https://storage.test/storage/v1/object/public/store-demo-bundles/item-1/version-1/index.html" });
    expect(deps.insertEvent).toHaveBeenCalledWith(expect.objectContaining({ eventType: "DEMO_OPEN", metadata: {} }));
    expect(JSON.stringify(result)).not.toMatch(/privatePath|store-private-downloads/u);
  });

  it.each([
    ["another item's bundle", "other-item/version-1/", "index.html"],
    ["another version's bundle", "item-1/version-2/", "index.html"],
    ["a traversal-like bundle path", "item-1/../version-1/", "index.html"],
    ["an absolute-like bundle path", "/item-1/version-1/", "index.html"],
    ["a non-index entrypoint", "item-1/version-1/", "play.html"],
  ])("rejects a direct Mini App demo input for %s before recording an event", async (_label, prefix, entrypoint) => {
    // Break caught: a direct service caller could bypass catalog shaping and measure/return a misbound public bundle.
    const item: StoreFulfillmentItem = {
      ...proItem,
      version: { ...proItem.version!, demo: { prefix, entrypoint } },
    };
    const deps = dependencies();

    await expect(resolveStoreDemo(deps, freeUser, item)).rejects.toMatchObject({ code: "STORE_VERSION_NOT_AVAILABLE" });

    expect(deps.insertEvent).not.toHaveBeenCalled();
  });

  it("records a template preview only when a public preview is available", async () => {
    // Break caught: treating a private download as a preview would disclose a protected path.
    const item: StoreFulfillmentItem = {
      id: "template-1",
      slug: "ke-hoach-bai-day",
      itemType: "TEMPLATE",
      accessType: "FREE",
      priceAmount: 0,
      version: { id: "version-2", download: null, demo: null },
      preview: { bucket: "store-public-previews", objectPath: "template-1/cover.webp" },
    };
    const deps = dependencies();

    const result = await resolveStorePreview(deps, freeUser, item);

    expect(result).toEqual({ url: "https://storage.test/storage/v1/object/public/store-public-previews/template-1/cover.webp" });
    expect(deps.insertEvent).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PREVIEW_OPEN", metadata: {} }));
  });

  it("returns a Zalo contact destination only after it has recorded the service contact", async () => {
    // Break caught: a redirect without a durable event bypasses the sole service-fulfillment measure.
    const deps = dependencies();

    const result = await resolveStoreContact(deps, freeUser, serviceItem);

    expect(result.hostname).toBe("zalo.me");
    expect(deps.insertEvent).toHaveBeenCalledWith(expect.objectContaining({ eventType: "CONTACT_ZALO", metadata: {} }));
  });

  it("fails closed when a service contact destination is not an allowlisted Zalo URL", async () => {
    // Break caught: trusting an Admin-configured arbitrary URL would turn Store contact into an open redirect.
    const deps = dependencies({ getItemContact: vi.fn().mockResolvedValue({ destinationUrl: "https://evil.test/next", useGlobalFallback: false }) });

    await expect(resolveStoreContact(deps, freeUser, serviceItem)).rejects.toMatchObject({ code: "STORE_CONTACT_UNAVAILABLE" });

    expect(deps.insertEvent).not.toHaveBeenCalled();
  });

  it("refuses to sign a download for a priced item before signing or recording an event", async () => {
    // Break caught: gating only on access mode hands a 50.000 đ product away for free, because price lives outside accessType.
    const deps = dependencies();

    await expect(resolveStoreDownload(deps, freeUser, pricedItem, randomUUID())).rejects.toMatchObject({ code: "STORE_PURCHASE_REQUIRED" });

    expect(deps.storage.createSignedUrl).not.toHaveBeenCalled();
    expect(deps.insertEvent).not.toHaveBeenCalled();
  });

  it("refuses a priced Pro-included download even for an entitled teacher", async () => {
    // Break caught: a price is a purchase gate of its own; a Pro entitlement must not silently settle it.
    const deps = dependencies();

    await expect(resolveStoreDownload(deps, proUser, { ...pricedItem, accessType: "PRO_INCLUDED" }, randomUUID()))
      .rejects.toMatchObject({ code: "STORE_PURCHASE_REQUIRED" });

    expect(deps.storage.createSignedUrl).not.toHaveBeenCalled();
  });

  it("opens the purchase contact for a priced item that is not a service", async () => {
    // Break caught: restricting contact to SERVICE leaves a priced Mini Game with no way to buy it.
    const deps = dependencies();

    const result = await resolveStoreContact(deps, freeUser, pricedItem);

    expect(result.hostname).toBe("zalo.me");
    expect(deps.insertEvent).toHaveBeenCalledWith(expect.objectContaining({ eventType: "CONTACT_ZALO" }));
  });

  it("treats an unreadable price as priced rather than free", async () => {
    // Break caught: a price that does not arrive as a plain number would otherwise fall through
    // to the FREE path and give a paid product away.
    const deps = dependencies();

    await expect(resolveStoreDownload(deps, freeUser, { ...freeItem, priceAmount: "50000" as unknown as number }, randomUUID()))
      .rejects.toMatchObject({ code: "STORE_PURCHASE_REQUIRED" });
    await expect(resolveStoreDownload(deps, freeUser, { ...freeItem, priceAmount: Number.NaN }, randomUUID()))
      .rejects.toMatchObject({ code: "STORE_PURCHASE_REQUIRED" });

    expect(deps.storage.createSignedUrl).not.toHaveBeenCalled();
  });

  it("keeps a free non-service item out of the contact flow", async () => {
    // Break caught: opening contact for every item would turn free downloads into Zalo redirects.
    const deps = dependencies();

    await expect(resolveStoreContact(deps, freeUser, freeItem)).rejects.toMatchObject({ code: "STORE_CONTACT_UNAVAILABLE" });

    expect(deps.insertEvent).not.toHaveBeenCalled();
  });
});
