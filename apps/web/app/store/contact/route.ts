import { NextResponse } from "next/server";
import { storeErrorResponse, toStoreError } from "../../../lib/store/errors.js";
import { createStoreFulfillmentDependencies, resolveGlobalStoreContact } from "../../../lib/store/fulfillment-service.js";
import { createServerSupabase } from "../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../lib/supabase/service.js";

export async function GET() {
  const session = await createServerSupabase();
  const { data: { user } } = await session.auth.getUser();
  if (!user) return storeJson({ error: { code: "STORE_UNAUTHORIZED", message: "Vui lòng đăng nhập." } }, 401);

  try {
    const serviceDb = createServiceSupabase();
    return contactRedirect(await resolveGlobalStoreContact(createStoreFulfillmentDependencies(serviceDb)));
  } catch (error) {
    const resolved = toStoreError(error);
    return storeJson(storeErrorResponse(resolved), resolved.status);
  }
}

function contactRedirect(destination: URL): NextResponse {
  const response = NextResponse.redirect(destination, 302);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

function storeJson(body: unknown, status: number): NextResponse {
  const response = NextResponse.json(body, { status });
  response.headers.set("Cache-Control", "no-store");
  return response;
}
