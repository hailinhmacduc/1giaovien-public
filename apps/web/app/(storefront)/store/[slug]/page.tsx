import { notFound } from "next/navigation";
import React from "react";
import { getBillingMe } from "../../../../lib/billing/service.js";
import { StoreDetailPage } from "../../../../components/store/store-detail-page.js";
import { getStoreItemDetail } from "../../../../lib/store/catalog-service.js";
import { StoreError } from "../../../../lib/store/errors.js";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";

export default async function StoreDetailRoute({ params }: { params: Promise<{ slug: string }> }) {
  const session = await createServerSupabase();
  const { data: { user } } = await session.auth.getUser();
  const { slug } = await params;
  const service = createServiceSupabase();
  // Guests read the published catalogue through the server-only client because
  // they carry no RLS session; a teacher reads through their own session.
  const reader = user ? session : service;

  try {
    const billing = user ? await getBillingMe(session, user.id) : null;
    const item = await getStoreItemDetail(reader, service, slug, {
      userId: user?.id ?? null,
      proIncluded: billing?.entitlements["store.pro_included"] === "ENABLED",
    });
    return <StoreDetailPage item={item} relatedItems={item.relatedItems} />;
  } catch (error) {
    if (error instanceof StoreError && error.code === "STORE_ITEM_NOT_FOUND") notFound();
    throw error;
  }
}
