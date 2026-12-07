// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HomeroomClassList } from "../components/homeroom/class-list.js";
import { SettingsEditor } from "../components/homeroom/settings-editor.js";
import { queryKeys } from "../lib/client-data/query-keys.js";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }));

beforeEach(() => {
  vi.stubGlobal("React", React);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mount(queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  return render(<QueryClientProvider client={queryClient}><HomeroomClassList /></QueryClientProvider>);
}

const cachedClass = {
  id: "class-1",
  name: "4A1",
  school_year: "2026-2027",
  grade_level: "4",
  education_level: "PRIMARY",
  status: "active" as const,
  room: "12",
  student_count: 35,
};

describe("homeroom class list cache", () => {
  it("keeps cached classes visible while background revalidation is pending", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(queryKeys.homeroomClasses, { items: [cachedClass] });

    mount(queryClient);

    expect(screen.getByText("Lớp 4A1")).toBeTruthy();
    expect(screen.getByText(/35 học sinh/)).toBeTruthy();
  });

  it("renders a retry action after a failed read instead of an empty-class message", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "internal_error" }), { status: 500 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ items: [cachedClass] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    mount();

    expect((await screen.findByRole("alert")).textContent).toContain("Không tải được danh sách lớp");
    expect(screen.queryByText("Chưa có lớp chủ nhiệm nào")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    await waitFor(() => expect(screen.getByText("Lớp 4A1")).toBeTruthy());
  });

  it("invalidates the class list after creating a sample class", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      if (String(input) === "/api/homeroom/sample-class") {
        return Promise.resolve(new Response(JSON.stringify({ id: "class-2" }), { status: 201 }));
      }
      return new Promise<Response>(() => {});
    });
    vi.stubGlobal("fetch", fetchMock);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(queryKeys.homeroomClasses, { items: [cachedClass] });
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    mount(queryClient);
    fireEvent.click(screen.getByRole("button", { name: "Tạo lớp mẫu" }));

    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.homeroomClasses }));
  });

  it("archives a class through the soft-delete endpoint and invalidates the list", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true, permanent: false }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    render(<QueryClientProvider client={queryClient}><SettingsEditor classId="class-1" className="4A1" initialSettings={{}} initialRules={[]} /></QueryClientProvider>);

    fireEvent.click(screen.getByRole("button", { name: "Xóa lớp" }));
    fireEvent.click(screen.getByRole("button", { name: "Lưu trữ lớp" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/homeroom/classes/class-1", { method: "DELETE" }));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.homeroomClasses });
  });
});
