// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const router = { prefetch: vi.fn() };
vi.mock("next/navigation", () => ({ usePathname: () => "/demo", useRouter: () => router }));
vi.mock("next/image", () => ({ default: ({ priority: _priority, ...props }: React.ImgHTMLAttributes<HTMLImageElement> & { priority?: boolean }) => React.createElement("img", props) }));

import { Sidebar } from "../components/sidebar.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  router.prefetch.mockReset();
  window.history.replaceState(null, "", "/demo");
});

describe("Sidebar demo links", () => {
  it("links each teaching tool to its public demo view", () => {
    render(<QueryClientProvider client={new QueryClient()}><Sidebar demoMode /></QueryClientProvider>);

    for (const [label, href] of [
      // Slide bài giảng không có bản demo: AI Slide Canvas cần tài khoản thật.
      ["Slide bài giảng", "/toolkit/slides"],
      // Đề kiểm tra và phiếu học tập đã gộp thành một mục; mục này mở bản demo
      // đề kiểm tra. Bản demo phiếu học tập vẫn tới được từ hàng nút chọn view
      // của chính trang demo (components/demo-preview.tsx).
      ["Kiểm tra & phiếu học", "/demo?view=quiz"],
      ["Kho học liệu", "/demo?view=materials"],
      ["Cài đặt", "/demo?view=settings"],
    ]) {
      expect(screen.getByRole("link", { name: label }).getAttribute("href")).toBe(href);
    }
  });

  it("no longer shows the two merged tools as separate sidebar links", () => {
    render(<QueryClientProvider client={new QueryClient()}><Sidebar demoMode /></QueryClientProvider>);

    expect(screen.queryByRole("link", { name: "Đề kiểm tra" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Phiếu học tập" })).toBeNull();
  });

  it("warms a lightweight destination on pointer intent", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ items: [] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<QueryClientProvider client={new QueryClient()}><Sidebar /></QueryClientProvider>);

    fireEvent.mouseEnter(screen.getByRole("link", { name: "Kho giáo án" }));

    expect(router.prefetch).toHaveBeenCalledWith("/lessons");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/lesson-plans", { cache: "no-store", signal: expect.any(AbortSignal) }));
  });
});
