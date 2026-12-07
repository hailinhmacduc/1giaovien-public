// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { queryKeys } from "../lib/client-data/query-keys.js";
import { warmAppRoute } from "../lib/client-data/navigation-warmup.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("warmAppRoute", () => {
  it("drops excess route-code intents without a queue and admits a new intent after the window", async () => {
    vi.useFakeTimers();
    const router = { prefetch: vi.fn() };
    const queryClient = new QueryClient();
    for (const href of ["/lessons/new", "/materials/new", "/settings/security"]) warmAppRoute({ href, router, queryClient });
    expect(router.prefetch.mock.calls).toEqual([["/lessons/new"], ["/materials/new"]]);
    await vi.advanceTimersByTimeAsync(1_001);
    expect(router.prefetch).toHaveBeenCalledTimes(2);
    warmAppRoute({ href: "/settings/security", router, queryClient });
    expect(router.prefetch.mock.calls[2]).toEqual(["/settings/security"]);
  });

  it("caps rapid distinct speculative data and router intents while foreground queries bypass admission", async () => {
    const fetchMock = vi.fn(() => new Promise<Response>(() => {}));
    vi.stubGlobal("fetch", fetchMock);
    const router = { prefetch: vi.fn() };
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    for (const href of ["/dashboard", "/lessons", "/materials", "/settings", "/templates", "/so-chu-nhiem"]) {
      warmAppRoute({ href, router, queryClient });
    }
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(router.prefetch).toHaveBeenCalledTimes(2);
    await expect(queryClient.fetchQuery({ queryKey: queryKeys.materials, queryFn: async () => ({ foreground: true }) })).resolves.toEqual({ foreground: true });
    queryClient.clear();
  });

  it("coalesces same-route code intents and aborts admitted data when identity cache is cleared", async () => {
    const signals: AbortSignal[] = [];
    vi.stubGlobal("fetch", vi.fn((_input: unknown, init: RequestInit) => {
      signals.push(init.signal as AbortSignal);
      return new Promise<Response>(() => {});
    }));
    const router = { prefetch: vi.fn() };
    const queryClient = new QueryClient();
    warmAppRoute({ href: "/lessons", router, queryClient });
    warmAppRoute({ href: "/lessons", router, queryClient });
    expect(router.prefetch).toHaveBeenCalledTimes(1);
    expect(signals).toHaveLength(1);
    queryClient.clear();
    expect(signals[0]?.aborted).toBe(true);
  });

  it("preloads the route and its lightweight dashboard data", async () => {
    const router = { prefetch: vi.fn() };
    const queryClient = new QueryClient();
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ totalLessons: 7 }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    warmAppRoute({ href: "/dashboard", router, queryClient });

    expect(router.prefetch).toHaveBeenCalledWith("/dashboard");
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/dashboard", { cache: "no-store", signal: expect.any(AbortSignal) }));
    await vi.waitFor(() => expect(queryClient.getQueryData(queryKeys.dashboard)).toEqual({ totalLessons: 7 }));
  });

  it("does not warm database data for the lesson creation flow", () => {
    const router = { prefetch: vi.fn() };
    const queryClient = new QueryClient();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    warmAppRoute({ href: "/lessons/new", router, queryClient });

    expect(router.prefetch).toHaveBeenCalledWith("/lessons/new");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["/templates", "/api/lesson-templates?tab=POPULAR&sort=POPULAR&limit=24", queryKeys.lessonTemplates({ tab: "POPULAR", sort: "POPULAR", limit: 24 })],
    ["/toolkit/quizzes", "/api/toolkit/lessons?page=1&limit=24", queryKeys.toolkitLessons({ page: 1, limit: 24 })],
    ["/so-chu-nhiem", "/api/homeroom/classes", queryKeys.homeroomClasses],
  ])("warms safe teacher list data for %s", async (href, endpoint, queryKey) => {
    const router = { prefetch: vi.fn() };
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ items: [] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    warmAppRoute({ href, router, queryClient });

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith(endpoint, { cache: "no-store", signal: expect.any(AbortSignal) }));
    await vi.waitFor(() => expect(queryClient.getQueryData(queryKey)).toEqual({ items: [] }));
    expect(queryClient.getQueryCache().find({ queryKey })?.meta).toMatchObject({ persist: false });
  });

  it("deduplicates concurrent data warmups", async () => {
    let resolveFetch!: (response: Response) => void;
    const fetchMock = vi.fn(() => new Promise<Response>((resolve) => { resolveFetch = resolve; }));
    vi.stubGlobal("fetch", fetchMock);
    const router = { prefetch: vi.fn() };
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    warmAppRoute({ href: "/lessons", router, queryClient });
    warmAppRoute({ href: "/lessons", router, queryClient });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    resolveFetch(new Response(JSON.stringify({ items: [] }), { status: 200 }));
    await vi.waitFor(() => expect(queryClient.getQueryData(queryKeys.lessons)).toEqual({ items: [] }));
  });

  it("retries a failed warmup instead of poisoning the route cache", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response("{}", { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ items: [{ id: "lesson-1" }] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const router = { prefetch: vi.fn() };
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    warmAppRoute({ href: "/lessons", router, queryClient });
    await vi.waitFor(() => expect(queryClient.getQueryState(queryKeys.lessons)?.status).toBe("error"));
    warmAppRoute({ href: "/lessons", router, queryClient });

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(queryClient.getQueryData(queryKeys.lessons)).toEqual({ items: [{ id: "lesson-1" }] }));
  });

  it("reuses fresh data and warms it again after the bounded stale window", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-06T00:00:00.000Z"));
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ items: [] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const router = { prefetch: vi.fn() };
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    warmAppRoute({ href: "/lessons", router, queryClient });
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    warmAppRoute({ href: "/lessons", router, queryClient });
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(30_001);
    warmAppRoute({ href: "/lessons", router, queryClient });
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
