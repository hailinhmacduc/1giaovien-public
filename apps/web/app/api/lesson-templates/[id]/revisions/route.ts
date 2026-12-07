import { NextResponse } from "next/server";
import {
  ModerationServiceError,
  createTemplateRevision,
  listTemplateRevisions,
  parseTemplateRevisionInput,
} from "../../../../../lib/lesson-templates/moderation-service.js";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../lib/supabase/service.js";

function mapError(error: unknown): NextResponse {
  if (error instanceof ModerationServiceError && error.code === "not_found") return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (error instanceof ModerationServiceError && error.code === "invalid_state") return NextResponse.json({ error: "invalid_state" }, { status: 409 });
  if (error instanceof ModerationServiceError && error.code === "invalid_source") return NextResponse.json({ error: "invalid_source" }, { status: 422 });
  console.error("lesson template revision route failed", error instanceof Error ? error.name : "unknown");
  return NextResponse.json({ error: "internal_error" }, { status: 500 });
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await createServerSupabase();
  const { data: { user } } = await session.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    return NextResponse.json(await listTemplateRevisions(createServiceSupabase(), user.id, id));
  } catch (error) {
    return mapError(error);
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await createServerSupabase();
  const { data: { user } } = await session.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "invalid_json" }, { status: 400 }); }
  const parsed = parseTemplateRevisionInput(body);
  if (!parsed.ok) return NextResponse.json({ error: "invalid_input", issues: parsed.errors }, { status: 400 });
  try {
    const result = await createTemplateRevision(createServiceSupabase(), user.id, id, parsed.value);
    return NextResponse.json({ revision_id: result.revisionId, revision_no: result.revisionNo, status: "DRAFT" }, { status: 201 });
  } catch (error) {
    return mapError(error);
  }
}
