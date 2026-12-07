// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { AdminStoreCatalogPage } from "../components/admin/store/admin-store-catalog-page.js";
import { buildAdminStoreFixture } from "./fixtures/admin-store-fixture.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Admin Store catalog", () => {
  it("renders the same Vietnamese calendar date under different server and browser timezones", () => {
    const NativeDateTimeFormat = Intl.DateTimeFormat;
    const catalog = buildAdminStoreFixture();
    catalog.items[0]!.updatedAt = "2026-09-07T17:30:00.000Z";
    const dates = ["UTC", "Asia/Ho_Chi_Minh", "America/Los_Angeles"].map((defaultTimeZone) => {
      // Emulate each environment's default while preserving any explicit component zone.
      const formatter = vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function (locales, options) {
        return new NativeDateTimeFormat(locales, { timeZone: defaultTimeZone, ...options });
      });
      const view = render(<AdminStoreCatalogPage initial={catalog} canManageStore={false} />);
      // Ngày nằm chung dòng với số lượt tải, nên lấy đúng đoạn "Cập nhật …".
      const date = screen.getByText(/Cập nhật /).textContent?.match(/Cập nhật .*/u)?.[0];
      view.unmount();
      formatter.mockRestore();
      return date;
    });
    expect(dates).toEqual(["Cập nhật 08/09/2026", "Cập nhật 08/09/2026", "Cập nhật 08/09/2026"]);
  });

  it("searches and pages the server catalog with an independent total while retaining cards during refresh", async () => {
    const catalog = buildAdminStoreFixture();
    const page = { store: catalog, page: 1, pageSize: 20, total: 125, summary: { total: 125, published: 100, downloads: 300 } };
    const fetcher = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ ...page, total: 1 }), { status: 200 }));
    render(<AdminStoreCatalogPage initial={catalog} initialPage={page} canManageStore />);
    expect(screen.getByText("125")).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: "Tìm sản phẩm" }), { target: { value: "beyond" } });
    expect(screen.getByText("Vòng quay gọi tên")).toBeTruthy();
    await waitFor(() => expect(fetcher).toHaveBeenCalled());
    expect(String(fetcher.mock.calls[0]?.[0])).toContain("search=beyond");
    expect(await screen.findByText("Trang 1 / 1 · 1 sản phẩm")).toBeTruthy();
  });
  it("renders the clean catalog header, create destination, and Store sections", () => {
    // Break caught: the Store entry route still opens the mixed editor, assets, banners, and settings dashboard.
    render(<AdminStoreCatalogPage initial={buildAdminStoreFixture()} canManageStore />);
    expect(screen.getByRole("heading", { name: "Sản phẩm & dịch vụ" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Thêm sản phẩm" }).getAttribute("href")).toBe("/admin/store/new");
    expect(screen.getByRole("link", { name: "Danh mục" }).getAttribute("href")).toBe("/admin/store/categories");
    expect(screen.getByRole("link", { name: "Giao diện Store" }).getAttribute("href")).toBe("/admin/store/presentation");
  });

  it("formats a zero price as free", () => {
    // Break caught: an ordinary zero-price item leaks a numeric price instead of the approved Vietnamese presentation.
    render(<AdminStoreCatalogPage initial={buildAdminStoreFixture()} canManageStore />);
    expect(screen.getByText("Miễn phí")).toBeTruthy();
  });

  it("filters cards by keyword, item type, category, and lifecycle state", () => {
    // Break caught: catalog controls only decorate the legacy selection panel and do not narrow the visible product list.
    const catalog = buildAdminStoreFixture();
    const secondId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab";
    const categoryId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    catalog.items.push({ ...catalog.items[0]!, id: secondId, categoryId, itemType: "TEMPLATE", title: "Mẫu phiếu học tập", slug: "mau-phieu-hoc-tap", lifecycleState: "PUBLISHED", versions: [{ ...catalog.items[0]!.versions[0]!, id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", itemId: secondId, status: "PUBLISHED" }] });
    catalog.categories.push({ id: categoryId, key: "TEMPLATE", name: "Mẫu dạy học", description: null, iconKey: "file", itemType: "TEMPLATE", sortOrder: 2, isActive: true });
    render(<AdminStoreCatalogPage initial={catalog} canManageStore />);

    fireEvent.change(screen.getByRole("searchbox", { name: "Tìm sản phẩm" }), { target: { value: "phiếu" } });
    expect(screen.getByText("Mẫu phiếu học tập")).toBeTruthy();
    expect(screen.queryByText("Vòng quay gọi tên")).toBeNull();
    fireEvent.change(screen.getByLabelText("Lọc loại sản phẩm"), { target: { value: "MINI_APP" } });
    expect(screen.queryByText("Mẫu phiếu học tập")).toBeNull();
    fireEvent.change(screen.getByRole("searchbox", { name: "Tìm sản phẩm" }), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Lọc loại sản phẩm"), { target: { value: "ALL" } });
    fireEvent.change(screen.getByLabelText("Lọc danh mục"), { target: { value: categoryId } });
    expect(screen.getByText("Mẫu phiếu học tập")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Lọc trạng thái"), { target: { value: "DRAFT" } });
    expect(screen.queryByText("Mẫu phiếu học tập")).toBeNull();
  });

  it("uses product cards rather than a fixed-width mobile table and omits mixed-dashboard controls", () => {
    // Break caught: mobile inherits the legacy table/editor panels and forces a horizontally scrolling Admin page.
    const { container } = render(<AdminStoreCatalogPage initial={buildAdminStoreFixture()} canManageStore />);
    expect(screen.getAllByTestId("admin-store-catalog-card")).toHaveLength(1);
    expect(container.querySelector("table")).toBeNull();
    for (const removedLabel of ["Loại tệp", "Banner desktop", "Cài đặt Zalo chung", "Thông tin sản phẩm", "Giá & quyền truy cập"]) expect(screen.queryByText(removedLabel)).toBeNull();
  });

  it("confirms the exact item title and publishes with the eligible version before refreshing", async () => {
    // Break caught: publishing can send an unbound/null version or omit the item identity from the destructive confirmation.
    const catalog = buildAdminStoreFixture();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const fetchMock = vi.fn(async (input: string | URL | Request) => String(input).endsWith("/publish")
      ? new Response("{}", { status: 200 })
      : new Response(JSON.stringify({ store: catalog }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<AdminStoreCatalogPage initial={catalog} canManageStore />);

    fireEvent.click(screen.getByRole("button", { name: "Xuất bản" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(`/api/admin/store/items/${catalog.items[0]!.id}/publish`, expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ versionId: catalog.items[0]!.versions[0]!.id }),
    })));
    expect(confirm).toHaveBeenCalledWith(`Xác nhận xuất bản “${catalog.items[0]!.title}”?`);
    expect((await screen.findByRole("status")).textContent).toContain(`Đã xuất bản “${catalog.items[0]!.title}”.`);
  });

  it("sends exact hide and archive requests after confirmation", async () => {
    // Break caught: lifecycle buttons can accidentally reuse the publish endpoint/body.
    const published = buildAdminStoreFixture();
    published.items[0] = { ...published.items[0]!, lifecycleState: "PUBLISHED", versions: [{ ...published.items[0]!.versions[0]!, status: "PUBLISHED" }] };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ store: published }), { status: 200 }));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.stubGlobal("fetch", fetchMock);
    const { unmount } = render(<AdminStoreCatalogPage initial={published} canManageStore />);

    fireEvent.click(screen.getByRole("button", { name: "Ẩn" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(`/api/admin/store/items/${published.items[0]!.id}/hide`, expect.objectContaining({ method: "POST", body: undefined })));
    unmount();

    const draft = buildAdminStoreFixture();
    render(<AdminStoreCatalogPage initial={draft} canManageStore />);
    fireEvent.click(screen.getByRole("button", { name: "Lưu trữ" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(`/api/admin/store/items/${draft.items[0]!.id}/archive`, expect.objectContaining({ method: "POST", body: undefined })));
  });

  it("does not call a lifecycle route when the titled confirmation is cancelled", () => {
    // Break caught: a cancelled destructive action still changes the item state.
    const catalog = buildAdminStoreFixture();
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<AdminStoreCatalogPage initial={catalog} canManageStore />);

    fireEvent.click(screen.getByRole("button", { name: "Xuất bản" }));

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports a saved lifecycle change with reload guidance when the follow-up refresh fails", async () => {
    // Break caught: a completed mutation is incorrectly reported as failed solely because the refresh request failed.
    const catalog = buildAdminStoreFixture();
    const fetchMock = vi.fn(async (input: string | URL | Request) => String(input).endsWith("/publish")
      ? new Response("{}", { status: 200 })
      : new Response("{}", { status: 500 }));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.stubGlobal("fetch", fetchMock);
    render(<AdminStoreCatalogPage initial={catalog} canManageStore />);

    fireEvent.click(screen.getByRole("button", { name: "Xuất bản" }));

    expect((await screen.findByRole("status")).textContent).toContain("Hãy tải lại trang để xem dữ liệu mới.");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows a safe error notice when a lifecycle mutation fails", async () => {
    // Break caught: failed lifecycle calls are silent or expose a raw backend error.
    const catalog = buildAdminStoreFixture();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("database private details", { status: 500 })));
    render(<AdminStoreCatalogPage initial={catalog} canManageStore />);

    fireEvent.click(screen.getByRole("button", { name: "Xuất bản" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Không thể đổi trạng thái sản phẩm. Hãy thử lại.");
    expect(alert.textContent).not.toContain("database");
  });

  it("only exposes publish for a service or an item with an eligible version", () => {
    // Break caught: a non-service DRAFT/HIDDEN item with no publishable version sends an invalid null version.
    const catalog = buildAdminStoreFixture();
    catalog.items[0] = { ...catalog.items[0]!, versions: [] };
    render(<AdminStoreCatalogPage initial={catalog} canManageStore />);
    expect(screen.queryByRole("button", { name: "Xuất bản" })).toBeNull();

    cleanup();
    const service = buildAdminStoreFixture();
    service.items[0] = { ...service.items[0]!, itemType: "SERVICE", accessType: "CONTACT", versions: [] };
    render(<AdminStoreCatalogPage initial={service} canManageStore />);
    expect(screen.getByRole("button", { name: "Xuất bản" })).toBeTruthy();
  });

  it("keeps edit and archive available but omits publish when backend blockers remain", () => {
    // Break caught: the catalog invites a publish action that the lifecycle API must reject while blockers are present.
    const catalog = buildAdminStoreFixture();
    catalog.items[0] = { ...catalog.items[0]!, publishBlockers: ["TITLE_REQUIRED"] };
    render(<AdminStoreCatalogPage initial={catalog} canManageStore />);

    expect(screen.queryByRole("button", { name: "Xuất bản" })).toBeNull();
    expect(screen.getByRole("button", { name: "Lưu trữ" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Mở bản nháp" }).getAttribute("href")).toBe(`/admin/store/${catalog.items[0]!.id}/edit`);
  });

  it("does not link an unpublished draft to the public 404 route", () => {
    // Break caught: a draft card's public "Xem" link opens the customer route, which intentionally hides drafts with a 404.
    const catalog = buildAdminStoreFixture();
    catalog.items[0] = { ...catalog.items[0]!, publishBlockers: ["DOWNLOAD_ASSET_REQUIRED"] };
    render(<AdminStoreCatalogPage initial={catalog} canManageStore />);

    expect(screen.queryByRole("link", { name: "Xem" })).toBeNull();
    expect(screen.getByRole("link", { name: "Mở bản nháp" }).getAttribute("href")).toBe(`/admin/store/${catalog.items[0]!.id}/edit`);
    expect(screen.getByText("Chưa thể xuất bản")).toBeTruthy();
    expect(screen.getByText(/Thiếu tệp tải về/u)).toBeTruthy();
  });

  it("keeps customer view access but omits Store mutations for read-only access", () => {
    // Break caught: a read-only Admin surface still reveals an item mutation or loses the customer-facing view destination.
    const catalog = buildAdminStoreFixture();
    catalog.items[0] = { ...catalog.items[0]!, lifecycleState: "PUBLISHED", versions: [{ ...catalog.items[0]!.versions[0]!, status: "PUBLISHED" }] };
    render(<AdminStoreCatalogPage initial={catalog} canManageStore={false} />);

    expect(screen.queryByRole("link", { name: "Thêm sản phẩm" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Chỉnh sửa" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Xuất bản" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Lưu trữ" })).toBeNull();
    expect(screen.getByRole("link", { name: "Xem" }).getAttribute("href")).toBe(`/store/${catalog.items[0]!.slug}`);
  });
});
