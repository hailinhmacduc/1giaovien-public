// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ClassFunctions } from "../components/homeroom/class-functions.js";
import { NavigationProgress } from "../components/navigation-progress.js";

let pathname = "/so-chu-nhiem/class-1/hoc-sinh";
const router = { prefetch: vi.fn() };
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => router,
}));

const preventDocumentNavigation = (event: MouseEvent) => event.preventDefault();

beforeEach(() => {
  pathname = "/so-chu-nhiem/class-1/hoc-sinh";
  vi.stubGlobal("React", React);
  window.addEventListener("click", preventDocumentNavigation);
});

afterEach(() => {
  window.removeEventListener("click", preventDocumentNavigation);
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  router.prefetch.mockReset();
});

function renderFunctions() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <NavigationProgress />
      <ClassFunctions classId="class-1" />
    </QueryClientProvider>,
  );
}

describe("khối chức năng của lớp", () => {
  it("bày hết mọi chức năng cùng lúc, kể cả những mục trước đây khuất ngoài mép", () => {
    renderFunctions();

    // Đây chính là lý do bỏ hàng tab cuộn ngang: ba mục cuối nằm ngoài màn hình
    // nên giáo viên phải biết là kéo được mới tìm thấy.
    for (const label of ["Tổng quan", "Điểm danh", "Học sinh", "Thu quỹ", "Báo cáo", "Trò chơi", "Cài đặt"]) {
      expect(screen.getByRole("link", { name: new RegExp(label) })).toBeTruthy();
    }
    expect(screen.getAllByRole("link")).toHaveLength(17);
  });

  it("khối có nhãn “Chức năng” để GVCN biết đây là chỗ bấm", () => {
    renderFunctions();
    expect(screen.getByRole("heading", { name: "Chức năng" })).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Chức năng" })).toBeTruthy();
  });

  it('không còn "Bài tập & Chấm bài"', () => {
    renderFunctions();
    expect(screen.queryByRole("link", { name: /Chấm bài/ })).toBeNull();
    expect(screen.getAllByRole("link").some((l) => l.getAttribute("href")?.includes("/cham-bai"))).toBe(false);
  });

  it("đánh dấu rõ chức năng đang mở", () => {
    pathname = "/so-chu-nhiem/class-1/xep-loai";
    renderFunctions();

    const current = screen.getByRole("link", { name: /Xếp loại/ });
    expect(current.getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: /Báo cáo/ }).getAttribute("aria-current")).toBeNull();
  });

  it("trang con /in vẫn sáng nút Báo cáo thay vì không sáng nút nào", () => {
    pathname = "/so-chu-nhiem/class-1/in";
    renderFunctions();

    expect(screen.getByRole("link", { name: /Báo cáo/ }).getAttribute("aria-current")).toBe("page");
    expect(screen.getAllByRole("link").filter((l) => l.getAttribute("aria-current") === "page")).toHaveLength(1);
  });

  it("chỉ một nút được đánh dấu, kể cả khi slug này là tiền tố của slug kia", () => {
    // "phu-huynh" là hậu tố chuỗi của "hop-phu-huynh"; so khớp theo đoạn đường
    // dẫn chứ không theo startsWith để không sáng hai nút.
    pathname = "/so-chu-nhiem/class-1/hop-phu-huynh";
    renderFunctions();

    const marked = screen.getAllByRole("link").filter((l) => l.getAttribute("aria-current") === "page");
    expect(marked).toHaveLength(1);
    expect(marked[0]!.textContent).toContain("Họp phụ huynh");
  });

  it("nút vừa bấm phản hồi ngay mà không chiếm mất dấu chức năng đang mở", () => {
    const view = renderFunctions();
    const current = screen.getByRole("link", { name: /Học sinh/ });
    const destination = screen.getByRole("link", { name: /Điểm danh/ });

    fireEvent.click(destination);

    expect(destination.getAttribute("aria-busy")).toBe("true");
    expect(destination.getAttribute("data-nav-pending")).toBe("true");
    expect(destination.getAttribute("aria-current")).toBeNull();
    expect(current.getAttribute("aria-current")).toBe("page");

    pathname = "/so-chu-nhiem/class-1/diem-danh";
    view.rerender(
      <QueryClientProvider client={new QueryClient()}>
        <NavigationProgress />
        <ClassFunctions classId="class-1" />
      </QueryClientProvider>,
    );
    const arrived = screen.getByRole("link", { name: /Điểm danh/ });
    expect(arrived.getAttribute("aria-current")).toBe("page");
    expect(arrived.getAttribute("aria-busy")).toBeNull();
  });

  it("không nhận cú bấm mở tab mới", () => {
    renderFunctions();
    const destination = screen.getByRole("link", { name: /Điểm danh/ });

    fireEvent.click(destination, { ctrlKey: true });

    expect(destination.getAttribute("aria-busy")).toBeNull();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });
});
