import { NextResponse } from "next/server";
import { getStoreManagementApiAccess } from "../../../../../../../lib/admin/admin-access.js";
import {
  STORE_ADMIN_BODY_BYTES, adminStoreAccessError, adminStoreErrorResponse, parseBoundedJson, parseStorePublishInput, publishStoreItem,
} from "../../../../../../../lib/store/admin-service.js";
import { StoreError, toStoreError } from "../../../../../../../lib/store/errors.js";
import { withStoreTransaction } from "../../../../../../../lib/store/postgres.js";
import { createServerSupabase } from "../../../../../../../lib/supabase/server.js";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const session = await createServerSupabase();
  const authorization = await getStoreManagementApiAccess(session);
  if ("error" in authorization) {
    const denied = adminStoreAccessError(authorization.error);
    return NextResponse.json(denied.body, { status: denied.status });
  }
  try {
    const { id } = await context.params;
    assertId(id);
    const input = parseStorePublishInput(parseBoundedJson(await request.text(), STORE_ADMIN_BODY_BYTES));
    const item = await withStoreTransaction((client) => publishStoreItem(client, id, authorization.access.userId, input.versionId));
    return NextResponse.json({ item });
  } catch (error) {
    const resolved = toStoreError(error);
    return NextResponse.json(adminStoreErrorResponse(resolved), { status: resolved.status });
  }
}

function assertId(id: string): void {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(id)) throw new StoreError("STORE_INVALID_INPUT");
}
