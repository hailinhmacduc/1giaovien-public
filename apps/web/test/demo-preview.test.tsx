// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DEMO_VIEW_BY_ROUTE } from "../lib/teaching-tools/demo-views.js";
import { DemoPreview } from "../components/demo-preview.js";

const router = { refresh: vi.fn(), replace: vi.fn(), push: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/demo");
});

describe("DemoPreview", () => {
  it("renders each tab's demo heading without fetching", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    render(React.createElement(DemoPreview));

    expect(screen.getByText("Khám phá giáo án và tài liệu")).toBeTruthy();
    for (const view of Object.values(DEMO_VIEW_BY_ROUTE)) {
      fireEvent.click(screen.getByRole("button", { name: view.label }));
      expect(screen.getAllByText(view.heading).length).toBeGreaterThan(0);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps demo actions network-isolated", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    render(React.createElement(DemoPreview));

    fireEvent.click(screen.getAllByRole("button", { name: "Dùng mẫu" })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Đề kiểm tra" }));
    fireEvent.click(screen.getByRole("button", { name: "Xem đáp án" }));
    fireEvent.click(screen.getByRole("button", { name: "Tải DOCX demo" }));
    fireEvent.click(screen.getByRole("button", { name: "Kho học liệu" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Xem demo" })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Cài đặt" }));
    expect(screen.getByRole("link", { name: "Nâng cấp gói" }).getAttribute("href")).toBe("/pricing");
    fireEvent.click(screen.getByRole("button", { name: "Lưu cài đặt" }));

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("restores the requested view on browser history navigation", async () => {
    render(React.createElement(DemoPreview));

    fireEvent.click(screen.getByRole("button", { name: "Đề kiểm tra" }));
    window.history.pushState(null, "", "/demo?view=settings");
    window.dispatchEvent(new PopStateEvent("popstate"));

    await waitFor(() => expect(screen.getByRole("heading", { name: "Cài đặt" })).toBeTruthy());
  });
});
