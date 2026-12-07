// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { AdminStorePresentationPage } from "../components/admin/store/admin-store-presentation-page.js";
import { buildAdminStoreFixture } from "./fixtures/admin-store-fixture.js";

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("Admin Store presentation", () => {
  it("has named presentation sections and direct banner file controls without raw asset kinds", () => {
    const fixture = buildAdminStoreFixture();
    render(<AdminStorePresentationPage initial={fixture} canManageStore />);
    for (const title of ["Banner Store", "Bộ sưu tập nổi bật", "Liên hệ Zalo chung"]) expect(screen.getByText(title)).toBeTruthy();
    expect(screen.getByLabelText("Ảnh banner máy tính").getAttribute("type")).toBe("file");
    expect(screen.getByLabelText("Ảnh banner điện thoại").getAttribute("type")).toBe("file");
    expect(screen.queryByText("StoreAssetKind")).toBeNull();
  });

  it("uploads desktop then mobile before creating a complete banner", async () => {
    const fixture = buildAdminStoreFixture();
    const calls: string[] = [];
    const upload = vi.fn(async ({ assetKind }: { assetKind: string }) => { calls.push(`UPLOAD ${assetKind}`); return { assetId: `${assetKind}-asset`, versionId: null, previewUrl: null, sha256: "a".repeat(64) }; });
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => { calls.push(`${init?.method} ${url}`); expect(JSON.parse(String(init?.body))).toMatchObject({ desktopAssetId: "BANNER_DESKTOP-asset", mobileAssetId: "BANNER_MOBILE-asset" }); return new Response("{}", { status: 201 }); });
    render(<AdminStorePresentationPage initial={fixture} canManageStore uploadAsset={upload} fetcher={fetcher as typeof fetch} />);
    fireEvent.change(screen.getByLabelText("Tên banner"), { target: { value: "Banner mới" } });
    fireEvent.change(screen.getByLabelText("Ảnh banner máy tính"), { target: { files: [new File(["d"], "desktop.webp", { type: "image/webp" })] } });
    fireEvent.change(screen.getByLabelText("Ảnh banner điện thoại"), { target: { files: [new File(["m"], "mobile.webp", { type: "image/webp" })] } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu banner" }));
    await waitFor(() => expect(calls.slice(0, 3)).toEqual(["UPLOAD BANNER_DESKTOP", "UPLOAD BANNER_MOBILE", "POST /api/admin/store/banners"]));
    expect(calls[3]).toBe("GET /api/admin/store/items?view=presentation");
  });

  it("writes full collection/settings payloads and retains a finalized desktop asset when mobile fails", async () => {
    const fixture = buildAdminStoreFixture();
    let mobileAttempts = 0;
    const uploads = vi.fn(async ({ assetKind }: { assetKind: string }) => {
      if (assetKind === "BANNER_MOBILE" && ++mobileAttempts === 1) throw new Error("mobile failed");
      return { assetId: assetKind === "BANNER_MOBILE" ? "mobile-asset" : "desktop-asset", versionId: null, previewUrl: null, sha256: "a".repeat(64) };
    });
    const fetcher = vi.fn(async (_url: string, init?: RequestInit) => new Response("{}", { status: init?.method === "GET" ? 500 : 200 }));
    render(<AdminStorePresentationPage initial={fixture} canManageStore uploadAsset={uploads} fetcher={fetcher as typeof fetch} />);
    fireEvent.change(screen.getByLabelText("Tên banner"), { target: { value: "Retry banner" } });
    fireEvent.change(screen.getByLabelText("Ảnh banner máy tính"), { target: { files: [new File(["d"], "desktop.webp")] } });
    fireEvent.change(screen.getByLabelText("Ảnh banner điện thoại"), { target: { files: [new File(["m"], "mobile.webp")] } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu banner" }));
    await waitFor(() => expect(uploads).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole("button", { name: "Lưu banner" }));
    await waitFor(() => expect(uploads.mock.calls.filter(([input]) => input.assetKind === "BANNER_DESKTOP")).toHaveLength(1));
    await waitFor(() => expect(fetcher).toHaveBeenCalledWith("/api/admin/store/banners", expect.objectContaining({ body: expect.stringContaining('"desktopAssetId":"desktop-asset"') })));
    expect(fetcher).toHaveBeenCalledWith("/api/admin/store/banners", expect.objectContaining({ body: expect.stringContaining('"mobileAssetId":"mobile-asset"') }));
    fireEvent.click(screen.getByRole("button", { name: "Lưu liên hệ Zalo chung" }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledWith("/api/admin/store/settings", expect.objectContaining({ method: "PATCH", body: JSON.stringify(fixture.settings) })));
    fireEvent.click(screen.getByRole("button", { name: "Lưu bộ sưu tập" }));
    expect(fetcher).toHaveBeenCalledWith("/api/admin/store/collections", expect.objectContaining({ method: "POST", body: JSON.stringify(fixture.collections[0]) }));
  });

  it("edits an existing full banner, keeps its form after a failed request, and previews its assets", async () => {
    const fixture = buildAdminStoreFixture();
    fixture.assets.push(
      { ...fixture.assets[0]!, id: "desktop-banner", assetKind: "BANNER_DESKTOP", publicUrl: "https://example.test/desktop.webp" },
      { ...fixture.assets[0]!, id: "mobile-banner", assetKind: "BANNER_MOBILE", publicUrl: "https://example.test/mobile.webp" },
    );
    fixture.banners.push({ id: "banner-1", name: "Banner cũ", headline: "Tiêu đề cũ", subheadline: "Mô tả", body: "Nội dung", ctaLabel: "Xem ngay", ctaHref: "/xem", desktopAssetId: "desktop-banner", mobileAssetId: "mobile-banner", theme: "BLUE_GOLD", sortOrder: 4, activeFrom: "2026-09-01T00:00", activeUntil: "2026-10-01T00:00", isActive: false });
    const fetcher = vi.fn(async () => new Response("{}", { status: 500 }));
    render(<AdminStorePresentationPage initial={fixture} canManageStore fetcher={fetcher as typeof fetch} />);
    expect(screen.getByAltText("Xem trước banner máy tính").getAttribute("src")).toBe("https://example.test/desktop.webp");
    fireEvent.change(screen.getByLabelText("Tiêu đề banner"), { target: { value: "Tiêu đề đã sửa" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu banner" }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledWith("/api/admin/store/banners", expect.objectContaining({ body: JSON.stringify({ ...fixture.banners[0], headline: "Tiêu đề đã sửa" }) })));
    expect((screen.getByLabelText("Tiêu đề banner") as HTMLInputElement).value).toBe("Tiêu đề đã sửa");
    expect(screen.getByRole("alert").textContent).toContain("Không thể lưu");
  });

  it("selects the server-created banner id before a second save", async () => {
    const fixture = buildAdminStoreFixture();
    const saved = { id: "saved-banner", name: "Banner mới", headline: "", subheadline: "", body: null, ctaLabel: "Khám phá", ctaHref: "/store", desktopAssetId: "desktop-asset", mobileAssetId: null, theme: "BLUE_GOLD" as const, sortOrder: 0, activeFrom: null, activeUntil: null, isActive: true };
    const refreshed = buildAdminStoreFixture();
    refreshed.banners = [saved];
    const postBodies: Array<{ id: string | null }> = [];
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/admin/store/items?view=presentation") return new Response(JSON.stringify({ store: refreshed }), { status: 200 });
      postBodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ banner: saved }), { status: postBodies.length === 1 ? 201 : 200 });
    });
    const upload = vi.fn(async () => ({ assetId: "desktop-asset", versionId: null, previewUrl: null, sha256: "a".repeat(64) }));
    render(<AdminStorePresentationPage initial={fixture} canManageStore fetcher={fetcher as typeof fetch} uploadAsset={upload} />);
    fireEvent.change(screen.getByLabelText("Tên banner"), { target: { value: "Banner mới" } });
    fireEvent.change(screen.getByLabelText("Ảnh banner máy tính"), { target: { files: [new File(["d"], "desktop.webp")] } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu banner" }));
    await waitFor(() => expect((screen.getByLabelText("Chọn banner") as HTMLSelectElement).value).toBe("saved-banner"));
    fireEvent.click(screen.getByRole("button", { name: "Lưu banner" }));
    await waitFor(() => expect(postBodies).toHaveLength(2));
    expect(postBodies.map((body) => body.id)).toEqual([null, "saved-banner"]);
  });

  it("clears pending files and collection members when the selected record changes", async () => {
    const fixture = buildAdminStoreFixture();
    const asset = { ...fixture.assets[0]!, id: "banner-asset", assetKind: "BANNER_DESKTOP" as const };
    fixture.assets.push(asset);
    fixture.banners = [
      { id: "banner-one", name: "Banner một", headline: "", subheadline: "", body: null, ctaLabel: "Xem", ctaHref: "/", desktopAssetId: "banner-asset", mobileAssetId: null, theme: "BLUE_GOLD", sortOrder: 0, activeFrom: null, activeUntil: null, isActive: true },
      { id: "banner-two", name: "Banner hai", headline: "", subheadline: "", body: null, ctaLabel: "Xem", ctaHref: "/", desktopAssetId: "banner-asset", mobileAssetId: null, theme: "BLUE_GOLD", sortOrder: 1, activeFrom: null, activeUntil: null, isActive: true },
    ];
    fixture.collections.push({ ...fixture.collections[0]!, id: "collection-two", key: "SECOND", title: "Thứ hai", itemIds: [] });
    const upload = vi.fn();
    const collectionBodies: unknown[] = [];
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/admin/store/collections") collectionBodies.push(JSON.parse(String(init?.body)));
      return new Response("{}", { status: 500 });
    });
    render(<AdminStorePresentationPage initial={fixture} canManageStore fetcher={fetcher as typeof fetch} uploadAsset={upload as never} />);
    fireEvent.change(screen.getByLabelText("Ảnh banner máy tính"), { target: { files: [new File(["d"], "wrong-banner.webp")] } });
    fireEvent.change(screen.getByLabelText("Chọn banner"), { target: { value: "banner-two" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu banner" }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledWith("/api/admin/store/banners", expect.anything()));
    expect(upload).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Thêm nội dung"), { target: { value: fixture.items[0]!.id } });
    fireEvent.change(screen.getByLabelText("Chọn bộ sưu tập"), { target: { value: "collection-two" } });
    fireEvent.click(screen.getByRole("button", { name: "Thêm vào bộ sưu tập" }));
    fireEvent.click(screen.getByRole("button", { name: "Lưu bộ sưu tập" }));
    await waitFor(() => expect(collectionBodies).toEqual([expect.objectContaining({ id: "collection-two", itemIds: [] })]));
  });

  it("adds, moves and removes collection members before saving their exact ordered ids", async () => {
    const fixture = buildAdminStoreFixture();
    const second = { ...fixture.items[0]!, id: "second-item", title: "Nội dung thứ hai", slug: "noi-dung-thu-hai" };
    const third = { ...fixture.items[0]!, id: "third-item", title: "Nội dung thứ ba", slug: "noi-dung-thu-ba" };
    fixture.items.push(second, third);
    const fetcher = vi.fn(async (_url: string, init?: RequestInit) => new Response(init?.method === "GET" ? JSON.stringify({ store: fixture }) : "{}", { status: init?.method === "GET" ? 200 : 201 }));
    render(<AdminStorePresentationPage initial={fixture} canManageStore fetcher={fetcher as typeof fetch} />);
    fireEvent.change(screen.getByLabelText("Thêm nội dung"), { target: { value: "second-item" } });
    fireEvent.click(screen.getByRole("button", { name: "Thêm vào bộ sưu tập" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Đưa lên" })[1]!);
    fireEvent.click(screen.getAllByRole("button", { name: "Gỡ" })[1]!);
    fireEvent.change(screen.getByLabelText("Thêm nội dung"), { target: { value: "third-item" } });
    fireEvent.click(screen.getByRole("button", { name: "Thêm vào bộ sưu tập" }));
    fireEvent.click(screen.getByRole("button", { name: "Lưu bộ sưu tập" }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledWith("/api/admin/store/collections", expect.objectContaining({ body: JSON.stringify({ ...fixture.collections[0], itemIds: ["second-item", "third-item"] }) })));
  });

  it("creates a rail collection from scratch when the Store has none", async () => {
    // Break caught: the picker only listed existing collections, so a Store that had never had one
    // could never get one — leaving the home page's right rail permanently empty.
    const fixture = buildAdminStoreFixture();
    const emptyStore = { ...fixture, collections: [] };
    let posted: unknown = null;
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") posted = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ store: emptyStore }), { status: 200 });
    });
    render(<AdminStorePresentationPage initial={emptyStore} canManageStore fetcher={fetcher as typeof fetch} />);

    fireEvent.change(screen.getByLabelText("Vị trí trên Kho tiện ích"), { target: { value: "FREE_FOR_PRO" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu bộ sưu tập" }));

    await waitFor(() => expect(posted).toMatchObject({ id: null, key: "FREE_FOR_PRO", title: "Miễn phí cho Pro", isActive: true }));
  });

  it("offers only the three keys the Store home actually reads", () => {
    // Break caught: a free-text key saves cleanly and then renders nowhere on the teacher page.
    render(<AdminStorePresentationPage initial={{ ...buildAdminStoreFixture(), collections: [] }} canManageStore />);

    const options = [...screen.getByLabelText("Vị trí trên Kho tiện ích").querySelectorAll("option")].map((option) => option.getAttribute("value"));
    expect(options).toEqual(["WEEKLY", "FREE_FOR_PRO", "POPULAR_SERVICE"]);
  });

  it("omits mutation controls and disables presentation fields for read-only admins", () => {
    const fixture = buildAdminStoreFixture();
    render(<AdminStorePresentationPage initial={fixture} canManageStore={false} />);
    expect(screen.queryByRole("button", { name: /Lưu|Thêm vào|Đưa lên|Đưa xuống|Gỡ/ })).toBeNull();
    expect((screen.getByLabelText("URL Zalo chung") as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText("Tên banner") as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText("Thêm nội dung") as HTMLSelectElement).disabled).toBe(true);
  });

  it("refreshes visible state after a successful settings save and treats a thrown request as a handled error", async () => {
    const fixture = buildAdminStoreFixture();
    const refreshed = buildAdminStoreFixture();
    refreshed.settings.globalZaloLabel = "Zalo đã đồng bộ";
    const fetcher = vi.fn(async (url: string) => {
      if (url === "/api/admin/store/items?view=presentation") return new Response(JSON.stringify({ store: refreshed }), { status: 200 });
      return new Response("{}", { status: 200 });
    });
    render(<AdminStorePresentationPage initial={fixture} canManageStore fetcher={fetcher as typeof fetch} />);
    fireEvent.click(screen.getByRole("button", { name: "Lưu liên hệ Zalo chung" }));
    await waitFor(() => expect((screen.getByLabelText("Nhãn Zalo chung") as HTMLInputElement).value).toBe("Zalo đã đồng bộ"));
    cleanup();
    render(<AdminStorePresentationPage initial={fixture} canManageStore fetcher={vi.fn(async () => { throw new Error("offline"); }) as typeof fetch} />);
    fireEvent.click(screen.getByRole("button", { name: "Lưu liên hệ Zalo chung" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Không thể lưu liên hệ Zalo chung"));
  });
});
