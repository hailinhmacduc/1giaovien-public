// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ActivityStats } from "../components/dashboard/activity-stats.js";

const SERIES = ["31/08", "01/09", "02/09", "03/09", "04/09", "05/09", "06/09"].map((label, index) => ({
  date: `2026-09-0${index}T00:00:00.000Z`,
  label,
  count: index === 4 ? 2 : index === 6 ? 1 : 0,
}));

const STATS = {
  days: 7,
  total: 3,
  previousTotal: 1,
  changePercent: 200,
  lifetimeTotal: 9,
  series: SERIES,
  subject: { name: "Ngữ văn", count: 2, percent: 67 },
  grade: { name: "Lớp 6", count: 2, percent: 67 },
};

function renderCard() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}><ActivityStats /></QueryClientProvider>);
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ActivityStats", () => {
  it("shows this teacher's own totals and trends rather than a fixed sample", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify(STATS), { headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    renderCard();

    await waitFor(() => expect(screen.getByText("Ngữ văn · 67%")).toBeTruthy());
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/dashboard/activity?days=7");
    expect(screen.getByText("Lớp 6 · 67%")).toBeTruthy();
    expect(screen.getByText(/↑ 200%/)).toBeTruthy();
    expect(screen.getByLabelText(/7 ngày qua: tổng 3 giáo án/)).toBeTruthy();
  });

  it("reloads the card for the range the teacher picks", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify(STATS), { headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    renderCard();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    fireEvent.change(screen.getByLabelText("Khoảng thời gian thống kê"), { target: { value: "30" } });

    await waitFor(() => expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/dashboard/activity?days=30"));
  });

  it("invites a brand-new teacher to start instead of drawing an invented chart", async () => {
    const empty = { ...STATS, total: 0, previousTotal: 0, changePercent: null, lifetimeTotal: 0, subject: null, grade: null, series: SERIES.map((point) => ({ ...point, count: 0 })) };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(empty), { headers: { "content-type": "application/json" } })));
    renderCard();

    await waitFor(() => expect(screen.getByText("Chưa có hoạt động nào")).toBeTruthy());
    expect(screen.getByRole("link", { name: /Soạn giáo án đầu tiên/ }).getAttribute("href")).toBe("/lessons/new");
  });

  it("says the stats failed instead of showing zeros that look real", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 500 })));
    renderCard();

    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Không tải được thống kê hoạt động"));
  });
});
