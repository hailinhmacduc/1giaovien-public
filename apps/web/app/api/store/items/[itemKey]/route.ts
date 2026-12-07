import { NextResponse } from "next/server";
import { getBillingMe } from "../../../../../lib/billing/service.js";
import { getStoreItemDetail } from "../../../../../lib/store/catalog-service.js";
import { storeErrorResponse, toStoreError } from "../../../../../lib/store/errors.js";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../lib/supabase/service.js";

export async function GET(request: Request, context: { params: Promise<{ itemKey: string }> }) {
  const session = await createServerSupabase();
  const { data: { user } } = await session.auth.getUser();
  if (!user) return NextResponse.json({ error: { code: "STORE_UNAUTHORIZED", message: "Vui lòng đăng nhập." } }, { status: 401 });

  try {
    const { itemKey } = await context.params;
    const billing = await getBillingMe(session, user.id);
    const result = await getStoreItemDetail(session, createServiceSupabase(), itemKey, {
      userId: user.id,
      proIncluded: billing?.entitlements["store.pro_included"] === "ENABLED",
    });
    return NextResponse.json(result);
  } catch (error) {
    const resolved = toStoreError(error);
    return NextResponse.json(storeErrorResponse(resolved), { status: resolved.status });
  }
}
