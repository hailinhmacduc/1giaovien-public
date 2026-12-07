import { NextResponse } from "next/server";
import { parseContributionFile } from "../../../../../lib/lesson-templates/contribution-input.js";
import {
  ContributionInputError,
  ContributionServiceError,
  createContributionUpload,
} from "../../../../../lib/lesson-templates/contribution-service.js";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../lib/supabase/service.js";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await createServerSupabase();
  const { data: { user } } = await session.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let form: FormData;
  try { form = await request.formData(); } catch { return NextResponse.json({ error: "invalid_form" }, { status: 400 }); }
  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "missing_file" }, { status: 400 });
  const parsed = parseContributionFile(file);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  try {
    const result = await createContributionUpload(createServiceSupabase(), user.id, file, { templateId: id });
    // Storage keys are server-only; the owner receives a display name through GET.
    return NextResponse.json({ template_id: result.templateId, revision_id: result.revisionId, status: "DRAFT", filename: parsed.value.filename }, { status: 201 });
  } catch (error) {
    if (error instanceof ContributionInputError) return NextResponse.json({ error: "invalid_input", issues: error.issues }, { status: 400 });
    if (error instanceof ContributionServiceError && error.code === "not_found") return NextResponse.json({ error: "not_found" }, { status: 404 });
    if (error instanceof ContributionServiceError && error.code === "invalid_state") return NextResponse.json({ error: "invalid_state" }, { status: 409 });
    if (error instanceof ContributionServiceError && error.code === "storage_not_private") return NextResponse.json({ error: "storage_privacy_misconfigured" }, { status: 503 });
    console.error("POST lesson template contribution upload failed", error instanceof Error ? error.name : "unknown");
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
