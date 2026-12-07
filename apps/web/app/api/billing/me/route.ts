import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { billingErrorResponse, toBillingError } from "../../../../lib/billing/errors.js";
import { getBillingMe, getReferralCodeForAppShell } from "../../../../lib/billing/service.js";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const supabase = await createServerSupabase();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return NextResponse.json({ error: { code: "UNAUTHORIZED", message: "Vui lòng đăng nhập." } }, { status: 401 });
  try {
    const includeReferral = new URL(request.url).searchParams.get("includeReferral") === "1";
    const [subscription, referralCode] = await Promise.all([
      getBillingMe(supabase, user.id),
      includeReferral ? getReferralCodeForAppShell(createServiceSupabase(), user.id).catch(() => null) : null,
    ]);
    return NextResponse.json({ subscription, ...(includeReferral ? { referralCode } : {}) }, { headers: { "cache-control": "no-store" } });
  }
  catch (error) { const resolved = toBillingError(error); return NextResponse.json(billingErrorResponse(resolved), { status: resolved.status }); }
}
