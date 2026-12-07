import { NextResponse } from "next/server";
import { getAdminPanelApiAccess, getStoreManagementApiAccess } from "../../../../../lib/admin/admin-access.js";
import {
  STORE_ADMIN_BODY_BYTES,
  adminStoreAccessError,
  adminStoreErrorResponse,
  createStoreItem,
  listAdminStore,
  getAdminStorePage,
  parseBoundedJson,
  parseStoreAdminItemInput,
} from "../../../../../lib/store/admin-service.js";
import { toStoreError } from "../../../../../lib/store/errors.js";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../lib/supabase/service.js";

export async function GET(request: Request) {
  const session = await createServerSupabase();
  const authorization = await getAdminPanelApiAccess(session);
  if ("error" in authorization) {
    const denied = adminStoreAccessError(authorization.error);
    return NextResponse.json(denied.body, { status: denied.status });
  }
  try {
    const params = new URL(request.url).searchParams;
    if (params.get("view") === "presentation") return NextResponse.json({ store: await listAdminStore(createServiceSupabase()) });
    return NextResponse.json(await getAdminStorePage(createServiceSupabase(), { page: Number(params.get("page") ?? 1), pageSize: Number(params.get("pageSize") ?? 20), search: params.get("search") ?? "", itemType: params.get("itemType") ?? "ALL", categoryId: params.get("categoryId") ?? "ALL", lifecycleState: params.get("lifecycleState") ?? "ALL" }, authorization.access.userId));
  } catch (error) {
    const resolved = toStoreError(error);
    return NextResponse.json(adminStoreErrorResponse(resolved), { status: resolved.status });
  }
}

export async function POST(request: Request) {
  const session = await createServerSupabase();
  const authorization = await getStoreManagementApiAccess(session);
  if ("error" in authorization) {
    const denied = adminStoreAccessError(authorization.error);
    return NextResponse.json(denied.body, { status: denied.status });
  }
  try {
    const input = parseStoreAdminItemInput(parseBoundedJson(await request.text(), STORE_ADMIN_BODY_BYTES));
    const item = await createStoreItem(createServiceSupabase(), authorization.access.userId, input);
    return NextResponse.json({ item }, { status: 201 });
  } catch (error) {
    const resolved = toStoreError(error);
    return NextResponse.json(adminStoreErrorResponse(resolved), { status: resolved.status });
  }
}
