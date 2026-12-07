import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { getAccountEntitlement, hashActivationCode, normalizeActivationCode } from "../../../../lib/licensing/account-entitlement.js";

export const dynamic = "force-dynamic";

function errorCode(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;
  const candidate = error as { code?: unknown; message?: unknown };
  const code = typeof candidate.code === "string" ? candidate.code : "";
  const message = typeof candidate.message === "string" ? candidate.message : "";
  if (code === "42501") return "unauthorized";
  if (/activation_code_(?:invalid|used|expired)/iu.test(message)) return message.match(/activation_code_(?:invalid|used|expired)/iu)?.[0]?.toLowerCase() ?? "activation_code_invalid";
  if (code === "22023") return "activation_code_invalid";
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
    const { error } = await supabase.rpc("redeem_account_activation_code", { p_code_hash: hashActivationCode(normalizedCode) });
    if (error) {
      const code = errorCode(error);
      if (code === "unauthorized") return NextResponse.json({ error: code }, { status: 401 });
      if (code?.startsWith("activation_code_")) return NextResponse.json({ error: code }, { status: 409 });
      console.error("POST /api/license/redeem RPC failed", { code: error.code });
      return NextResponse.json({ error: "internal_error" }, { status: 500 });
    }

    const entitlement = await getAccountEntitlement(user.id);
    if (!entitlement.hasAccess) {
      console.error("POST /api/license/redeem returned no entitlement");
      return NextResponse.json({ error: "internal_error" }, { status: 500 });
    }
    return NextResponse.json({ ok: true, plan: entitlement.plan, status: entitlement.status, startsAt: entitlement.startsAt, expiresAt: entitlement.expiresAt, hasAccess: entitlement.hasAccess });
  } catch (error) {
    const code = errorCode(error);
    if (code === "unauthorized") return NextResponse.json({ error: code }, { status: 401 });
    if (code?.startsWith("activation_code_")) return NextResponse.json({ error: code }, { status: 409 });
    console.error("POST /api/license/redeem failed", { code: error instanceof Error ? error.name : "unknown" });
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
