import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { billingErrorResponse, toBillingError } from "../../../../lib/billing/errors.js";
import { isValidApiCycle, isValidPlanKey, type ApiBillingCycle } from "../../../../lib/billing/domain.js";
import { schedulePlanChange } from "../../../../lib/billing/service.js";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: { code: "UNAUTHORIZED", message: "Vui lòng đăng nhập." } }, { status: 401 });
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: { code: "INVALID_INPUT", message: "Dữ liệu thay đổi gói không hợp lệ." } }, { status: 400 }); }
  const source = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
  if (!isValidPlanKey(source.plan_key) || !isValidApiCycle(source.billing_cycle)) return NextResponse.json({ error: { code: "INVALID_INPUT", message: "Gói đích hoặc chu kỳ không hợp lệ." } }, { status: 400 });
  try { return NextResponse.json(await schedulePlanChange(supabase, user.id, source.plan_key, source.billing_cycle as ApiBillingCycle)); }
  catch (error) { const resolved = toBillingError(error); return NextResponse.json(billingErrorResponse(resolved), { status: resolved.status }); }
}
