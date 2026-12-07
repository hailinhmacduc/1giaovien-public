import { NextResponse } from "next/server";
import { parseContributionDeclarations, parseContributionFile, parseContributionInput, parseContributionMetadata } from "../../../lib/lesson-templates/contribution-input.js";
import {
  ContributionInputError,
  ContributionServiceError,
  createContributionFromLesson,
  createContributionUpload,
  listContributions,
} from "../../../lib/lesson-templates/contribution-service.js";
import { createServerSupabase } from "../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../lib/supabase/service.js";

function codeOf(error: unknown): string | undefined {
  return error instanceof ContributionServiceError ? error.code : undefined;
}

function serviceErrorResponse(error: unknown): NextResponse {
  const code = codeOf(error);
  if (error instanceof ContributionInputError) return NextResponse.json({ error: "invalid_input", issues: error.issues }, { status: 400 });
  if (code === "no_organization") return NextResponse.json({ error: "no_organization" }, { status: 403 });
  if (code === "not_found") return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (code === "invalid_source") return NextResponse.json({ error: "invalid_source" }, { status: 422 });
  if (code === "invalid_state") return NextResponse.json({ error: "invalid_state" }, { status: 409 });
  if (code === "share_quota_exceeded") return NextResponse.json({ error: "share_quota_exceeded" }, { status: 429 });
  if (code === "storage_not_private") return NextResponse.json({ error: "storage_privacy_misconfigured" }, { status: 503 });
  console.error("lesson template contribution request failed", code ?? error);
  return NextResponse.json({ error: "internal_error" }, { status: 500 });
}

export async function GET(_request: Request) {
  const session = await createServerSupabase();
  const { data: { user } } = await session.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    return NextResponse.json(await listContributions(createServiceSupabase(), user.id));
  } catch (error) {
    return serviceErrorResponse(error);
  }
}

export async function POST(request: Request) {
  const session = await createServerSupabase();
  const { data: { user } } = await session.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  if (request.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data")) {
    let form: FormData;
    try { form = await request.formData(); } catch { return NextResponse.json({ error: "invalid_form" }, { status: 400 }); }
    const file = form.get("file");
    if (!(file instanceof File)) return NextResponse.json({ error: "missing_file" }, { status: 400 });
    const parsedFile = parseContributionFile(file);
    if (!parsedFile.ok) return NextResponse.json({ error: parsedFile.error }, { status: 400 });
    const metadataValue = form.get("metadata");
    let metadataBody: unknown;
    try { metadataBody = typeof metadataValue === "string" ? JSON.parse(metadataValue) : metadataValue; } catch { return NextResponse.json({ error: "invalid_metadata" }, { status: 400 }); }
    const parsedMetadata = parseContributionMetadata(metadataBody);
    if (!parsedMetadata.ok) return NextResponse.json({ error: "invalid_input", issues: parsedMetadata.errors }, { status: 400 });
    const declarationsValue = form.get("declarations");
    let declarationsBody: unknown;
    try { declarationsBody = typeof declarationsValue === "string" ? JSON.parse(declarationsValue) : declarationsValue; } catch { return NextResponse.json({ error: "invalid_declarations" }, { status: 400 }); }
    const parsedDeclarations = parseContributionDeclarations(declarationsBody);
    if (!parsedDeclarations.ok) return NextResponse.json({ error: "invalid_input", issues: parsedDeclarations.errors }, { status: 400 });
    try {
      const result = await createContributionUpload(createServiceSupabase(), user.id, file, { metadata: parsedMetadata.value });
      return NextResponse.json({ template_id: result.templateId, revision_id: result.revisionId, status: "DRAFT", filename: parsedFile.value.filename }, { status: 201 });
    } catch (error) {
      return serviceErrorResponse(error);
    }
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const parsed = parseContributionInput(body);
  if (!parsed.ok) return NextResponse.json({ error: "invalid_input", issues: parsed.errors }, { status: 400 });
  if (parsed.value.sourceType === "UPLOAD") {
    return NextResponse.json({ error: "upload_required" }, { status: 400 });
  }

  try {
    const result = await createContributionFromLesson(createServiceSupabase(), user.id, parsed.value.lessonPlanId!, parsed.value.metadata);
    return NextResponse.json({ template_id: result.templateId, revision_id: result.revisionId, status: "DRAFT" }, { status: 201 });
  } catch (error) {
    return serviceErrorResponse(error);
  }
}
