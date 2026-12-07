import type { QueryClient } from "@tanstack/react-query";
import { queryKeys } from "./query-keys.js";

type RouterPrefetcher = { prefetch: (href: string) => void };

type WarmRoute = {
  queryKey: readonly unknown[];
  endpoint: string;
  staleTime?: number;
  memoryOnly?: boolean;
};

const WARM_ROUTES: Record<string, WarmRoute | undefined> = {
  "/dashboard": { queryKey: queryKeys.dashboard, endpoint: "/api/dashboard" },
  "/lessons": { queryKey: queryKeys.lessons, endpoint: "/api/lesson-plans" },
  "/materials": { queryKey: queryKeys.materials, endpoint: "/api/materials", staleTime: 60_000 },
  "/settings": { queryKey: queryKeys.settings, endpoint: "/api/settings", staleTime: 5 * 60_000 },
  "/templates": {
    queryKey: queryKeys.lessonTemplates({ tab: "POPULAR", sort: "POPULAR", limit: 24 }),
    endpoint: "/api/lesson-templates?tab=POPULAR&sort=POPULAR&limit=24",
    memoryOnly: true,
  },
  "/toolkit/quizzes": {
    queryKey: queryKeys.toolkitLessons({ page: 1, limit: 24 }),
    endpoint: "/api/toolkit/lessons?page=1&limit=24",
    memoryOnly: true,
  },
  "/toolkit/slides": {
    queryKey: queryKeys.toolkitLessons({ page: 1, limit: 24 }),
    endpoint: "/api/toolkit/lessons?page=1&limit=24",
    memoryOnly: true,
  },
  "/toolkit/worksheets": {
    queryKey: queryKeys.toolkitLessons({ page: 1, limit: 24 }),
    endpoint: "/api/toolkit/lessons?page=1&limit=24",
    memoryOnly: true,
  },
  "/so-chu-nhiem": {
    queryKey: queryKeys.homeroomClasses,
    endpoint: "/api/homeroom/classes",
    memoryOnly: true,
  },
};

const DEFAULT_WARM_STALE_TIME_MS = 30_000;
const MAX_DATA_WARMUPS = 2;
const MAX_ROUTE_INTENTS = 2;
const ROUTE_INTENT_WINDOW_MS = 1_000;
type WarmupState = { active: number; closed: boolean; routeIntents: Map<string, number> };
const warmupStates = new WeakMap<QueryClient, WarmupState>();

function warmupState(queryClient: QueryClient): WarmupState {
  let state = warmupStates.get(queryClient);
  if (!state) {
    state = { active: 0, closed: false, routeIntents: new Map() };
    warmupStates.set(queryClient, state);
  }
  return state;
}

/** Called only when an identity is revoked or its provider is torn down. */
export function closeAppRouteWarmups(queryClient: QueryClient): void {
  const state = warmupState(queryClient);
  state.closed = true;
  state.routeIntents.clear();
  // QueryClient owns cancellation; each admitted query below consumes its signal.
  void queryClient.cancelQueries();
}

/** Provider setup may repeat in React StrictMode with the same identity client. */
export function openAppRouteWarmups(queryClient: QueryClient): void {
  warmupState(queryClient).closed = false;
}

async function fetchWarmData(endpoint: string, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(endpoint, { cache: "no-store", signal });
  if (!response.ok) throw new Error("navigation_warmup_failed");
  return response.json();
}

/**
 * Warm only routes backed by small, already-cached list/dashboard responses.
 * Creation, generation and editor routes intentionally preload their route
 * code only so pointer intent cannot create background work or queue jobs.
 */
export function warmAppRoute({
  href,
  router,
  queryClient,
}: {
  href: string;
  router: RouterPrefetcher;
  queryClient: QueryClient;
}) {
  const state = warmupState(queryClient);
  if (state.closed) return;
  const now = Date.now();
  for (const [routeHref, admittedAt] of state.routeIntents) {
    if (now - admittedAt >= ROUTE_INTENT_WINDOW_MS) state.routeIntents.delete(routeHref);
  }
  // prefetch returns void: bound admission per time window, not pretend completion.
  if (!state.routeIntents.has(href) && state.routeIntents.size < MAX_ROUTE_INTENTS) {
    state.routeIntents.set(href, now);
    router.prefetch(href);
  }

  const route = WARM_ROUTES[href];
  if (!route) return;
  if (queryClient.getQueryState(route.queryKey)?.fetchStatus === "fetching" || state.active >= MAX_DATA_WARMUPS) return;

  state.active += 1;
  void queryClient.prefetchQuery({
    queryKey: route.queryKey,
    queryFn: ({ signal }) => fetchWarmData(route.endpoint, signal),
    staleTime: route.staleTime ?? DEFAULT_WARM_STALE_TIME_MS,
    meta: route.memoryOnly ? { persist: false } : undefined,
  }).finally(() => { state.active -= 1; });
}
