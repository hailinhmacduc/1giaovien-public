import { NextResponse } from "next/server";
import { getAdminManagementApiAccess, getAdminPanelApiAccess } from "../../../../lib/admin/admin-access.js";
import {
  ActivationPromotionServiceError,
  getActivationPromotionAdminView,
  updateActivationPromotion,
} from "../../../../lib/admin/activation-promotion-service.js";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";
import { createServerSupabase } from "../../../../lib/supabase/server.js";

function errorResponse(error: unknown): NextResponse {
  if (error instanceof ActivationPromotionServiceError) return NextResponse.json({ error: error.code }, { status: error.status });
  if (error && typeof error === "object") {
    const candidate = error as { code?: unknown; status?: unknown };
    if ((candidate.code === "invalid_input" || candidate.code === "conflict" || candidate.code === "unavailable") && (candidate.status === 400 || candidate.status === 409 || candidate.status === 503)) {
      return NextResponse.json({ error: candidate.code }, { status: candidate.status });
    }
  }
  console.error("activation_promotion_admin_route_failed", error instanceof Error ? error.name : "unknown");
  return NextResponse.json({ error: "unavailable" }, { status: 503 });
}

export async function GET(): Promise<NextResponse> {
  const authorization = await getAdminPanelApiAccess(await createServerSupabase());
  if ("error" in authorization) return NextResponse.json({ error: authorization.error }, { status: authorization.error === "unauthorized" ? 401 : 403 });
  try {
    const promotion = await getActivationPromotionAdminView(createServiceSupabase());
    return NextResponse.json({ promotion }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(request: Request): Promise<NextResponse> {
  const authorization = await getAdminManagementApiAccess(await createServerSupabase());
  if ("error" in authorization) return NextResponse.json({ error: authorization.error }, { status: authorization.error === "unauthorized" ? 401 : 403 });

  let body: unknown;
  try {
    const text = await request.text();
    if (new TextEncoder().encode(text).byteLength > 128_000) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    body = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  const input = body as Record<string, unknown>;
  const revision = input.revision;
  if (!Number.isInteger(revision) || (revision as number) < 1) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  const { revision: _revision, ...draft } = input;
  try {
    const promotion = await updateActivationPromotion(createServiceSupabase(), authorization.access.userId, revision as number, draft);
    return NextResponse.json({ promotion }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}
