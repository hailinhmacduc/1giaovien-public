// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { AdminTrafficPage } from "../components/admin/admin-traffic-page.js";
import type { AdminLiveAnalytics } from "../lib/admin/admin-live-types.js";
import { useAdminSummaryRange } from "../components/admin/use-admin-summary-range.js";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("fences an old response synchronously before refresh effect cleanup, then accepts the fresh snapshot", async () => {
  const initial = { traffic: { totals: { today: { users: 1, sessions: 10 } } } } as AdminLiveAnalytics;
  const stale = { traffic: { totals: { "7d": { users: 2, sessions: 20 } } } } as AdminLiveAnalytics;
  const fresh = { traffic: { totals: { "7d": { users: 3, sessions: 30 } } } } as AdminLiveAnalytics;
  let finishOld!: (response: Response) => void;
  let finishFresh!: (response: Response) => void;
  let oldSignal: AbortSignal | undefined;
  vi.spyOn(globalThis, "fetch")
    .mockImplementationOnce((_url, options) => {
      oldSignal = options?.signal as AbortSignal;
      return new Promise(resolve => { finishOld = resolve; });
    })
    .mockImplementationOnce(() => new Promise(resolve => { finishFresh = resolve; }));
  const { result } = renderHook(() => useAdminSummaryRange("overview", initial, true));
  act(() => result.current.setRange("7d"));
  await act(async () => {
    result.current.retry();
    // Inside the same batched update: no effect cleanup has run yet.
    expect(oldSignal?.aborted).toBe(true);
    finishOld(new Response(JSON.stringify(stale), { status: 200 }));
  });
  expect(result.current.data).toEqual(initial);
  expect(result.current.range).toBe("today");
  expect(result.current.loading).toBe(true);
  await act(async () => { finishFresh(new Response(JSON.stringify(fresh), { status: 200 })); });
  expect(result.current.data).toEqual(fresh);
  expect(result.current.range).toBe("7d");
  expect(result.current.loading).toBe(false);
});

it("keeps the committed traffic range visible until the requested range succeeds and permits failure retry", async () => {
  const initial = { generatedAt: "2026-08-28T04:00:00Z", traffic: { points: { today: [], "7d": [], "30d": [], quarter: [] }, sources: { today: [], "7d": [], "30d": [], quarter: [] }, totals: { today: { users: 2, sessions: 125 } }, devices: [], averageSessionSeconds: null } } as unknown as AdminLiveAnalytics;
  const fetcher = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("{}", { status: 500 })).mockResolvedValueOnce(new Response(JSON.stringify({ ...initial, traffic: { ...initial.traffic, totals: { "7d": { users: 3, sessions: 987 } } } }), { status: 200 }));
  render(<AdminTrafficPage initial={initial} />);
  expect(screen.getByText("125")).toBeTruthy();
  fireEvent.change(screen.getByRole("combobox", { name: "Khoảng thời gian traffic" }), { target: { value: "7d" } });
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(screen.getByText("125")).toBeTruthy();
  expect(String(fetcher.mock.calls[0]?.[0])).toBe("/api/admin/summary?surface=traffic&range=7d");
  fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
  await waitFor(() => expect(screen.getByText("987")).toBeTruthy());
  fetcher.mockResolvedValueOnce(new Response(JSON.stringify(initial), { status: 200 }));
  fireEvent.change(screen.getByRole("combobox", { name: "Khoảng thời gian traffic" }), { target: { value: "today" } });
  await waitFor(() => expect(screen.getByText("125")).toBeTruthy());
});
