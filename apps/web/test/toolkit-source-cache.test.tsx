// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToolkitSourceBoundary } from "../components/toolkit/toolkit-source-boundary.js";
import { queryKeys } from "../lib/client-data/query-keys.js";

vi.mock("../components/toolkit/derivative-page.js", () => ({
  DerivativePage: ({ lessons }: { lessons: Array<{ title: string }> }) => <p>Quiz: {lessons.map((lesson) => lesson.title).join(", ")}</p>,
}));
vi.mock("../components/toolkit/ai-slides/ai-slide-studio.js", () => ({ AiSlideStudio: () => null }));
vi.mock("../components/toolkit/worksheet-studio.js", () => ({ WorksheetStudio: () => null }));

beforeEach(() => {
  vi.stubGlobal("React", React);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mount(queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  return render(<QueryClientProvider client={queryClient}><ToolkitSourceBoundary kind="quiz" /></QueryClientProvider>);
}

describe("toolkit source list", () => {
  // The search box duplicated the source selector each studio already has, and
  // its results landed in a dropdown far below it — pressing "Tìm kiếm" changed
  // nothing where the teacher was looking. It is gone; the list loads in full.
  it("shows no source search box above the page", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(
      JSON.stringify({ lessons: [{ id: "lesson-1", title: "Phép cộng", current_version_id: "version-1" }], page: 1, limit: 50, hasMore: false }),
      { status: 200 },
    )));
    mount();

    await waitFor(() => expect(screen.getByText(/Quiz:/)).toBeTruthy());
    expect(screen.queryByRole("textbox", { name: "Tìm giáo án nguồn" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Tìm kiếm" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Trang sau" })).toBeNull();
  });

  // Removing the search would strand any lesson plan past the first page, so
  // the boundary follows pages until the server says there are no more.
  it("keeps loading pages so every lesson plan reaches the selector", async () => {
    const pages = [
      { lessons: [{ id: "lesson-1", title: "Bài một", current_version_id: "version-1" }], page: 1, limit: 50, hasMore: true },
      { lessons: [{ id: "lesson-2", title: "Bài hai", current_version_id: "version-2" }], page: 2, limit: 50, hasMore: false },
    ];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const page = Number(new URL(String(input), "http://localhost").searchParams.get("page") ?? "1");
      return new Response(JSON.stringify(pages[page - 1] ?? pages[1]), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    mount();

    await waitFor(() => expect(screen.getByText("Quiz: Bài một, Bài hai")).toBeTruthy());
  });
});

describe("toolkit first paint", () => {
  // Entering a toolkit feature used to show a blank page holding one line,
  // "Đang tải giáo án nguồn…", until the source fetch resolved. The studio can
  // render without sources — it takes `sourceLoading` and says so inline — so it
  // is mounted straight away instead.
  it("renders the studio before the source list arrives", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    mount();

    expect(screen.getByText(/Quiz:/)).toBeTruthy();
    expect(screen.queryByText(/Đang tải giáo án nguồn/)).toBeNull();
  });
});

describe("toolkit source memory cache", () => {
  it("shows a cached source page while revalidating", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(queryKeys.toolkitLessons({ page: 1, limit: 50 }), {
      lessons: [{ id: "lesson-1", title: "Phép cộng", current_version_id: "version-1" }],
      page: 1,
      limit: 50,
      hasMore: false,
    });

    mount(queryClient);

    expect(screen.getByText("Quiz: Phép cộng")).toBeTruthy();
  });

  it("offers retry after a failed source read instead of rendering a demo", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "internal_error" }), { status: 500 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ lessons: [{ id: "lesson-2", title: "Hình học", current_version_id: "version-2" }], page: 1, limit: 24, hasMore: false }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    mount();

    expect((await screen.findByRole("alert")).textContent).toContain("Không tải được giáo án nguồn");
    expect(screen.queryByText(/^Quiz:/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    await waitFor(() => expect(screen.getByText("Quiz: Hình học")).toBeTruthy());
  });
});
