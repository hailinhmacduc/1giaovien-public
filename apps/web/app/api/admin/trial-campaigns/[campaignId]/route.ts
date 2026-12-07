import { NextResponse } from "next/server";
import { getAdminManagementApiAccess, getAdminPanelApiAccess } from "../../../../../lib/admin/admin-access.js";
import {
  AdminTrialCampaignServiceError,
  deleteAdminTrialCampaign,
  getAdminTrialCampaign,
  parseAdminTrialCampaignPatch,
  updateAdminTrialCampaign,
} from "../../../../../lib/admin/admin-trial-campaign-service.js";
import { createServiceSupabase } from "../../../../../lib/supabase/service.js";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function errorResponse(error: unknown): NextResponse | null {
  if (!(error instanceof AdminTrialCampaignServiceError)) return null;
  if (error.code === "invalid_input") return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  if (error.code === "not_found") return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (error.code === "already_redeemed") return NextResponse.json({ error: "already_redeemed" }, { status: 409 });
  return NextResponse.json({ error: "internal_error" }, { status: 500 });
}

function queryOptions(request: Request): { page: number; pageSize: number; q: string } | NextResponse {
  const url = new URL(request.url);
  const page = Number(url.searchParams.get("page") ?? "1");
  const pageSize = Number(url.searchParams.get("pageSize") ?? "25");
  const q = url.searchParams.get("q") ?? "";
  if (!Number.isInteger(page) || page < 1 || page > 100_000 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100 || q.length > 80) return NextResponse.json({ error: "invalid_query" }, { status: 400 });
  return { page, pageSize, q };
}

type Context = { params: Promise<{ campaignId: string }> };

export async function GET(request: Request, context: Context): Promise<NextResponse> {
  const session = await createServerSupabase();
  const authorization = await getAdminPanelApiAccess(session);
  if ("error" in authorization) return NextResponse.json({ error: authorization.error }, { status: authorization.error === "unauthorized" ? 401 : 403 });
  const service = createServiceSupabase();
  const { campaignId } = await context.params;
  if (!UUID_PATTERN.test(campaignId)) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  const options = queryOptions(request);
  if (options instanceof NextResponse) return options;
  try {
    return NextResponse.json(await getAdminTrialCampaign(service, campaignId, options));
  } catch (error) {
    const known = errorResponse(error);
    if (known) return known;
    console.error("GET /api/admin/trial-campaigns/:id failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

export async function PATCH(request: Request, context: Context): Promise<NextResponse> {
  const session = await createServerSupabase();
  const authorization = await getAdminManagementApiAccess(session);
  if ("error" in authorization) return NextResponse.json({ error: authorization.error }, { status: authorization.error === "unauthorized" ? 401 : 403 });
  const service = createServiceSupabase();
  const { campaignId } = await context.params;
  if (!UUID_PATTERN.test(campaignId)) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  try {
    return NextResponse.json({ campaign: await updateAdminTrialCampaign(service, campaignId, parseAdminTrialCampaignPatch(body)) });
  } catch (error) {
    const known = errorResponse(error);
    if (known) return known;
    console.error("PATCH /api/admin/trial-campaigns/:id failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

export async function DELETE(_request: Request, context: Context): Promise<NextResponse> {
  const session = await createServerSupabase();
  const authorization = await getAdminManagementApiAccess(session);
  if ("error" in authorization) return NextResponse.json({ error: authorization.error }, { status: authorization.error === "unauthorized" ? 401 : 403 });
  const service = createServiceSupabase();
  const { campaignId } = await context.params;
  if (!UUID_PATTERN.test(campaignId)) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  try {
    return NextResponse.json(await deleteAdminTrialCampaign(service, campaignId));
  } catch (error) {
    const known = errorResponse(error);
    if (known) return known;
    console.error("DELETE /api/admin/trial-campaigns/:id failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
