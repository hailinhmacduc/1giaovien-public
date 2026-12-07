import { NextResponse } from "next/server";
import { getAccountEntitlement, normalizeActivationCode } from "../../../../lib/licensing/account-entitlement.js";
import { PromotionCodeRedemptionError, redeemPromotionCode } from "../../../../lib/licensing/promotion-code-service.js";
import { createServerSupabase } from "../../../../lib/supabase/server.js";

export const dynamic = "force-dynamic";

function errorCode(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;
  const candidate = error as { code?: unknown; message?: unknown };
  if (typeof candidate.code === "string") return candidate.code;
  if (typeof candidate.message === "string" && candidate.message.startsWith("promotion_")) return candidate.message;
  return null;
}

export async function POST(request: Request) {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  const rawCode = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>).code : null;
  const normalizedCode = normalizeActivationCode(rawCode);
  if (!normalizedCode) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  try {
    const redemption = await redeemPromotionCode(supabase, user.id, normalizedCode);
    const entitlement = await getAccountEntitlement(user.id);
    if (!entitlement.hasAccess) return NextResponse.json({ error: "internal_error" }, { status: 500 });
    return NextResponse.json({
      ok: true,
      plan: entitlement.plan,
      status: entitlement.status,
      startsAt: entitlement.startsAt,
      expiresAt: entitlement.expiresAt,
      hasAccess: entitlement.hasAccess,
      promotion: redemption,
    });
  } catch (error) {
    const code = errorCode(error);
    if (error instanceof PromotionCodeRedemptionError || code?.startsWith("promotion_")) {
      if (code === "promotion_unauthorized") return NextResponse.json({ error: code }, { status: 401 });
      return NextResponse.json({ error: code ?? "promotion_code_invalid" }, { status: 409 });
    }
    console.error("POST /api/license/promotion-redeem failed", { code: error instanceof Error ? error.name : "unknown" });
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
