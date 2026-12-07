// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";

const mocks = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: mocks.replace, refresh: mocks.refresh }) }));

import { AdminStoreItemPage } from "../components/admin/store/admin-store-item-page.js";
import { buildAdminStoreFixture } from "./fixtures/admin-store-fixture.js";

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); mocks.replace.mockReset(); mocks.refresh.mockReset(); });

describe("Admin Store create item page", () => {
  it("offers a direct add-and-publish action while creating", () => {
    const fixture = buildAdminStoreFixture();
    render(<AdminStoreItemPage mode="create" categories={fixture.categories} />);

    expect(screen.getAllByRole("button", { name: "Thêm & xuất bản" })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Lưu nháp" })).toHaveLength(2);
  });

  it("keeps a selected attachment in place when the first upload fails", async () => {
    const fixture = buildAdminStoreFixture();
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/admin/store/items") return new Response(JSON.stringify({ item: { id: fixture.items[0]!.id } }), { status: 201 });
      if (url === "/api/admin/store/uploads") return new Response(JSON.stringify({ error: { code: "STORE_INTERNAL_ERROR" } }), { status: 500 });
      throw new Error(`Unexpected ${url}`);
    }));
    render(<AdminStoreItemPage mode="create" categories={fixture.categories} />);

    fireEvent.change(screen.getByLabelText("Tên sản phẩm"), { target: { value: "Bộ thẻ Toán lớp 3" } });
    fireEvent.change(screen.getByLabelText("Mô tả ngắn"), { target: { value: "Bộ thẻ luyện tập Toán cho học sinh lớp 3." } });
    const attachment = new File(["lesson"], "bo-the-toan.rar", { type: "application/x-rar-compressed" });
    fireEvent.change(screen.getByLabelText("Tệp đính kèm"), { target: { files: [attachment] } });

    fireEvent.click(screen.getAllByRole("button", { name: "Lưu nháp" })[0]!);

    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Tệp vẫn được giữ"));
    expect(screen.getByText("Đã chọn: bo-the-toan.rar")).toBeTruthy();
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "Quay lại" }).getAttribute("href")).toBe("/admin/store");
    expect(screen.getByRole("link", { name: "Hủy" }).getAttribute("href")).toBe("/admin/store");
  });
});

