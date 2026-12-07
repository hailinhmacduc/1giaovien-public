import { NextResponse } from "next/server";
import { parseContributionInput } from "../../../../lib/lesson-templates/contribution-input.js";
import {
  ContributionInputError,
  ContributionServiceError,
  deleteContribution,
  getContribution,
  updateContributionMetadata,
} from "../../../../lib/lesson-templates/contribution-service.js";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";

function responseFor(error: unknown): NextResponse {
  if (error instanceof ContributionInputError) return NextResponse.json({ error: "invalid_input", issues: error.issues }, { status: 400 });
  if (error instanceof ContributionServiceError && error.code === "not_found") return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (error instanceof ContributionServiceError && error.code === "invalid_state") return NextResponse.json({ error: "invalid_state" }, { status: 409 });
  if (error instanceof ContributionServiceError && error.code === "template_in_use") return NextResponse.json({ error: "template_in_use" }, { status: 409 });
  console.error("lesson template contribution detail failed", error instanceof ContributionServiceError ? error.code : error);
  return NextResponse.json({ error: "internal_error" }, { status: 500 });
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await createServerSupabase();
  const { data: { user } } = await session.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const template = await getContribution(createServiceSupabase(), user.id, id);
    return template ? NextResponse.json({ template }) : NextResponse.json({ error: "not_found" }, { status: 404 });
  } catch (error) {
    return responseFor(error);
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await createServerSupabase();
  const { data: { user } } = await session.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "invalid_json" }, { status: 400 }); }
  // Reuse the strict metadata contract but never allow source/status fields in a patch.
  const parsed = parseContributionInput({ sourceType: "UPLOAD", metadata: body, declarations: { rightsConfirmed: true, privacyConfirmed: true, termsAccepted: true } });
  if (!parsed.ok) return NextResponse.json({ error: "invalid_input", issues: parsed.errors }, { status: 400 });
  try {
    const template = await updateContributionMetadata(createServiceSupabase(), user.id, id, parsed.value.metadata);
    return template ? NextResponse.json({ template }) : NextResponse.json({ error: "not_found" }, { status: 404 });
  } catch (error) {
    return responseFor(error);
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await createServerSupabase();
  const { data: { user } } = await session.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    return NextResponse.json(await deleteContribution(createServiceSupabase(), user.id, id));
  } catch (error) {
    return responseFor(error);
  }
}
