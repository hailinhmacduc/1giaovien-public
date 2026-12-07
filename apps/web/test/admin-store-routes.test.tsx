import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(), createServiceSupabase: vi.fn(), requireAdminPanelAccess: vi.fn(), listAdminStore: vi.fn(), AdminStoreItemPage: vi.fn(() => null), AdminStoreCategoriesPage: vi.fn(() => null), AdminStorePresentationPage: vi.fn(() => null), notFound: vi.fn(),
}));
vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: mocks.createServiceSupabase }));
vi.mock("../lib/admin/admin-access.js", () => ({ requireAdminPanelAccess: mocks.requireAdminPanelAccess }));
vi.mock("../lib/store/admin-service.js", () => ({
  listAdminStore: mocks.listAdminStore,
  getAdminStoreForm: mocks.listAdminStore,
  getAdminStoreItem: async (_service: unknown, id: string) => {
    const catalog = await mocks.listAdminStore();
    return { ...catalog, item: catalog.items.find((item: { id: string }) => item.id === id) ?? null };
  },
}));
vi.mock("../components/admin/store/admin-store-item-page.js", () => ({ AdminStoreItemPage: mocks.AdminStoreItemPage }));
vi.mock("../components/admin/store/admin-store-categories-page.js", () => ({ AdminStoreCategoriesPage: mocks.AdminStoreCategoriesPage }));
vi.mock("../components/admin/store/admin-store-presentation-page.js", () => ({ AdminStorePresentationPage: mocks.AdminStorePresentationPage }));
vi.mock("next/navigation", () => ({ notFound: mocks.notFound }));

import AdminStoreCreateRoute from "../app/admin/store/new/page.js";
import AdminStoreEditRoute from "../app/admin/store/[id]/edit/page.js";
import AdminStoreCategoriesRoute from "../app/admin/store/categories/page.js";
import AdminStorePresentationRoute from "../app/admin/store/presentation/page.js";
import { buildAdminStoreFixture } from "./fixtures/admin-store-fixture.js";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createServerSupabase.mockResolvedValue({});
  mocks.createServiceSupabase.mockReturnValue({});
  mocks.requireAdminPanelAccess.mockResolvedValue({ canManageStore: true });
  mocks.listAdminStore.mockResolvedValue(buildAdminStoreFixture());
  mocks.notFound.mockImplementation(() => { throw new Error("NOT_FOUND"); });
});

describe("Admin Store edit route", () => {
  it("loads a valid item after authorization and forwards only allowlisted recovery notices", async () => {
    const fixture = buildAdminStoreFixture();
    const result = await AdminStoreEditRoute({ params: Promise.resolve({ id: fixture.items[0]!.id }), searchParams: Promise.resolve({ created: "1", upload: "failed", stage: "uploading-image", ignored: "safe-secret" }) });

    expect(mocks.requireAdminPanelAccess.mock.invocationCallOrder[0]).toBeLessThan(mocks.createServiceSupabase.mock.invocationCallOrder[0]!);
    expect((result as { props?: { item?: unknown; initialNotice?: unknown } }).props).toEqual(expect.objectContaining({ item: fixture.items[0], initialNotice: { kind: "upload-failed", stage: "uploading-image" } }));
  });

  it("calls notFound only after the Admin guard when the id is absent", async () => {
    await expect(AdminStoreEditRoute({ params: Promise.resolve({ id: "missing" }), searchParams: Promise.resolve({}) })).rejects.toThrow("NOT_FOUND");
    expect(mocks.requireAdminPanelAccess).toHaveBeenCalledOnce();
    expect(mocks.notFound).toHaveBeenCalledOnce();
    expect(mocks.requireAdminPanelAccess.mock.invocationCallOrder[0]).toBeLessThan(mocks.notFound.mock.invocationCallOrder[0]!);
  });
});

describe("Admin Store create route", () => {
  it("authorizes before constructing the service client or listing categories, and passes only active categories", async () => {
    const fixture = buildAdminStoreFixture();
    fixture.categories.push({ id: "inactive", key: "INACTIVE", name: "Ẩn", description: null, iconKey: "box", itemType: null, sortOrder: 2, isActive: false });
    mocks.listAdminStore.mockResolvedValue(fixture);

    const result = await AdminStoreCreateRoute();

    expect(mocks.requireAdminPanelAccess.mock.invocationCallOrder[0]).toBeLessThan(mocks.createServiceSupabase.mock.invocationCallOrder[0]!);
    expect(mocks.createServiceSupabase.mock.invocationCallOrder[0]).toBeLessThan(mocks.listAdminStore.mock.invocationCallOrder[0]!);
    expect((result as { props?: { categories?: unknown[] } }).props?.categories).toEqual([fixture.categories[0]]);
  });
});

describe("Admin Store categories route", () => {
  it("authorizes before privileged catalog work and passes category props with Store mutation access", async () => {
    const fixture = buildAdminStoreFixture();
    mocks.requireAdminPanelAccess.mockResolvedValue({ canManageStore: true });
    mocks.listAdminStore.mockResolvedValue(fixture);

    const result = await AdminStoreCategoriesRoute();

    expect(mocks.requireAdminPanelAccess.mock.invocationCallOrder[0]).toBeLessThan(mocks.createServiceSupabase.mock.invocationCallOrder[0]!);
    expect(mocks.createServiceSupabase.mock.invocationCallOrder[0]).toBeLessThan(mocks.listAdminStore.mock.invocationCallOrder[0]!);
    expect((result as { props?: unknown }).props).toEqual({ initial: fixture.categories, canManageStore: true });
  });
});

describe("Admin Store presentation route", () => {
  it("authorizes before service/list and passes catalog plus mutation access", async () => {
    const fixture = buildAdminStoreFixture();
    const result = await AdminStorePresentationRoute();
    expect(mocks.requireAdminPanelAccess.mock.invocationCallOrder[0]).toBeLessThan(mocks.createServiceSupabase.mock.invocationCallOrder[0]!);
    expect(mocks.createServiceSupabase.mock.invocationCallOrder[0]).toBeLessThan(mocks.listAdminStore.mock.invocationCallOrder[0]!);
    expect((result as { props?: unknown }).props).toEqual({ initial: fixture, canManageStore: true });
  });
});
