import { NextResponse } from "next/server";
import { getAdminPanelApiAccess, getStoreManagementApiAccess } from "../../../../../lib/admin/admin-access.js";
import {
  STORE_ADMIN_BODY_BYTES, adminStoreAccessError, adminStoreErrorResponse, getAdminStoreForm, parseBoundedJson,
  parseStoreCategoryInput, upsertStoreCategory,
} from "../../../../../lib/store/admin-service.js";
import { toStoreError } from "../../../../../lib/store/errors.js";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../lib/supabase/service.js";

export async function GET() {
  const session = await createServerSupabase();
  const authorization = await getAdminPanelApiAccess(session);
  if ("error" in authorization) return deniedResponse(authorization.error);
  try { return NextResponse.json({ categories: (await getAdminStoreForm(createServiceSupabase())).categories }); }
  catch (error) { return errorResponse(error); }
}

export async function POST(request: Request) {
  const session = await createServerSupabase();
  const authorization = await getStoreManagementApiAccess(session);
  if ("error" in authorization) return deniedResponse(authorization.error);
  try {
    const input = parseStoreCategoryInput(parseBoundedJson(await request.text(), STORE_ADMIN_BODY_BYTES));
    const category = await upsertStoreCategory(createServiceSupabase(), authorization.access.userId, input);
    return NextResponse.json({ category }, { status: input.id ? 200 : 201 });
  } catch (error) { return errorResponse(error); }
}

function deniedResponse(error: "unauthorized" | "forbidden") { const denied = adminStoreAccessError(error); return NextResponse.json(denied.body, { status: denied.status }); }
function errorResponse(error: unknown) { const resolved = toStoreError(error); return NextResponse.json(adminStoreErrorResponse(resolved), { status: resolved.status }); }
