import { beforeEach, describe, expect, it, vi } from "vitest";
import { StoreError } from "../lib/store/errors.js";

const mocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
  createServiceSupabase: vi.fn(),
  getBillingMe: vi.fn(),
  getStoreHome: vi.fn(),
  listStoreItems: vi.fn(),
  getStoreItemDetail: vi.fn(),
  getStoreFulfillmentItem: vi.fn(),
  createStoreFulfillmentDependencies: vi.fn(),
  resolveStoreDownload: vi.fn(),
  resolveStoreDemo: vi.fn(),
  resolveStorePreview: vi.fn(),
  resolveStoreUpgrade: vi.fn(),
  resolveStoreContact: vi.fn(),
  resolveGlobalStoreContact: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: mocks.createServiceSupabase }));
vi.mock("../lib/billing/service.js", () => ({ getBillingMe: mocks.getBillingMe }));
vi.mock("../lib/store/catalog-service.js", () => ({
  getStoreHome: mocks.getStoreHome,
  listStoreItems: mocks.listStoreItems,
  getStoreItemDetail: mocks.getStoreItemDetail,
  getStoreFulfillmentItem: mocks.getStoreFulfillmentItem,
}));
vi.mock("../lib/store/fulfillment-service.js", () => ({
  createStoreFulfillmentDependencies: mocks.createStoreFulfillmentDependencies,
  resolveStoreDownload: mocks.resolveStoreDownload,
  resolveStoreDemo: mocks.resolveStoreDemo,
  resolveStorePreview: mocks.resolveStorePreview,
  resolveStoreUpgrade: mocks.resolveStoreUpgrade,
  resolveStoreContact: mocks.resolveStoreContact,
  resolveGlobalStoreContact: mocks.resolveGlobalStoreContact,
}));

import { GET as home } from "../app/api/store/home/route.js";
import { GET as items } from "../app/api/store/items/route.js";
import { GET as itemDetail } from "../app/api/store/items/[itemKey]/route.js";
import { POST as download } from "../app/api/store/items/[itemKey]/download/route.js";
import { POST as upgradeClick } from "../app/api/store/items/[itemKey]/upgrade-click/route.js";
import { GET as itemContact } from "../app/store/items/[id]/contact/route.js";
import { GET as globalContact } from "../app/store/contact/route.js";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.createServerSupabase.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "user-1" } } }) } });
  mocks.createServiceSupabase.mockReturnValue({ service: true });
  mocks.getBillingMe.mockResolvedValue({ entitlements: { "store.pro_included": "ENABLED" } });
  mocks.getStoreHome.mockResolvedValue({ miniApps: [] });
  mocks.listStoreItems.mockResolvedValue({ query: {}, items: [], total: 0, pageCount: 0 });
  mocks.getStoreItemDetail.mockResolvedValue({ id: "item-1", slug: "item-1" });
  mocks.getStoreFulfillmentItem.mockResolvedValue({ id: "item-1", slug: "vong-quay", itemType: "MINI_APP", accessType: "FREE", version: null });
  mocks.createStoreFulfillmentDependencies.mockReturnValue({ fulfillment: true });
  mocks.resolveStoreDownload.mockResolvedValue({ url: "https://storage.test/signed", expiresAt: "2026-09-04T05:01:00.000Z", filename: "app.zip", sha256: "a".repeat(64) });
  mocks.resolveStoreDemo.mockResolvedValue({ url: "https://storage.test/demo/index.html" });
  mocks.resolveStorePreview.mockResolvedValue({ url: "https://storage.test/preview.webp" });
  mocks.resolveStoreUpgrade.mockResolvedValue({ href: "/pricing?source=store&item=vong-quay&recommended=PRO" });
  mocks.resolveStoreContact.mockResolvedValue(new URL("https://zalo.me/84901234567"));
  mocks.resolveGlobalStoreContact.mockResolvedValue(new URL("https://zalo.me/84901234567"));
});

