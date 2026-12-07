// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LessonLibrary } from "../components/lessons/lesson-library.js";
import { queryKeys } from "../lib/client-data/query-keys.js";

const lessons = [
  { id: "lesson-1", title: "Bài một", status: "ready", updatedAt: "2026-08-16T00:00:00.000Z" },
  { id: "lesson-2", title: "Bài hai", status: "draft", updatedAt: "2026-08-15T00:00:00.000Z" },
];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderLibrary(queryClient = new QueryClient()) {
  const view = render(<QueryClientProvider client={queryClient}><LessonLibrary lessons={lessons} /></QueryClientProvider>);
  return { queryClient, ...view };
}

describe("LessonLibrary", () => {
  it("renders the named eye link for a lesson", () => {
    renderLibrary();

    expect(screen.getByRole("link", { name: "Xem giáo án: Bài một" }).getAttribute("href")).toBe("/lessons/lesson-1");
  });

  it("opens the lesson from its title — teachers reach for the name, not the icon", () => {
    renderLibrary();

    expect(screen.getByRole("link", { name: "Bài một" }).getAttribute("href")).toBe("/lessons/lesson-1");
    expect(screen.getByRole("link", { name: "Bài hai" }).getAttribute("href")).toBe("/lessons/lesson-2");
  });

  it("opens the named delete confirmation dialog and cancellation does not request deletion", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    renderLibrary();

    fireEvent.click(screen.getByRole("button", { name: "Xóa giáo án: Bài một" }));
    expect(screen.getByRole("dialog", { name: "Xác nhận xóa giáo án" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Hủy" }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByText("Bài một")).toBeTruthy();
  });

  it("removes only the confirmed lesson after a 204 response", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    const { queryClient } = renderLibrary();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    fireEvent.click(screen.getByRole("button", { name: "Xóa giáo án: Bài một" }));
    fireEvent.click(screen.getByRole("button", { name: "Xóa giáo án" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/lesson-plans/lesson-1", { method: "DELETE" }));
    await waitFor(() => expect(screen.queryByText("Bài một")).toBeNull());
    expect(screen.getByText("Bài hai")).toBeTruthy();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.toolkitLessonsRoot });
  });

  it.each([
    ["a 404 response", () => Promise.resolve(new Response(null, { status: 404 }))],
    ["a rejected request", () => Promise.reject(new Error("offline"))],
  ])("keeps the lesson and alerts after %s", async (_scenario, request) => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(request));
    renderLibrary();

    fireEvent.click(screen.getByRole("button", { name: "Xóa giáo án: Bài một" }));
    fireEvent.click(screen.getByRole("button", { name: "Xóa giáo án" }));

    expect((await screen.findByRole("alert")).textContent).toContain("Không thể xóa giáo án. Vui lòng thử lại.");
    expect(screen.getByText("Bài một")).toBeTruthy();
  });

  it("disables the matching delete action while deletion is pending", () => {
    let resolveDelete: ((response: Response) => void) | undefined;
    vi.stubGlobal("fetch", vi.fn().mockImplementation(() => new Promise<Response>((resolve) => { resolveDelete = resolve; })));
    renderLibrary();

    fireEvent.click(screen.getByRole("button", { name: "Xóa giáo án: Bài một" }));
    fireEvent.click(screen.getByRole("button", { name: "Xóa giáo án" }));

    expect((screen.getByRole("button", { name: "Xóa giáo án: Bài một" }) as HTMLButtonElement).disabled).toBe(true);
    resolveDelete?.(new Response(null, { status: 204 }));
  });
});
