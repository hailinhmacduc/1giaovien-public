import { NextResponse } from "next/server";
import { parseContributionDeclarations } from "../../../../../lib/lesson-templates/contribution-input.js";
import {
  ContributionInputError,
  ContributionServiceError,
  submitContribution,
} from "../../../../../lib/lesson-templates/contribution-service.js";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../lib/supabase/service.js";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await createServerSupabase();
  const { data: { user } } = await session.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let body: unknown = {};
  const raw = await request.text();
  if (raw.trim()) {
    try { body = JSON.parse(raw); } catch { return NextResponse.json({ error: "invalid_json" }, { status: 400 }); }
  }
  const declarations = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>).declarations : undefined;
  const parsed = parseContributionDeclarations(declarations);
  if (!parsed.ok) return NextResponse.json({ error: "invalid_input", issues: parsed.errors }, { status: 400 });
  try {
    const result = await submitContribution(createServiceSupabase(), user.id, id, parsed.value);
    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    if (error instanceof ContributionInputError) return NextResponse.json({ error: "invalid_input", issues: error.issues }, { status: 400 });
    if (error instanceof ContributionServiceError && error.code === "not_found") return NextResponse.json({ error: "not_found" }, { status: 404 });
    if (error instanceof ContributionServiceError && error.code === "invalid_state") return NextResponse.json({ error: "invalid_state" }, { status: 409 });
    if (error instanceof ContributionServiceError && error.code === "invalid_source") return NextResponse.json({ error: "invalid_source" }, { status: 422 });
    if (error instanceof ContributionServiceError && error.code === "share_quota_exceeded") return NextResponse.json({ error: "share_quota_exceeded" }, { status: 429 });
    console.error("POST lesson template contribution submit failed", error instanceof ContributionServiceError ? error.code : error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
