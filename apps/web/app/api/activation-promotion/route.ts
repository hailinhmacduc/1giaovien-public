import { NextResponse } from "next/server";
import { draftToPublicConfig, LEGACY_ACTIVATION_PROMOTION_DRAFT } from "../../../lib/activation-promotion-config.js";
import { getPublicActivationPromotion } from "../../../lib/admin/activation-promotion-service.js";
import { createServiceSupabase } from "../../../lib/supabase/service.js";
import { createServerSupabase } from "../../../lib/supabase/server.js";

export async function GET(): Promise<NextResponse> {
  const session = await createServerSupabase();
  const { data: { user }, error } = await session.auth.getUser();
  if (error || !user) return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: { "cache-control": "no-store" } });

  try {
    const promotion = await getPublicActivationPromotion(createServiceSupabase());
    return NextResponse.json({ promotion }, { headers: { "cache-control": "no-store" } });
  } catch (caught) {
    console.error("activation_promotion_public_fallback", caught instanceof Error ? caught.name : "unknown");
    return NextResponse.json(
      { promotion: draftToPublicConfig(LEGACY_ACTIVATION_PROMOTION_DRAFT, 0, null) },
      { headers: { "cache-control": "no-store" } },
    );
  }
}
