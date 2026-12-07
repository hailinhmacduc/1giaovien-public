import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";
import { billingErrorResponse, toBillingError } from "../../../../lib/billing/errors.js";
import { isValidApiCycle, isValidPlanKey, type ApiBillingCycle } from "../../../../lib/billing/domain.js";
import { checkoutIdempotencyKey, createBillingOrder } from "../../../../lib/billing/service.js";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: { code: "UNAUTHORIZED", message: "Vui lòng đăng nhập để tiếp tục thanh toán." } }, { status: 401 });
  const rawIdempotencyKey = request.headers.get("Idempotency-Key");
  if (!rawIdempotencyKey?.trim()) return NextResponse.json({ error: { code: "INVALID_INPUT", message: "Thiếu Idempotency-Key cho phiên thanh toán." } }, { status: 400 });
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: { code: "INVALID_INPUT", message: "Dữ liệu thanh toán không hợp lệ." } }, { status: 400 }); }
  const source = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
  const planKey = source.plan_key;
  const billingCycle = source.billing_cycle;
  const promoCode = source.promo_code === undefined || source.promo_code === null ? null : typeof source.promo_code === "string" ? source.promo_code : null;
  if (!isValidPlanKey(planKey) || !isValidApiCycle(billingCycle) || (source.promo_code !== undefined && source.promo_code !== null && promoCode === null)) return NextResponse.json({ error: { code: "INVALID_INPUT", message: "Gói cước hoặc dữ liệu thanh toán không hợp lệ." } }, { status: 400 });
  try {
    const result = await createBillingOrder(createServiceSupabase(), user.id, { planKey, billingCycle: billingCycle as ApiBillingCycle, promoCode, idempotencyKey: checkoutIdempotencyKey(rawIdempotencyKey) });
    return NextResponse.json(result, { status: 201, headers: { "cache-control": "no-store" } });
  } catch (error) {
    const resolved = toBillingError(error);
    if (resolved.status >= 500) console.error("POST /api/billing/checkout failed", { code: resolved.code });
    return NextResponse.json(billingErrorResponse(resolved), { status: resolved.status, headers: { "cache-control": "no-store" } });
  }
}
