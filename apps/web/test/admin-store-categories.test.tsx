// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { AdminStoreCategoriesPage, emptyAdminStoreCategory } from "../components/admin/store/admin-store-categories-page.js";
import { buildAdminStoreFixture } from "./fixtures/admin-store-fixture.js";

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("Admin Store categories", () => {
  it("lists and selects every category field, then resets to the approved empty category", () => {
    const fixture = buildAdminStoreFixture();
    render(<AdminStoreCategoriesPage initial={fixture.categories} canManageStore />);
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${fixture.categories[0]!.name}`) }));
    expect((screen.getByLabelText("Khoá danh mục") as HTMLInputElement).value).toBe(fixture.categories[0]!.key);
    expect((screen.getByLabelText("Loại áp dụng") as HTMLSelectElement).value).toBe("MINI_APP");
    expect((screen.getByLabelText("Đang hoạt động") as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText("Thứ tự") as HTMLInputElement).value).toBe("1");
    fireEvent.click(screen.getByRole("button", { name: "Tạo danh mục mới" }));
    expect(emptyAdminStoreCategory()).toEqual({ id: null, key: "", name: "", description: null, iconKey: "folder", itemType: null, sortOrder: 0, isActive: true });
    expect((screen.getByLabelText("Khoá danh mục") as HTMLInputElement).value).toBe("");
  });

  it("retains entered values on failed POST and reports saved-with-reload after a failed refresh", async () => {
    const fixture = buildAdminStoreFixture();
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") return new Response("{}", { status: 500 });
      throw new Error("refresh failed");
    });
    vi.stubGlobal("fetch", fetcher);
    render(<AdminStoreCategoriesPage initial={fixture.categories} canManageStore />);
    fireEvent.click(screen.getByRole("button", { name: "Tạo danh mục mới" }));
    fireEvent.change(screen.getByLabelText("Khoá danh mục"), { target: { value: "RESOURCE" } });
    fireEvent.change(screen.getByLabelText("Tên danh mục"), { target: { value: "Tài nguyên" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu danh mục" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Không thể lưu danh mục");
    expect((screen.getByLabelText("Khoá danh mục") as HTMLInputElement).value).toBe("RESOURCE");

    fetcher.mockImplementation(async (_url: string, init?: RequestInit) => init?.method === "POST" ? new Response(JSON.stringify({ category: {} }), { status: 201 }) : new Response("{}", { status: 500 }));
    fireEvent.click(screen.getByRole("button", { name: "Lưu danh mục" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Đã lưu danh mục. Hãy tải lại trang để xem dữ liệu mới."));
  });
});
