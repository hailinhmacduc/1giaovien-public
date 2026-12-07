import React from "react";
import { getBillingMe } from "../../../lib/billing/service.js";
import { getStoreHome, listStoreItems } from "../../../lib/store/catalog-service.js";
import { parseStoreQuery } from "../../../lib/store/input.js";
import type { StoreHomeDto, StoreListDto, StoreQuery } from "../../../lib/store/types.js";
import { createServerSupabase } from "../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../lib/supabase/service.js";
import { StorePage } from "../../../components/store/store-page.js";

const EMPTY_HOME: StoreHomeDto = { banner: null, weekly: [], freeForPro: [], popularServices: [], globalSupportAvailable: false };

function initialStoreQuery(searchParams: Record<string, string | string[] | undefined>): StoreQuery {
  const url = new URL("https://app.1giaovien.local/store");
  for (const [key, value] of Object.entries(searchParams)) {
    if (Array.isArray(value)) value.forEach((entry) => url.searchParams.append(key, entry));
    else if (value) url.searchParams.set(key, value);
  }
  try {
    return parseStoreQuery(url);
  } catch {
    return { q: "", types: [], category: null, accessType: null, page: 1, pageSize: 9 };
  }
}

export default async function StoreRoute({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await createServerSupabase();
  const { data: { user } } = await session.auth.getUser();
  const query = initialStoreQuery(await searchParams);
  const service = createServiceSupabase();
  // A guest has no RLS session and the published catalogue is public data, so
  // the server-only client reads it for them. A signed-in teacher still reads
  // through their own session, where the catalogue policies apply.
  const reader = user ? session : service;
  try {
    const billing = user ? await getBillingMe(session, user.id) : null;
    const access = { userId: user?.id ?? null, proIncluded: billing?.entitlements["store.pro_included"] === "ENABLED" };
    // The storefront is one paginated grid, so page one is rendered on the
    // server instead of arriving through a second client round trip.
    const [home, catalog] = await Promise.all([
      getStoreHome(reader, service, access),
      listStoreItems(reader, service, query, access),
    ]);
    return <StorePage initialHome={home} initialCatalog={catalog} initialQuery={query} signedIn={Boolean(user)} />;
  } catch (error) {
    console.error("StoreRoute failed to load Store home", error);
    const emptyCatalog: StoreListDto = { query, items: [], total: 0, pageCount: 0 };
    return <StorePage initialHome={EMPTY_HOME} initialCatalog={emptyCatalog} initialError initialQuery={query} signedIn={Boolean(user)} />;
  }
}
