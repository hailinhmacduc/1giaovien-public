import { NextResponse } from "next/server";
import { getAdminManagementApiAccess, getAdminPanelApiAccess } from "../../../../lib/admin/admin-access.js";
import {
  AdminPromotionCodeServiceError,
  createAdminPromotionCode,
  listAdminPromotionCodes,
  updateAdminPromotionCode,
} from "../../../../lib/admin/admin-promotion-code-service.js";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";
import { createServerSupabase } from "../../../../lib/supabase/server.js";

function guardResponse(result: { error: "unauthorized" | "forbidden" } | { access: { userId: string } }): NextResponse | null {
  return "error" in result ? NextResponse.json({ error: result.error }, { status: result.error === "unauthorized" ? 401 : 403 }) : null;
}
function serviceError(error: unknown): NextResponse {
  if (error instanceof AdminPromotionCodeServiceError) return NextResponse.json({ error: error.code }, { status: error.code === "not_found" ? 404 : error.code === "code_taken" ? 409 : 400 });
  console.error("admin promotion code route failed", error);
  return NextResponse.json({ error: "internal_error" }, { status: 500 });
}

export async function GET() {
  const session = await createServerSupabase();
  const authorization = await getAdminPanelApiAccess(session);
  const denied = guardResponse(authorization);
  if (denied) return denied;
  try { return NextResponse.json({ promotionCodes: await listAdminPromotionCodes(createServiceSupabase()) }); } catch (error) { return serviceError(error); }
}

export async function POST(request: Request) {
  const session = await createServerSupabase();
  const authorization = await getAdminManagementApiAccess(session);
  const denied = guardResponse(authorization);
  if (denied) return denied;
  if ("error" in authorization) return NextResponse.json({ error: authorization.error }, { status: authorization.error === "unauthorized" ? 401 : 403 });
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "invalid_input" }, { status: 400 }); }
  try {
    const created = await createAdminPromotionCode(createServiceSupabase(), authorization.access.userId, body);
    return NextResponse.json(created, { status: 201 });
  } catch (error) { return serviceError(error); }
}

export async function PATCH(request: Request) {
  const session = await createServerSupabase();
  const authorization = await getAdminManagementApiAccess(session);
  const denied = guardResponse(authorization);
  if (denied) return denied;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "invalid_input" }, { status: 400 }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  const source = body as Record<string, unknown>;
  try {
    const { id: _id, ...patch } = source;
    const promotionCode = await updateAdminPromotionCode(createServiceSupabase(), typeof source.id === "string" ? source.id : "", patch);
    return NextResponse.json({ promotionCode });
  } catch (error) { return serviceError(error); }
}
