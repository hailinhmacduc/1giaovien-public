import { NextResponse } from "next/server";
import { getStoreManagementApiAccess } from "../../../../../../../../lib/admin/admin-access.js";
import { deleteStoreItemImage, setStoreItemCoverImage } from "../../../../../../../../lib/store/asset-service.js";
import { StoreError, storeErrorResponse, toStoreError } from "../../../../../../../../lib/store/errors.js";
import { createServerSupabase } from "../../../../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../../../../lib/supabase/service.js";

type ImageParams = { params: Promise<{ id: string; assetId: string }> };

/** Remove one picture from a product's image grid. */
export async function DELETE(_request: Request, context: ImageParams) {
  return handle(context, (service, itemId, assetId) => deleteStoreItemImage(service, itemId, assetId));
}

/** Make one of the product's pictures the cover shown across the Store. */
export async function PATCH(_request: Request, context: ImageParams) {
  return handle(context, (service, itemId, assetId) => setStoreItemCoverImage(service, itemId, assetId));
}

async function handle(
  context: ImageParams,
  action: (service: ReturnType<typeof createServiceSupabase>, itemId: string, assetId: string) => Promise<void>,
) {
  const session = await createServerSupabase();
  const authorization = await getStoreManagementApiAccess(session);
  if ("error" in authorization) {
    return NextResponse.json(
      { error: { code: authorization.error === "unauthorized" ? "STORE_UNAUTHORIZED" : "STORE_FORBIDDEN", message: authorization.error } },
      { status: authorization.error === "unauthorized" ? 401 : 403 },
    );
  }
  try {
    const { id, assetId } = await context.params;
    assertUuid(id);
    assertUuid(assetId);
    await action(createServiceSupabase(), id, assetId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    const resolved = toStoreError(error);
    return NextResponse.json(storeErrorResponse(resolved), { status: resolved.status });
  }
}

function assertUuid(value: string): void {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value)) throw new StoreError("STORE_INVALID_INPUT");
}
