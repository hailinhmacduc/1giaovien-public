import { NextResponse } from "next/server";
import { getStoreFulfillmentItem } from "../../../../../../lib/store/catalog-service.js";
import { storeErrorResponse, toStoreError } from "../../../../../../lib/store/errors.js";
import { createStoreFulfillmentDependencies, resolveStoreDownload } from "../../../../../../lib/store/fulfillment-service.js";
import { createServerSupabase } from "../../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../../lib/supabase/service.js";

export async function POST(request: Request, context: { params: Promise<{ itemKey: string }> }) {
  const session = await createServerSupabase();
  const { data: { user } } = await session.auth.getUser();
  if (!user) return storeJson({ error: { code: "STORE_UNAUTHORIZED", message: "Vui lòng đăng nhập." } }, 401);

  const idempotencyKey = request.headers.get("Idempotency-Key")?.trim() ?? "";
  if (!isUuid(idempotencyKey)) return storeJson({ error: { code: "STORE_INVALID_INPUT", message: "STORE_INVALID_INPUT" } }, 400);

  try {
    const { itemKey } = await context.params;
    const serviceDb = createServiceSupabase();
    const item = await getStoreFulfillmentItem(session, serviceDb, itemKey);
    const result = await resolveStoreDownload(createStoreFulfillmentDependencies(serviceDb), user.id, item, idempotencyKey);
    return storeJson(result, 200);
  } catch (error) {
    const resolved = toStoreError(error);
    return storeJson(storeErrorResponse(resolved), resolved.status);
  }
}

function storeJson(body: unknown, status: number): NextResponse {
  const response = NextResponse.json(body, { status });
  response.headers.set("Cache-Control", "no-store");
  return response;
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value);
}
