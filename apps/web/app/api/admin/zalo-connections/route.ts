import { NextResponse } from "next/server";
import { getAdminPanelApiAccess } from "../../../../lib/admin/admin-access.js";
import { listZaloConnections } from "../../../../lib/admin/zalo-connections-service.js";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  const authorization = await getAdminPanelApiAccess(await createServerSupabase());
  if ("error" in authorization) return NextResponse.json({ error: authorization.error }, { status: authorization.error === "unauthorized" ? 401 : 403 });
  try {
    return NextResponse.json({ connections: await listZaloConnections(createServiceSupabase()) });
  } catch (error) {
    console.error("GET /api/admin/zalo-connections failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
