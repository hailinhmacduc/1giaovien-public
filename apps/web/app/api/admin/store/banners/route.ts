import { NextResponse } from "next/server";
import { getAdminPanelApiAccess, getStoreManagementApiAccess } from "../../../../../lib/admin/admin-access.js";
import {
  STORE_ADMIN_BODY_BYTES, adminStoreAccessError, adminStoreErrorResponse, getAdminStoreBanners, parseBoundedJson,
  parseStoreBannerInput, upsertStoreBanner,
} from "../../../../../lib/store/admin-service.js";
import { toStoreError } from "../../../../../lib/store/errors.js";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../lib/supabase/service.js";

export async function GET() {
  const session = await createServerSupabase(); const authorization = await getAdminPanelApiAccess(session);
  if ("error" in authorization) return deniedResponse(authorization.error);
  try { return NextResponse.json({ banners: await getAdminStoreBanners(createServiceSupabase()) }); } catch (error) { return errorResponse(error); }
}
export async function POST(request: Request) {
  const session = await createServerSupabase(); const authorization = await getStoreManagementApiAccess(session);
  if ("error" in authorization) return deniedResponse(authorization.error);
  try {
    const input = parseStoreBannerInput(parseBoundedJson(await request.text(), STORE_ADMIN_BODY_BYTES));
    const banner = await upsertStoreBanner(createServiceSupabase(), authorization.access.userId, input);
    return NextResponse.json({ banner }, { status: input.id ? 200 : 201 });
  } catch (error) { return errorResponse(error); }
}
function deniedResponse(error: "unauthorized" | "forbidden") { const denied = adminStoreAccessError(error); return NextResponse.json(denied.body, { status: denied.status }); }
function errorResponse(error: unknown) { const resolved = toStoreError(error); return NextResponse.json(adminStoreErrorResponse(resolved), { status: resolved.status }); }
