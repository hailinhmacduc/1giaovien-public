import { NextResponse } from "next/server";
import { getAdminManagementApiAccess, getAdminPanelApiAccess } from "../../../../lib/admin/admin-access.js";
import {
  AdminTrialCampaignServiceError,
  createAdminTrialCampaign,
  listAdminTrialCampaigns,
} from "../../../../lib/admin/admin-trial-campaign-service.js";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";
import { createServerSupabase } from "../../../../lib/supabase/server.js";

function errorResponse(error: unknown): NextResponse | null {
  if (!(error instanceof AdminTrialCampaignServiceError)) return null;
  if (error.code === "invalid_input") return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  if (error.code === "not_found") return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (error.code === "already_redeemed") return NextResponse.json({ error: "already_redeemed" }, { status: 409 });
  if (error.code === "code_collision") return NextResponse.json({ error: "code_collision" }, { status: 409 });
  return NextResponse.json({ error: "internal_error" }, { status: 500 });
}

function boundedNumber(value: string | null, fallback: number, max: number): number | null {
  if (value === null || value === "") return fallback;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= max ? parsed : null;
}

export async function GET(request: Request): Promise<NextResponse> {
  const session = await createServerSupabase();
  const authorization = await getAdminPanelApiAccess(session);
  if ("error" in authorization) return NextResponse.json({ error: authorization.error }, { status: authorization.error === "unauthorized" ? 401 : 403 });
  const service = createServiceSupabase();
  const url = new URL(request.url);
  const page = boundedNumber(url.searchParams.get("page"), 1, 100_000);
  const pageSize = boundedNumber(url.searchParams.get("pageSize"), 20, 100);
  const q = url.searchParams.get("q") ?? "";
  if (page === null || pageSize === null || q.length > 80) return NextResponse.json({ error: "invalid_query" }, { status: 400 });
  try {
    return NextResponse.json(await listAdminTrialCampaigns(service, { page, pageSize, q }));
  } catch (error) {
    const known = errorResponse(error);
    if (known) return known;
    console.error("GET /api/admin/trial-campaigns failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  const session = await createServerSupabase();
  const authorization = await getAdminManagementApiAccess(session);
  if ("error" in authorization) return NextResponse.json({ error: authorization.error }, { status: authorization.error === "unauthorized" ? 401 : 403 });
  const service = createServiceSupabase();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  try {
    const result = await createAdminTrialCampaign(service, authorization.access.userId, body as never);
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    const known = errorResponse(error);
    if (known) return known;
    console.error("POST /api/admin/trial-campaigns failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