describe("Admin Store edit item page", () => {
  it("shows the saved download attachment after returning to edit", () => {
    const fixture = buildAdminStoreFixture();
    const item = fixture.items[0]!;
    item.assets.push({
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      itemId: item.id,
      versionId: item.versions[0]!.id,
      assetKind: "DOWNLOAD",
      bucket: "store-private-downloads",
      originalFilename: "mini-game.zip",
      mimeType: "application/zip",
      byteSize: 256,
      sha256: "b".repeat(64),
      validationState: "VALID",
      validationReport: { code: "VALID", sourceSha256: "b".repeat(64) },
      publicUrl: null,
    });

    render(<AdminStoreItemPage mode="edit" categories={fixture.categories} item={item} />);

    expect(screen.getByText(/Đã lưu: mini-game\.zip/)).toBeTruthy();
  });

  it("puts the publish action beside the save action when the item is ready", () => {
    const fixture = buildAdminStoreFixture();
    render(<AdminStoreItemPage mode="edit" categories={fixture.categories} item={fixture.items[0]!} />);

    expect(screen.getAllByRole("button", { name: "Lưu & xuất bản" })).toHaveLength(2);
  });

  it("makes publish the visual primary action and keeps draft secondary", () => {
    // Break caught: a dark draft button draws attention away from the action that actually makes a product visible to teachers.
    const fixture = buildAdminStoreFixture();
    render(<AdminStoreItemPage mode="edit" categories={fixture.categories} item={fixture.items[0]!} />);

    expect(screen.getAllByRole("button", { name: "Lưu & xuất bản" })[0]?.className).toContain("bg-brand-600");
    expect(screen.getAllByRole("button", { name: "Lưu nháp" })[0]?.className).toContain("bg-brand-50");
  });

  it("PATCHes existing metadata as a complete snapshot and switches the cover from the image grid", async () => {
    const fixture = buildAdminStoreFixture();
    const item = fixture.items[0]!;
    const secondPicture = { ...item.assets[0]!, id: "55555555-5555-4555-8555-555555555555", assetKind: "GALLERY" as const, validationState: "VALID" as const };
    item.assets.push(secondPicture);
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === `/api/admin/store/items/${item.id}` && init?.method === "PATCH") return new Response(JSON.stringify({ item: { id: item.id } }), { status: 200 });
      if (url === `/api/admin/store/items/${item.id}/images/${secondPicture.id}` && init?.method === "PATCH") return new Response(JSON.stringify({ ok: true }), { status: 200 });
      throw new Error(`Unexpected ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<AdminStoreItemPage mode="edit" categories={fixture.categories} item={item} />);

    fireEvent.click(screen.getAllByRole("button", { name: "Lưu nháp" })[0]!);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(`/api/admin/store/items/${item.id}`, expect.objectContaining({ method: "PATCH", body: expect.stringContaining('"tags":["HTML","Tiểu học"]') })));
    const metadataPayload = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as Record<string, unknown>;
    expect(metadataPayload).toMatchObject({ tags: item.tags, educationLevels: item.educationLevels, primaryPreviewAssetId: item.primaryPreviewAssetId, contact: item.contact });

    fireEvent.click(screen.getByRole("button", { name: /Đặt làm đại diện/u }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(`/api/admin/store/items/${item.id}/images/${secondPicture.id}`, expect.objectContaining({ method: "PATCH" })));
  });

  it("removes a picture through the image route and never through the product route", async () => {
    // Break caught: deleting a picture by PATCHing the product would only unlink the cover and leave the
    // file served in the Store for anyone holding its URL.
    const fixture = buildAdminStoreFixture();
    const item = fixture.items[0]!;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === `/api/admin/store/items/${item.id}/images/${item.assets[0]!.id}` && init?.method === "DELETE") return new Response(JSON.stringify({ ok: true }), { status: 200 });
      throw new Error(`Unexpected ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<AdminStoreItemPage mode="edit" categories={fixture.categories} item={item} />);

    fireEvent.click(screen.getAllByRole("button", { name: "Xoá ảnh" })[0]!);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(`/api/admin/store/items/${item.id}/images/${item.assets[0]!.id}`, expect.objectContaining({ method: "DELETE" })));
    expect(fetchMock.mock.calls.every(([url]) => String(url).includes("/images/"))).toBe(true);
  });

  it("saves the form first and then publishes when the prominent action is used", async () => {
    const fixture = buildAdminStoreFixture();
    const item = fixture.items[0]!;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === `/api/admin/store/items/${item.id}` && init?.method === "PATCH") return new Response(JSON.stringify({ item: { id: item.id } }), { status: 200 });
      if (url === `/api/admin/store/items/${item.id}/publish` && init?.method === "POST") return new Response(JSON.stringify({ item: { id: item.id, lifecycleState: "PUBLISHED" } }), { status: 200 });
      throw new Error(`Unexpected ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<AdminStoreItemPage mode="edit" categories={fixture.categories} item={item} />);

    fireEvent.click(screen.getAllByRole("button", { name: "Lưu & xuất bản" })[0]!);

    await waitFor(() => expect(fetchMock).toHaveBeenNthCalledWith(1, `/api/admin/store/items/${item.id}`, expect.objectContaining({ method: "PATCH" })));
    await waitFor(() => expect(fetchMock).toHaveBeenNthCalledWith(2, `/api/admin/store/items/${item.id}/publish`, expect.objectContaining({ method: "POST", body: JSON.stringify({ versionId: item.versions[0]!.id }) })));
    expect(screen.getByRole("status").textContent).toContain("Đã xuất bản");
  });

  it("shows an in-progress publishing state while the product is being saved", async () => {
    const fixture = buildAdminStoreFixture();
    const item = fixture.items[0]!;
    let resolveSave: (response: Response) => void = () => { throw new Error("Save request was not started"); };
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (url === `/api/admin/store/items/${item.id}` && init?.method === "PATCH") {
        return new Promise<Response>((resolve) => { resolveSave = resolve; });
      }
      if (url === `/api/admin/store/items/${item.id}/publish` && init?.method === "POST") return Promise.resolve(new Response(JSON.stringify({ item: { id: item.id } }), { status: 200 }));
      throw new Error(`Unexpected ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<AdminStoreItemPage mode="edit" categories={fixture.categories} item={item} />);

    fireEvent.click(screen.getAllByRole("button", { name: "Lưu & xuất bản" })[0]!);

    expect((await screen.findByRole("status")).textContent).toContain("Đang lưu & xuất bản");
    resolveSave(new Response(JSON.stringify({ item: { id: item.id } }), { status: 200 }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Đã xuất bản"));
  });

  it("does not expose the legacy product-version lifecycle in the edit form", () => {
    const fixture = buildAdminStoreFixture();
    render(<AdminStoreItemPage mode="edit" categories={fixture.categories} item={fixture.items[0]!} />);

    expect(screen.queryByText("Vòng đời sản phẩm")).toBeNull();
    expect(screen.queryByText("Lịch sử phiên bản")).toBeNull();
    expect(screen.queryByText("Tùy chọn kỹ thuật")).toBeNull();
  });
});