describe("Store teacher routes", () => {
  it("lets a signed-out guest read the published catalogue through the service reader without Pro access", async () => {
    // Break caught: /api/store/home and /api/store/items answered 401, so a guest on
    // store.1giaovien.example could not change page, filter or search.
    mocks.createServerSupabase.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null } }) } });

    const homeResponse = await home();
    const listResponse = await items(new Request("https://store.test/api/store/items?page=2"));

    expect(homeResponse.status).toBe(200);
    expect(listResponse.status).toBe(200);
    expect(mocks.getBillingMe).not.toHaveBeenCalled();
    expect(mocks.getStoreHome).toHaveBeenCalledWith({ service: true }, { service: true }, { userId: null, proIncluded: false });
    expect(mocks.listStoreItems).toHaveBeenCalledWith({ service: true }, { service: true }, expect.objectContaining({ page: 2 }), { userId: null, proIncluded: false });
  });

  it("parses the list URL and passes session-derived Pro access into the safe catalog service", async () => {
    const response = await items(new Request("https://app.test/api/store/items?q=vong%20quay&type=RESOURCE&page=2"));

    expect(response.status).toBe(200);
    expect(mocks.listStoreItems).toHaveBeenCalledWith(expect.anything(), { service: true }, {
      q: "vong quay",
      types: ["TEMPLATE", "RESOURCE"],
      category: null,
      accessType: null,
      page: 2,
      pageSize: 9,
    }, { userId: "user-1", proIncluded: true });
  });

  it("collapses a detail service failure into a safe Store error payload", async () => {
    mocks.getStoreItemDetail.mockRejectedValue(new StoreError("STORE_ITEM_NOT_FOUND"));

    const response = await itemDetail(new Request("https://app.test/api/store/items/hidden"), { params: Promise.resolve({ itemKey: "hidden" }) });

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error: { code: "STORE_ITEM_NOT_FOUND", message: "STORE_ITEM_NOT_FOUND" } });
  });

  it("rejects malformed list filters without constructing a service client", async () => {
    const response = await items(new Request("https://app.test/api/store/items?access=PAID_FUTURE"));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: { code: "STORE_INVALID_QUERY", message: "STORE_INVALID_QUERY" } });
    expect(mocks.createServiceSupabase).not.toHaveBeenCalled();
  });

  it("requires authentication and a UUID idempotency key before creating a download service client", async () => {
    // Break caught: a service client created before auth/validation could sign a private object for an unauthenticated request.
    mocks.createServerSupabase.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null } }) } });

    const unauthorized = await download(new Request("https://app.test/api/store/items/vong-quay/download", { method: "POST" }), { params: Promise.resolve({ itemKey: "vong-quay" }) });
    expect(unauthorized.status).toBe(401);
    expect(mocks.createServiceSupabase).not.toHaveBeenCalled();

    mocks.createServerSupabase.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "user-1" } } }) } });
    const malformed = await download(new Request("https://app.test/api/store/items/vong-quay/download", { method: "POST", headers: { "Idempotency-Key": "not-a-uuid" } }), { params: Promise.resolve({ itemKey: "vong-quay" }) });
    expect(malformed.status).toBe(400);
    expect(mocks.createServiceSupabase).not.toHaveBeenCalled();
  });

  it("returns a no-store download fulfillment only after the authenticated server path resolves it", async () => {
    // Break caught: returning a cacheable signed URL risks replay after its authorization window.
    const response = await download(new Request("https://app.test/api/store/items/vong-quay/download", {
      method: "POST", headers: { "Idempotency-Key": "11111111-1111-4111-8111-111111111111" },
    }), { params: Promise.resolve({ itemKey: "vong-quay" }) });

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({ url: "https://storage.test/signed", expiresAt: "2026-09-04T05:01:00.000Z", filename: "app.zip", sha256: "a".repeat(64) });
    expect(mocks.resolveStoreDownload).toHaveBeenCalledWith({ fulfillment: true }, "user-1", expect.objectContaining({ id: "item-1" }), "11111111-1111-4111-8111-111111111111");
  });

  it("records the upgrade action server-side and returns only the canonical same-origin pricing path", async () => {
    // Break caught: accepting a browser-controlled redirect would create an open redirect from the upgrade CTA.
    const response = await upgradeClick(new Request("https://app.test/api/store/items/vong-quay/upgrade-click", { method: "POST" }), { params: Promise.resolve({ itemKey: "vong-quay" }) });

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({ href: "/pricing?source=store&item=vong-quay&recommended=PRO" });
  });

  it("redirects a measured service contact with no referrer and fails closed on resolver errors", async () => {
    // Break caught: a contact redirect without referrer suppression leaks the teacher's Store URL to the destination.
    const response = await itemContact(new Request("https://app.test/store/items/thiet-ke/contact"), { params: Promise.resolve({ id: "thiet-ke" }) });
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://zalo.me/84901234567");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");

    mocks.resolveGlobalStoreContact.mockRejectedValueOnce(new StoreError("STORE_CONTACT_UNAVAILABLE"));
    const unavailable = await globalContact();
    expect(unavailable.status).toBe(503);
    expect(unavailable.headers.get("location")).toBeNull();
  });

  it("returns a no-store unavailable response when a contactless service route is requested directly", async () => {
    // Break caught: hiding the card CTA alone must not turn a direct contact route into a redirect or leak a destination.
    mocks.resolveStoreContact.mockRejectedValueOnce(new StoreError("STORE_CONTACT_UNAVAILABLE"));

    const response = await itemContact(new Request("https://app.test/store/items/contactless/contact"), { params: Promise.resolve({ id: "contactless" }) });

    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("location")).toBeNull();
    await expect(response.json()).resolves.toEqual({ error: { code: "STORE_CONTACT_UNAVAILABLE", message: "STORE_CONTACT_UNAVAILABLE" } });
  });
});
