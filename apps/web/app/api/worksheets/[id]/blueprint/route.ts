import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../lib/supabase/service.js";
import { saveWorksheetBlueprint, WorksheetServiceError } from "../../../../../lib/worksheets/worksheet-service.js";
import { assertEntitlement } from "../../../../../lib/billing/service.js";
import { billingErrorResponse, toBillingError } from "../../../../../lib/billing/errors.js";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    await assertEntitlement(createServiceSupabase(), { userId: user.id, featureKey: "worksheet.create" });
  } catch (error) {
    const resolved = toBillingError(error);
    return NextResponse.json(billingErrorResponse(resolved), { status: resolved.status });
  }
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "invalid_json" }, { status: 400 }); }
  if (!body || typeof body !== "object" || !Number.isInteger((body as { revisionNo?: unknown }).revisionNo) || !("blueprint" in body)) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  const { id } = await context.params;
  const payload = body as { revisionNo: number; blueprint: unknown };
  try {
    const result = await saveWorksheetBlueprint(supabase, user.id, id, payload.revisionNo, payload.blueprint);
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof WorksheetServiceError) {
      const status = error.code === "not_found" ? 404 : error.code === "revision_conflict" ? 409 : 400;
      return NextResponse.json({ error: error.code }, { status });
    }
    console.error("PATCH /api/worksheets/:id/blueprint failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
