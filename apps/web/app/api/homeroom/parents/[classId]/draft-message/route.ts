import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../../lib/supabase/service.js";
import { withHomeroomPiiNames } from "@soanday/domain";
import { enqueueHomeroomDraft } from "../../../../../../lib/homeroom/ai.js";
import { resolveOrganizationId } from "../../../../../../lib/homeroom/context.js";
import { assertEntitlement } from "../../../../../../lib/billing/service.js";
import { billingErrorResponse, toBillingError } from "../../../../../../lib/billing/errors.js";

/**
 * Generates an AI parent-message DRAFT (docs/08). Only the student display name
 * + minimal facts are sent — never full guardian PII — and that name is listed
 * under `pii_names` so the fast worker pseudonymises it to "HS-1" before the
 * payload reaches the third-party model, then restores it in the draft. The
 * result is a draft the teacher edits before it is (manually) logged; AI never
 * sends anything.
 */
export async function POST(request: Request) {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    await assertEntitlement(createServiceSupabase(), { userId: user.id, featureKey: "homeroom.smart" });
  } catch (error) {
    const resolved = toBillingError(error);
    return NextResponse.json(billingErrorResponse(resolved), { status: resolved.status });
  }

  let body: { message_type?: string; student_display_name?: string; facts?: Record<string, unknown>; tone?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  try {
    const organizationId = await resolveOrganizationId(supabase, user.id);
    const queued = await enqueueHomeroomDraft({
      userId: user.id,
      organizationId,
      task: "parent_message_draft",
      context: withHomeroomPiiNames(
        {
          message_type: body.message_type ?? "general",
          student_display_name: body.student_display_name ?? "học sinh",
          facts: body.facts ?? {},
          tone: body.tone ?? "professional",
        },
        [body.student_display_name],
      ),
    });
    return NextResponse.json(queued, { status: 202 });
  } catch (error) {
    console.error("POST draft-message failed", error);
    return NextResponse.json({ error: "ai_unavailable" }, { status: 502 });
  }
}
