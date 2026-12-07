"use client";

import { QueryClient, QueryClientProvider, defaultShouldDehydrateQuery, type Query } from "@tanstack/react-query";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { createSyncStoragePersister } from "@tanstack/query-sync-storage-persister";
import { useRouter } from "next/navigation";
import React, { useEffect, useRef, useState, type ReactNode } from "react";
import { createBrowserSupabase } from "../lib/supabase/client.js";
import { closeAppRouteWarmups, openAppRouteWarmups } from "../lib/client-data/navigation-warmup.js";

const DEFAULT_STALE_TIME_MS = 90_000;
const DEFAULT_GC_TIME_MS = 15 * 60_000;
// Discard the whole on-disk snapshot once it is a day old so stale data never lingers.
const PERSIST_MAX_AGE_MS = 24 * 60 * 60_000;
const PERSIST_KEY = "sd-rq-cache-v1";
// The demo preview must never touch a real teacher's disk cache.
const DEMO_USER_ID = "demo-preview";

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: DEFAULT_STALE_TIME_MS,
        gcTime: DEFAULT_GC_TIME_MS,
        refetchOnWindowFocus: false,
        refetchOnReconnect: true,
        retry: 1,
      },
    },
  });
}

export function shouldPersistQuery(query: Query): boolean {
  return query.meta?.persist !== false && defaultShouldDehydrateQuery(query);
}

/**
 * localStorage wrapper that swallows every error (SSR, private mode, quota full).
 * Returns undefined off the browser so the persister degrades to a no-op instead of
 * throwing during a server render. A throwing persister would take the whole app down.
 */
function safeLocalStorage(): Storage | undefined {
  if (typeof window === "undefined") return undefined;
  return {
    getItem: (key) => {
      try {
        return window.localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    setItem: (key, value) => {
      try {
        window.localStorage.setItem(key, value);
      } catch {
        // Quota exceeded or storage disabled — skip persisting this snapshot.
      }
    },
    removeItem: (key) => {
      try {
        window.localStorage.removeItem(key);
      } catch {
        // ignore
      }
    },
    clear: () => {},
    key: () => null,
    length: 0,
  } as Storage;
}

/**
 * Browser cache for one authenticated teacher. The React Query cache is persisted to
 * localStorage so revisiting a page (or reopening the app) shows the last data instantly
 * while it revalidates in the background — no blank screen on navigation. The snapshot is
 * scoped per account via `buster: userId`, so a different teacher on the same browser
 * discards the previous account's cache on restore instead of reading it.
 */
function IdentityQueryProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const router = useRouter();
  const [queryClient] = useState(createQueryClient);
  const [persister] = useState(() =>
    createSyncStoragePersister({
      storage: safeLocalStorage(),
      key: PERSIST_KEY,
      throttleTime: 1000,
    }),
  );
  const [authCurrent, setAuthCurrent] = useState(true);
  const invalidated = useRef(false);

  useEffect(() => {
    if (!invalidated.current) openAppRouteWarmups(queryClient);
    const supabase = createBrowserSupabase();
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      // The server layout is the authority that granted this provider access. Browser auth
      // events can only revoke that view: a matching principal keeps the cache warm, while
      // a missing/different INITIAL_SESSION fails closed until the server resolves a new tree.
      const nextUserId = session?.user.id ?? null;
      const principalChanged = nextUserId !== userId;
      if (!principalChanged && event !== "SIGNED_OUT") return;
      if (invalidated.current) return;
      invalidated.current = true;

      // Do not await Supabase work inside its auth callback: supabase-js warns that doing
      // so can deadlock the auth lock. Mask first, cancel/remove old queries and discard the
      // persisted snapshot before asking Next to resolve a fresh server-authenticated tree.
      setAuthCurrent(false);
      closeAppRouteWarmups(queryClient);
      queryClient.clear();
      void persister.removeClient();
      if (event === "SIGNED_OUT") router.replace("/login");
      router.refresh();
    });
    return () => {
      subscription.unsubscribe();
      closeAppRouteWarmups(queryClient);
      queryClient.clear();
    };
  }, [persister, queryClient, router, userId]);

  if (!authCurrent) {
    return <div role="status" className="flex min-h-screen items-center justify-center text-sm text-ink-500">Đang cập nhật phiên đăng nhập…</div>;
  }

  return (
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={{
        persister,
        maxAge: PERSIST_MAX_AGE_MS,
        buster: userId,
        dehydrateOptions: { shouldDehydrateQuery: shouldPersistQuery },
      }}
    >
      {children}
    </PersistQueryClientProvider>
  );
}

function DemoQueryProvider({ children }: { children: ReactNode }) {
  const [queryClient] = useState(createQueryClient);
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

/**
 * The key is the account boundary. React replaces the complete provider subtree before
 * rendering children for another user, so private data from the previous QueryClient can
 * never appear for one render while an effect catches up.
 */
export function AppQueryProvider({ userId, children }: { userId: string; children: ReactNode }) {
  // Demo preview is a throwaway client: no persistence and no Supabase auth subscription.
  if (userId === DEMO_USER_ID) return <DemoQueryProvider>{children}</DemoQueryProvider>;
  return <IdentityQueryProvider key={userId} userId={userId}>{children}</IdentityQueryProvider>;
}
