// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React, { useEffect } from "react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, dehydrate, useQuery, useQueryClient } from "@tanstack/react-query";
import { AppQueryProvider, shouldPersistQuery } from "../components/query-provider.js";
import { queryKeys } from "../lib/client-data/query-keys.js";
import { warmAppRoute } from "../lib/client-data/navigation-warmup.js";

const authMocks = vi.hoisted(() => ({
  callback: undefined as undefined | ((event: string, session: { user: { id: string } } | null) => void),
  unsubscribe: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("../lib/supabase/client.js", () => ({
  createBrowserSupabase: () => ({
    auth: {
      onAuthStateChange: (callback: typeof authMocks.callback) => {
        authMocks.callback = callback;
        return { data: { subscription: { unsubscribe: authMocks.unsubscribe } } };
      },
    },
  }),
}));
vi.mock("next/navigation", () => {
  const router = { replace: authMocks.replace, refresh: authMocks.refresh };
  return { useRouter: () => router };
});

afterEach(cleanup);

// This test env's built-in localStorage throws (node 22 experimental storage clashing
// with jsdom), which the provider intentionally swallows. Install a working in-memory
// Storage so the persistence round-trip is actually exercised.
function installMemoryLocalStorage() {
  const map = new Map<string, string>();
  const storage: Storage = {
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => void map.set(k, String(v)),
    removeItem: (k) => void map.delete(k),
    clear: () => map.clear(),
    key: (i) => Array.from(map.keys())[i] ?? null,
    get length() {
      return map.size;
    },
  } as Storage;
  Object.defineProperty(window, "localStorage", { value: storage, configurable: true });
}

function CacheProbe({ value }: { value: string }) {
  const queryClient = useQueryClient();
  useEffect(() => {
    queryClient.setQueryData(queryKeys.dashboard, value);
  }, [queryClient, value]);
  return <output data-testid="cache-value">{String(queryClient.getQueryData(queryKeys.dashboard) ?? "empty")}</output>;
}

function QueryDefaultsProbe() {
  const queryClient = useQueryClient();
  const defaults = queryClient.getDefaultOptions().queries;
  return <output data-testid="query-defaults">{JSON.stringify(defaults)}</output>;
}

let capturedClient: ReturnType<typeof useQueryClient> | undefined;

function QueryClientCapture() {
  capturedClient = useQueryClient();
  return null;
}

function CacheReader() {
  const queryClient = useQueryClient();
  return <output data-testid="private-cache-value">{String(queryClient.getQueryData(["private-teacher-data"]) ?? "empty")}</output>;
}

function PendingPrivateQuery({ promise }: { promise: Promise<string> }) {
  useQuery({ queryKey: ["private-pending"], queryFn: () => promise, meta: { persist: false } });
  return null;
}

const PERSIST_KEY = "sd-rq-cache-v1";

// Write a valid PersistQueryClient snapshot to localStorage the way the app would have,
// so we can assert the restore path (what spares the user a blank screen on revisit).
function seedPersistedCache(userId: string, dashboardValue: string) {
  const seedClient = new QueryClient();
  seedClient.setQueryData(queryKeys.dashboard, dashboardValue);
  const snapshot = {
    buster: userId,
    timestamp: Date.now(),
    clientState: dehydrate(seedClient),
  };
  window.localStorage.setItem(PERSIST_KEY, JSON.stringify(snapshot));
}

describe("AppQueryProvider", () => {
  beforeEach(() => {
    installMemoryLocalStorage();
    authMocks.callback = undefined;
    authMocks.unsubscribe.mockReset();
    authMocks.replace.mockReset();
    authMocks.refresh.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    try {
      window.localStorage.clear();
    } catch {
      // ignore
    }
  });

  it("aborts active warmups, drops overflow and refuses stale intents after logout", async () => {
    const signals: AbortSignal[] = [];
    const fetchMock = vi.fn((_url: unknown, init: RequestInit) => {
      signals.push(init.signal as AbortSignal);
      return new Promise<Response>(() => {});
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<AppQueryProvider userId="teacher-a"><QueryClientCapture /></AppQueryProvider>);
    await waitFor(() => expect(authMocks.callback).toBeTypeOf("function"));
    const oldClient = capturedClient!;
    const router = { prefetch: vi.fn() };
    for (const href of ["/lessons", "/dashboard", "/materials"]) warmAppRoute({ href, router, queryClient: oldClient });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    act(() => authMocks.callback?.("SIGNED_OUT", null));
    expect(signals.every((signal) => signal.aborted)).toBe(true);
    await act(async () => { await Promise.resolve(); });
    warmAppRoute({ href: "/materials", router, queryClient: oldClient });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(router.prefetch).toHaveBeenCalledTimes(2);
  });

  it("accepts warmups after StrictMode effect replay and aborts them on identity replacement", async () => {
    const signals: AbortSignal[] = [];
    vi.stubGlobal("fetch", vi.fn((_url: unknown, init: RequestInit) => {
      signals.push(init.signal as AbortSignal);
      return new Promise<Response>(() => {});
    }));
    const view = render(<React.StrictMode><AppQueryProvider userId="teacher-a"><QueryClientCapture /></AppQueryProvider></React.StrictMode>);
    await waitFor(() => expect(authMocks.callback).toBeTypeOf("function"));
    const router = { prefetch: vi.fn() };
    warmAppRoute({ href: "/lessons", router, queryClient: capturedClient! });
    expect(signals).toHaveLength(1);
    view.rerender(<AppQueryProvider userId="teacher-b"><QueryClientCapture /></AppQueryProvider>);
    expect(signals[0]?.aborted).toBe(true);
  });

  it("uses navigation-friendly query defaults", () => {
    render(<AppQueryProvider userId="teacher-a"><QueryDefaultsProbe /></AppQueryProvider>);

    const defaults = JSON.parse(screen.getByTestId("query-defaults").textContent ?? "{}");
    expect(defaults.staleTime).toBe(90_000);
    expect(defaults.gcTime).toBe(15 * 60_000);
    expect(defaults.refetchOnWindowFocus).toBe(false);
  });

  it("clears private cached data when the authenticated account changes", async () => {
    const view = render(<AppQueryProvider userId="teacher-a"><><CacheProbe value="teacher-a-data" /><QueryClientCapture /></></AppQueryProvider>);
    await waitFor(() => expect(capturedClient?.getQueryData(queryKeys.dashboard)).toBe("teacher-a-data"));

    view.rerender(<AppQueryProvider userId="teacher-b"><QueryClientCapture /></AppQueryProvider>);

    await waitFor(() => expect(capturedClient?.getQueryData(queryKeys.dashboard)).toBeUndefined());
  });

  it("switches to an identity-keyed client before rendering another account", async () => {
    const view = render(<AppQueryProvider userId="teacher-a"><><QueryClientCapture /><CacheReader /></></AppQueryProvider>);
    await waitFor(() => expect(capturedClient).toBeDefined());
    capturedClient?.setQueryData(["private-teacher-data"], "teacher-a-secret");

    view.rerender(<AppQueryProvider userId="teacher-b"><CacheReader /></AppQueryProvider>);

    expect(screen.getByTestId("private-cache-value").textContent).toBe("empty");
  });

  it("excludes queries marked memory-only from the persisted snapshot", async () => {
    const client = new QueryClient();
    await client.fetchQuery({
      queryKey: ["private-teacher-data"],
      queryFn: async () => ({ student: "Nguyễn Văn A" }),
      meta: { persist: false },
    });
    await client.fetchQuery({ queryKey: queryKeys.dashboard, queryFn: async () => ({ totalLessons: 2 }) });

    const snapshot = dehydrate(client, { shouldDehydrateQuery: shouldPersistQuery });

    expect(snapshot.queries.map((query) => query.queryKey)).toEqual([queryKeys.dashboard]);
  });

  it("restores cached data from localStorage on a fresh mount (no blank screen on revisit)", async () => {
    seedPersistedCache("teacher-a", "persisted-dashboard");

    render(<AppQueryProvider userId="teacher-a"><QueryClientCapture /></AppQueryProvider>);

    await waitFor(
      () => expect(capturedClient?.getQueryData(queryKeys.dashboard)).toBe("persisted-dashboard"),
      { timeout: 3000 },
    );
  });

  it("does not restore another account's persisted cache (buster is scoped per userId)", async () => {
    seedPersistedCache("teacher-a", "teacher-a-secret");

    render(<AppQueryProvider userId="teacher-b"><QueryClientCapture /></AppQueryProvider>);

    await waitFor(() => expect(capturedClient).toBeDefined());
    // teacher-b must never read teacher-a's snapshot.
    await waitFor(() => expect(capturedClient?.getQueryData(queryKeys.dashboard)).toBeUndefined(), { timeout: 3000 });
  });

  it("masks the old account, clears cache and persistence, refreshes server auth, and unsubscribes on sign-out", async () => {
    seedPersistedCache("teacher-a", "teacher-a-secret");
    const view = render(<AppQueryProvider userId="teacher-a"><><QueryClientCapture /><CacheReader /></></AppQueryProvider>);
    await waitFor(() => expect(authMocks.callback).toBeTypeOf("function"));
    capturedClient?.setQueryData(["private-teacher-data"], "teacher-a-secret");

    act(() => authMocks.callback?.("SIGNED_OUT", null));

    expect(screen.queryByTestId("private-cache-value")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("Đang cập nhật phiên đăng nhập");
    expect(capturedClient?.getQueryData(["private-teacher-data"])).toBeUndefined();
    expect(window.localStorage.getItem(PERSIST_KEY)).toBeNull();
    expect(authMocks.replace).toHaveBeenCalledWith("/login");
    expect(authMocks.refresh).toHaveBeenCalledTimes(1);
    view.unmount();
    expect(authMocks.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("masks and refreshes when an auth event announces a different principal", async () => {
    render(<AppQueryProvider userId="teacher-a"><CacheReader /></AppQueryProvider>);
    await waitFor(() => expect(authMocks.callback).toBeTypeOf("function"));

    act(() => authMocks.callback?.("SIGNED_IN", { user: { id: "teacher-b" } }));

    expect(screen.queryByTestId("private-cache-value")).toBeNull();
    expect(authMocks.refresh).toHaveBeenCalledTimes(1);
    expect(authMocks.replace).not.toHaveBeenCalled();
  });

  it.each([
    ["a different principal", { user: { id: "teacher-b" } }],
    ["no principal", null],
  ])("fails closed when INITIAL_SESSION reports %s", async (_label, session) => {
    render(<AppQueryProvider userId="teacher-a"><><QueryClientCapture /><CacheReader /></></AppQueryProvider>);
    await waitFor(() => expect(authMocks.callback).toBeTypeOf("function"));
    capturedClient?.setQueryData(["private-teacher-data"], "teacher-a-secret");

    act(() => authMocks.callback?.("INITIAL_SESSION", session));

    expect(screen.queryByTestId("private-cache-value")).toBeNull();
    expect(capturedClient?.getQueryData(["private-teacher-data"])).toBeUndefined();
    expect(authMocks.refresh).toHaveBeenCalledTimes(1);
    expect(authMocks.replace).not.toHaveBeenCalled();
  });

  it("keeps the cache warm when INITIAL_SESSION confirms the server principal", async () => {
    render(<AppQueryProvider userId="teacher-a"><><QueryClientCapture /><CacheReader /></></AppQueryProvider>);
    await waitFor(() => expect(authMocks.callback).toBeTypeOf("function"));
    capturedClient?.setQueryData(["private-teacher-data"], "teacher-a-secret");

    act(() => authMocks.callback?.("INITIAL_SESSION", { user: { id: "teacher-a" } }));

    expect(screen.getByTestId("private-cache-value")).toBeTruthy();
    expect(capturedClient?.getQueryData(["private-teacher-data"])).toBe("teacher-a-secret");
    expect(authMocks.refresh).not.toHaveBeenCalled();
  });

  it("does not clear or reload for a same-principal token refresh", async () => {
    render(<AppQueryProvider userId="teacher-a"><><QueryClientCapture /><CacheReader /></></AppQueryProvider>);
    await waitFor(() => expect(authMocks.callback).toBeTypeOf("function"));
    capturedClient?.setQueryData(["private-teacher-data"], "teacher-a-secret");

    act(() => authMocks.callback?.("TOKEN_REFRESHED", { user: { id: "teacher-a" } }));

    expect(screen.getByTestId("private-cache-value")).toBeTruthy();
    expect(capturedClient?.getQueryData(["private-teacher-data"])).toBe("teacher-a-secret");
    expect(authMocks.refresh).not.toHaveBeenCalled();
  });

  it("does not accept a stale in-flight private query after the auth epoch changes", async () => {
    let resolve!: (value: string) => void;
    const pending = new Promise<string>((done) => { resolve = done; });
    render(<AppQueryProvider userId="teacher-a"><><QueryClientCapture /><PendingPrivateQuery promise={pending} /></></AppQueryProvider>);
    await waitFor(() => expect(authMocks.callback).toBeTypeOf("function"));

    act(() => authMocks.callback?.("SIGNED_OUT", null));
    await act(async () => { resolve("teacher-a-late-secret"); await pending; });

    expect(capturedClient?.getQueryData(["private-pending"])).toBeUndefined();
    expect(screen.getByRole("status").textContent).toContain("Đang cập nhật phiên đăng nhập");
  });

  it("keeps demo preview network-free by skipping auth subscriptions", () => {
    render(<AppQueryProvider userId="demo-preview"><p>Demo</p></AppQueryProvider>);

    expect(screen.getByText("Demo")).toBeTruthy();
    expect(authMocks.callback).toBeUndefined();
  });
});
