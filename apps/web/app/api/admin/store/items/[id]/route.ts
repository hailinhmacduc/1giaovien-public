import { NextResponse } from "next/server";
import { getAdminPanelApiAccess, getStoreManagementApiAccess } from "../../../../../../lib/admin/admin-access.js";
import {
  STORE_ADMIN_BODY_BYTES,
  adminStoreAccessError,
  adminStoreErrorResponse,
  deleteStoreItem,
  getAdminStoreItem,
  parseBoundedJson,
  parseStoreAdminItemInput,
  parseStoreEmptyAction,
  updateStoreItem,
} from "../../../../../../lib/store/admin-service.js";
import { StoreError, toStoreError } from "../../../../../../lib/store/errors.js";
import { withStoreTransaction } from "../../../../../../lib/store/postgres.js";
import { createServerSupabase } from "../../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../../lib/supabase/service.js";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: Context) {
  const session = await createServerSupabase();
  const authorization = await getAdminPanelApiAccess(session);
  if ("error" in authorization) return deniedResponse(authorization.error);
  try {
    const { id } = await context.params;
    assertId(id);
    const { item } = await getAdminStoreItem(createServiceSupabase(), id);
    if (!item) throw new StoreError("STORE_ITEM_NOT_FOUND");
    return NextResponse.json({ item });
  } catch (error) { return errorResponse(error); }
}

export async function PATCH(request: Request, context: Context) {
  const session = await createServerSupabase();
  const authorization = await getStoreManagementApiAccess(session);
  if ("error" in authorization) return deniedResponse(authorization.error);
  try {
    const { id } = await context.params;
    assertId(id);
    const input = parseStoreAdminItemInput(parseBoundedJson(await request.text(), STORE_ADMIN_BODY_BYTES));
    const item = await withStoreTransaction((client) => updateStoreItem(client, id, authorization.access.userId, input));
    return NextResponse.json({ item });
  } catch (error) { return errorResponse(error); }
}

export async function DELETE(request: Request, context: Context) {
  const session = await createServerSupabase();
  const authorization = await getStoreManagementApiAccess(session);
  if ("error" in authorization) return deniedResponse(authorization.error);
  try {
    const { id } = await context.params;
    assertId(id);
    parseStoreEmptyAction(parseBoundedJson(await request.text(), STORE_ADMIN_BODY_BYTES));
    await withStoreTransaction((client) => deleteStoreItem(client, id, authorization.access.userId));
    return NextResponse.json({ deleted: true });
  } catch (error) { return errorResponse(error); }
}

function deniedResponse(error: "unauthorized" | "forbidden") {
  const denied = adminStoreAccessError(error);
  return NextResponse.json(denied.body, { status: denied.status });
}

function errorResponse(error: unknown) {
  const resolved = toStoreError(error);
  return NextResponse.json(adminStoreErrorResponse(resolved), { status: resolved.status });
}

function assertId(id: string): void {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(id)) throw new StoreError("STORE_INVALID_INPUT");
}
