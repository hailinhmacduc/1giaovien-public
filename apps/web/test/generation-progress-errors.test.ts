// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

Object.assign(globalThis, { React });

const mocks = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));

import { GenerationProgress, errorMessageFor, extractGenerationErrorCode } from "../components/generation-progress.js";

function renderProgress(props: React.ComponentProps<typeof GenerationProgress>) {
  return render(React.createElement(QueryClientProvider, { client: new QueryClient() }, React.createElement(GenerationProgress, props)));
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("generation progress error handling", () => {
  it("reads nested billing error codes from the start API envelope", () => {
    expect(extractGenerationErrorCode({ error: { code: "QUOTA_EXHAUSTED", message: "limit" } })).toBe("quota_exhausted");
  });

  it("shows an actionable message for grounded citation failures", () => {
    expect(errorMessageFor("invalid_sgk_citation")).toContain("Nguồn SGK");
  });

  it("makes clear that a transient grounding preflight did not consume quota", () => {
    expect(errorMessageFor("grounding_temporarily_unavailable")).toContain("quota chưa bị trừ");
  });

  it("waits for a backend-confirmed stage before showing an ETA or active motion", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => undefined)));

    renderProgress({ lessonId: "lesson-1" });

    expect(screen.getByText("Đang chờ hệ thống xác nhận")).toBeTruthy();
    expect(screen.queryByText("Dự kiến còn khoảng 4–7 phút")).toBeNull();
    expect(screen.queryByText("Đang thực hiện")).toBeNull();
    expect(Array.from(document.querySelectorAll("span")).some((element) => element.className.includes("progress-shimmer"))).toBe(false);
  });

  it("stops promising the AI is still working once the run has failed", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      status: "failed",
      stage: "failed",
      errorCode: "needs_sgk_source",
    }), { status: 200 })));

    renderProgress({ lessonId: "lesson-1", initialJobId: "run-1" });

    // The hero used to keep its hard-coded blue "AI đang soạn giáo án cho bạn ✨"
    // headline next to a red "Đã dừng" chip, with the reason below the fold.
    await waitFor(() => expect(screen.getByText("Chưa soạn xong giáo án")).toBeTruthy());
    expect(screen.queryByText("AI đang soạn giáo án cho bạn ✨")).toBeNull();
    expect(screen.queryByText(/Quá trình này có thể mất vài phút/)).toBeNull();
    expect(screen.getAllByText("Đã dừng").length).toBeGreaterThan(0);
  });

  it("explains a vanished run instead of offering a retry that cannot work", async () => {
    // RLS hides the run once the lesson is soft-deleted (the read policy needs
    // `deleted_at IS NULL`), so the status endpoint 404s.
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "not_found" }), { status: 404 })));

    renderProgress({ lessonId: "lesson-1", initialJobId: "run-gone" });

    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("giáo án có thể đã bị xoá"));
    expect(screen.queryByRole("button", { name: "Thử lại" })).toBeNull();
    expect(screen.getByText("Về Kho giáo án")).toBeTruthy();
  });

  it("celebrates instead of nagging once the run has completed", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      status: "completed",
      stage: "completed",
    }), { status: 200 })));

    renderProgress({ lessonId: "lesson-1", initialJobId: "run-1" });

    await waitFor(() => expect(screen.getByText("Đã soạn xong giáo án 🎉")).toBeTruthy());
    expect(screen.queryByText("AI đang soạn giáo án cho bạn ✨")).toBeNull();
  });

  it("renders the authoritative estimate in the hero and active card with an accessible active status", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      status: "generating",
      stage: "generating",
      createdAt: new Date(Date.now() - 65_000).toISOString(),
      stageUpdatedAt: new Date(Date.now() - 65_000).toISOString(),
    }), { status: 200 })));

    renderProgress({ lessonId: "lesson-1", initialJobId: "run-1" });

    await waitFor(() => expect(screen.getAllByText("Dự kiến còn khoảng 2–4 phút")).toHaveLength(2));
    expect(screen.getByRole("status").getAttribute("aria-live")).toBe("polite");
    expect(screen.getByText("Đang thực hiện").querySelector(".motion-safe\\:animate-pulse")).not.toBeNull();
    expect(Array.from(document.querySelectorAll("span")).some((element) => element.className.includes("progress-shimmer"))).toBe(true);
  });

  it("keeps the one-second elapsed clock outside the polite live announcement", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      status: "generating",
      stage: "generating",
      createdAt: new Date(Date.now() - 65_000).toISOString(),
      stageUpdatedAt: new Date(Date.now() - 65_000).toISOString(),
    }), { status: 200 })));

    renderProgress({ lessonId: "lesson-1", initialJobId: "run-1" });

    const announcement = await screen.findByRole("status");
    expect(announcement.textContent).toContain("Dự kiến còn khoảng 2–4 phút");
    expect(announcement.textContent).not.toContain("Đã trôi qua");
    expect(announcement.textContent).not.toMatch(/\d+ phút \d+ giây/);
  });

  it("advances from a stable client observation when confirmed server timestamps are malformed or future-dated", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      status: "generating",
      stage: "generating",
      createdAt: "not-a-date",
      stageUpdatedAt: new Date(Date.now() + 10 * 60_000).toISOString(),
    }), { status: 200 })));

    renderProgress({ lessonId: "lesson-1", initialJobId: "run-1" });
    expect(await screen.findByText("0 phút 00 giây")).toBeTruthy();

    await waitFor(() => expect(screen.getByText("0 phút 01 giây")).toBeTruthy(), { timeout: 2_500 });
    expect(screen.getAllByText("Dự kiến còn khoảng 2–4 phút")).toHaveLength(2);
  });

  it("removes active animation when a terminal run is reported", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      status: "failed",
      stage: "failed",
      createdAt: new Date(Date.now() - 65_000).toISOString(),
      stageUpdatedAt: new Date(Date.now() - 65_000).toISOString(),
      errorCode: "internal_error",
    }), { status: 200 })));

    renderProgress({ lessonId: "lesson-1", initialJobId: "run-1" });

    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(Array.from(document.querySelectorAll("span")).some((element) => element.className.includes("progress-shimmer"))).toBe(false);
  });
});
