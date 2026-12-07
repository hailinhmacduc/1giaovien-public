import { beforeEach, describe, expect, it, vi } from "vitest";
import { StoreError } from "../lib/store/errors.js";

const notFoundSignal = new Error("NEXT_NOT_FOUND");
const mocks = vi.hoisted(() => ({
  notFound: vi.fn(),
  createServerSupabase: vi.fn(),
  createServiceSupabase: vi.fn(),
  getBillingMe: vi.fn(),
  getStoreItemDetail: vi.fn(),
}));

vi.mock("next/navigation", () => ({ notFound: mocks.notFound }));
vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: mocks.createServiceSupabase }));
vi.mock("../lib/billing/service.js", () => ({ getBillingMe: mocks.getBillingMe }));
vi.mock("../lib/store/catalog-service.js", () => ({ getStoreItemDetail: mocks.getStoreItemDetail }));

import StoreDetailRoute from "../app/(storefront)/store/[slug]/page.js";

function signedIn() {
  mocks.createServerSupabase.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "teacher-1" } } }) } });
}

function guest() {
  mocks.createServerSupabase.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null } }) } });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.notFound.mockImplementation(() => { throw notFoundSignal; });
  signedIn();
  mocks.createServiceSupabase.mockReturnValue({ service: true });
  mocks.getBillingMe.mockResolvedValue({ entitlements: {} });
});

describe("Store detail route", () => {
  it("uses notFound only for a published Store item that does not exist", async () => {
    // Break caught: returning a normal 404 for a hidden/missing catalog key is correct, while masking every failure is not.
    mocks.getStoreItemDetail.mockRejectedValue(new StoreError("STORE_ITEM_NOT_FOUND"));

    await expect(StoreDetailRoute({ params: Promise.resolve({ slug: "missing" }) })).rejects.toBe(notFoundSignal);
  });

  it("rethrows an infrastructure failure instead of misreporting it as not found", async () => {
    // Break caught: collapsing billing, database, or event errors to 404 hides an outage and causes false missing-item reports.
    const outage = new Error("billing unavailable");
    mocks.getBillingMe.mockRejectedValue(outage);

    await expect(StoreDetailRoute({ params: Promise.resolve({ slug: "vong-quay" }) })).rejects.toBe(outage);
    expect(mocks.notFound).not.toHaveBeenCalled();
  });

  it("renders a published item for a signed-out guest with no Pro entitlement", async () => {
    // Break caught: a guest used to get `return null`, so the detail URL rendered nothing.
    guest();
    mocks.getStoreItemDetail.mockResolvedValue({ id: "item-1", slug: "vong-quay", relatedItems: [] });

    const element = await StoreDetailRoute({ params: Promise.resolve({ slug: "vong-quay" }) });

    expect(element).toBeTruthy();
    expect(mocks.getBillingMe).not.toHaveBeenCalled();
    expect(mocks.getStoreItemDetail).toHaveBeenCalledWith(expect.anything(), expect.anything(), "vong-quay", { userId: null, proIncluded: false });
  });
});
