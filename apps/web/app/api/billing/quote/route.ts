import { NextResponse } from "next/server";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { billingErrorResponse, toBillingError } from "../../../../lib/billing/errors.js";
import { isValidApiCycle, isValidPlanKey, type ApiBillingCycle } from "../../../../lib/billing/domain.js";
import { quoteBilling } from "../../../../lib/billing/service.js";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: { code: "INVALID_INPUT", message: "Dữ liệu báo giá không hợp lệ." } }, { status: 400 }); }
  const source = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
  const planKey = source.plan_key;
  const billingCycle = source.billing_cycle;
  if (!isValidPlanKey(planKey) || !isValidApiCycle(billingCycle)) return NextResponse.json({ error: { code: "INVALID_INPUT", message: "Gói cước hoặc chu kỳ thanh toán không hợp lệ." } }, { status: 400 });
  const promoCode = source.promo_code === undefined || source.promo_code === null ? null : typeof source.promo_code === "string" ? source.promo_code : null;
  if (source.promo_code !== undefined && source.promo_code !== null && promoCode === null) return NextResponse.json({ error: { code: "INVALID_INPUT", message: "Mã khuyến mãi không hợp lệ." } }, { status: 400 });
  try {
    const service = createServiceSupabase();
    const session = await createServerSupabase();
    const { data: { user } } = await session.auth.getUser();
    const quote = await quoteBilling(service, { planKey, billingCycle: billingCycle as ApiBillingCycle, promoCode }, user?.id ?? null);
    return NextResponse.json(quote, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    const resolved = toBillingError(error);
    if (resolved.status >= 500) console.error("POST /api/billing/quote failed", { code: resolved.code });
    return NextResponse.json(billingErrorResponse(resolved), { status: resolved.status, headers: { "cache-control": "no-store" } });
  }
}
