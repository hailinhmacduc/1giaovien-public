import { NextResponse } from "next/server";
import { getBillingMe } from "../../../../lib/billing/service.js";
import { getStoreHome } from "../../../../lib/store/catalog-service.js";
import { storeErrorResponse, toStoreError } from "../../../../lib/store/errors.js";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";

export async function GET() {
  const session = await createServerSupabase();
  const { data: { user } } = await session.auth.getUser();
  // Guests browse the published catalogue through the server-only client; the
  // catalogue service applies the same filters as the RLS read policies.
  const service = createServiceSupabase();
  const reader = user ? session : service;

  try {
    const billing = user ? await getBillingMe(session, user.id) : null;
    const home = await getStoreHome(reader, service, {
      userId: user?.id ?? null,
      proIncluded: billing?.entitlements["store.pro_included"] === "ENABLED",
    });
    return NextResponse.json(home);
  } catch (error) {
    const resolved = toStoreError(error);
    return NextResponse.json(storeErrorResponse(resolved), { status: resolved.status });
  }
}
