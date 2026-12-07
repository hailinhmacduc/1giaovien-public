import { NextResponse } from "next/server";
import { getStoreFulfillmentItem } from "../../../../../../lib/store/catalog-service.js";
import { storeErrorResponse, toStoreError } from "../../../../../../lib/store/errors.js";
import { createStoreFulfillmentDependencies, resolveStoreDemo } from "../../../../../../lib/store/fulfillment-service.js";
import { createServerSupabase } from "../../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../../lib/supabase/service.js";
import { storeLocalDemoAdapterUrl } from "../../../../../../lib/store/urls.js";

export async function POST(request: Request, context: { params: Promise<{ itemKey: string }> }) {
  const session = await createServerSupabase();
  const { data: { user } } = await session.auth.getUser();
  if (!user) return storeJson({ error: { code: "STORE_UNAUTHORIZED", message: "Vui lòng đăng nhập." } }, 401);

  try {
    const { itemKey } = await context.params;
    const serviceDb = createServiceSupabase();
    const item = await getStoreFulfillmentItem(session, serviceDb, itemKey);
    const resolved = await resolveStoreDemo(createStoreFulfillmentDependencies(serviceDb), user.id, item);
    return storeJson({ url: item.version ? storeLocalDemoAdapterUrl(request, resolved.url, item.id, item.version.id) ?? resolved.url : resolved.url }, 200);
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
