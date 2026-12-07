// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

let pathname = "/dashboard";
let searchParams = new URLSearchParams();
const router = { prefetch: vi.fn() };

vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useSearchParams: () => searchParams,
  useRouter: () => router,
}));
vi.mock("next/image", () => ({
  default: ({ priority: _priority, ...props }: React.ImgHTMLAttributes<HTMLImageElement> & { priority?: boolean }) => <img {...props} />,
}));

import { NavigationProgress } from "../components/navigation-progress.js";
import { Sidebar } from "../components/sidebar.js";

const preventDocumentNavigation = (event: MouseEvent) => event.preventDefault();

beforeEach(() => window.addEventListener("click", preventDocumentNavigation));

afterEach(() => {
  window.removeEventListener("click", preventDocumentNavigation);
  cleanup();
  pathname = "/dashboard";
  searchParams = new URLSearchParams();
  router.prefetch.mockReset();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function navigationSurface() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={queryClient}>
      <NavigationProgress />
      <Sidebar />
    </QueryClientProvider>
  );
}

describe("truthful navigation intent", () => {
  it("acknowledges a primary click before the URL commits without changing the canonical active item", () => {
    const view = render(navigationSurface());
    const dashboard = screen.getByRole("link", { name: "Tổng quan" });
    const lessons = screen.getByRole("link", { name: "Kho giáo án" });

    fireEvent.click(lessons);

    expect(lessons.getAttribute("aria-busy")).toBe("true");
    expect(screen.getByRole("progressbar", { name: "Đang chuyển trang" })).toBeTruthy();
    expect(dashboard.getAttribute("aria-current")).toBe("page");
    expect(lessons.getAttribute("aria-current")).toBeNull();

    pathname = "/lessons";
    view.rerender(navigationSurface());
    expect(screen.getByRole("link", { name: "Kho giáo án" }).getAttribute("aria-busy")).toBeNull();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.getByRole("link", { name: "Kho giáo án" }).getAttribute("aria-current")).toBe("page");
  });

  /**
   * Trang đích phải lấy dữ liệu từ máy chủ nên không thể mở tức thì; thứ CÓ THỂ
   * tức thì là phản hồi. Trước đây cú bấm chỉ đặt `aria-busy` — đúng cho trình
   * đọc màn hình nhưng KHÔNG đổi gì nhìn thấy được, nên suốt khoảng chờ mục vừa
   * bấm trông y như chưa bấm, và cảm giác là "máy không nhận".
   *
   * `data-nav-pending` là móc để CSS tô sáng mục đó ngay (globals.css). jsdom
   * không chạy Tailwind nên không đo được màu; thứ kiểm được — và cũng là thứ
   * dễ mất lặng lẽ khi ai đó sửa lại component — là bản thân cái móc.
   */
  it("đánh dấu mục vừa bấm để CSS tô sáng ngay, rồi gỡ khi trang đã tới", () => {
    const view = render(navigationSurface());
    const lessons = screen.getByRole("link", { name: "Kho giáo án" });

    expect(lessons.getAttribute("data-nav-pending")).toBeNull();
    fireEvent.click(lessons);
    expect(lessons.getAttribute("data-nav-pending")).toBe("true");

    // Chỉ đúng mục được bấm, không phải mọi mục.
    expect(screen.getByRole("link", { name: "Tổng quan" }).getAttribute("data-nav-pending")).toBeNull();

    pathname = "/lessons";
    view.rerender(navigationSurface());
    expect(screen.getByRole("link", { name: "Kho giáo án" }).getAttribute("data-nav-pending")).toBeNull();
  });

  it.each([
    ["Ctrl", { ctrlKey: true }],
    ["Meta", { metaKey: true }],
    ["middle", { button: 1 }],
  ])("keeps a %s-click under default browser control", (_label, init) => {
    render(navigationSurface());
    const lessons = screen.getByRole("link", { name: "Kho giáo án" });

    fireEvent.click(lessons, init);

    expect(lessons.getAttribute("aria-busy")).toBeNull();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("does not let a late A completion clear a newer B intent", () => {
    const view = render(navigationSurface());
    fireEvent.click(screen.getByRole("link", { name: "Kho giáo án" }));
    fireEvent.click(screen.getByRole("link", { name: "Kho học liệu" }));

    expect(screen.getByRole("link", { name: "Kho giáo án" }).getAttribute("aria-busy")).toBeNull();
    expect(screen.getByRole("link", { name: "Kho học liệu" }).getAttribute("aria-busy")).toBe("true");

    pathname = "/lessons";
    view.rerender(navigationSurface());
    expect(screen.getByRole("link", { name: "Kho học liệu" }).getAttribute("aria-busy")).toBe("true");
    expect(screen.getByRole("progressbar")).toBeTruthy();

    pathname = "/materials";
    view.rerender(navigationSurface());
    expect(screen.getByRole("link", { name: "Kho học liệu" }).getAttribute("aria-busy")).toBeNull();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("bounds a navigation cue when a route never commits", () => {
    vi.useFakeTimers();
    render(navigationSurface());
    const lessons = screen.getByRole("link", { name: "Kho giáo án" });
    fireEvent.click(lessons);
    expect(lessons.getAttribute("aria-busy")).toBe("true");

    act(() => vi.advanceTimersByTime(30_000));

    expect(lessons.getAttribute("aria-busy")).toBeNull();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("uses reduced-motion-safe progress animation", () => {
    render(navigationSurface());
    fireEvent.click(screen.getByRole("link", { name: "Kho giáo án" }));

    const indicator = screen.getByRole("progressbar", { name: "Đang chuyển trang" });
    expect(indicator.firstElementChild?.className).toContain("motion-safe:animate-pulse");
    expect(indicator.firstElementChild?.className).not.toMatch(/(?:^|\s)animate-pulse(?:\s|$)/);
  });

  it("lets a failed pointer warm retry through the query cache boundary", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response("{}", { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ items: [] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(navigationSurface());
    const lessons = screen.getByRole("link", { name: "Kho giáo án" });

    fireEvent.mouseEnter(lessons);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    fireEvent.focus(lessons);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });
});
