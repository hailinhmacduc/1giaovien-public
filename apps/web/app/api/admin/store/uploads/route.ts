import { NextResponse } from "next/server";
import { getStoreManagementApiAccess } from "../../../../../lib/admin/admin-access.js";
import { createStoreUploadSession } from "../../../../../lib/store/asset-service.js";
import { StoreError, storeErrorResponse, toStoreError } from "../../../../../lib/store/errors.js";
import { parseStoreUploadInput } from "../../../../../lib/store/input.js";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../lib/supabase/service.js";

export async function POST(request: Request) {
  const session = await createServerSupabase();
  const authorization = await getStoreManagementApiAccess(session);
  if ("error" in authorization) {
    return NextResponse.json(
      { error: { code: authorization.error === "unauthorized" ? "STORE_UNAUTHORIZED" : "STORE_FORBIDDEN", message: authorization.error } },
      { status: authorization.error === "unauthorized" ? 401 : 403 },
    );
  }

  let input;
  try {
    input = parseStoreUploadInput(await request.json());
  } catch (error) {
    const resolved = error instanceof StoreError ? error : new StoreError("STORE_INVALID_INPUT");
    return NextResponse.json(storeErrorResponse(resolved), { status: resolved.status });
  }

  try {
    const service = createServiceSupabase();
    const upload = await createStoreUploadSession(service, authorization.access.userId, input);
    return NextResponse.json({ upload }, { status: 201 });
  } catch (error) {
    const resolved = toStoreError(error);
    return NextResponse.json(storeErrorResponse(resolved), { status: resolved.status });
  }
}
