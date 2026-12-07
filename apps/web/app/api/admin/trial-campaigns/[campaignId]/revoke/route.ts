import { NextResponse } from "next/server";
import { getAdminManagementApiAccess } from "../../../../../../lib/admin/admin-access.js";
import { AdminTrialCampaignServiceError, revokeAdminTrialCampaign } from "../../../../../../lib/admin/admin-trial-campaign-service.js";
import { createServiceSupabase } from "../../../../../../lib/supabase/service.js";
import { createServerSupabase } from "../../../../../../lib/supabase/server.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
type Context = { params: Promise<{ campaignId: string }> };

export async function POST(_request: Request, context: Context): Promise<NextResponse> {
  const session = await createServerSupabase();
  const authorization = await getAdminManagementApiAccess(session);
  if ("error" in authorization) return NextResponse.json({ error: authorization.error }, { status: authorization.error === "unauthorized" ? 401 : 403 });
  const { campaignId } = await context.params;
  if (!UUID_PATTERN.test(campaignId)) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  try {
    const campaign = await revokeAdminTrialCampaign(createServiceSupabase(), authorization.access.userId, campaignId);
    return NextResponse.json({ campaign });
  } catch (error) {
    if (error instanceof AdminTrialCampaignServiceError) {
      if (error.code === "not_found") return NextResponse.json({ error: "not_found" }, { status: 404 });
      if (error.code === "invalid_input") return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    }
    console.error("POST /api/admin/trial-campaigns/:id/revoke failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
