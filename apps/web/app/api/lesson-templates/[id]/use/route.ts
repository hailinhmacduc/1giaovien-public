import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import {
  LessonTemplateUseInputError,
  LessonTemplateUseServiceError,
  parseUseRequest,
  useLessonTemplate,
} from "../../../../../lib/lesson-templates/use-service.js";

function serviceCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  return "code" in error && typeof error.code === "string" ? error.code : undefined;
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await createServerSupabase();
  const { data: { user } } = await session.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: unknown = {};
  const rawBody = await request.text();
  if (rawBody.trim()) {
    try { body = JSON.parse(rawBody); } catch { return NextResponse.json({ error: "invalid_json" }, { status: 400 }); }
  }
  const headerKey = request.headers.get("x-idempotency-key")?.trim();
  if (headerKey && body && typeof body === "object" && !Array.isArray(body) && "idempotencyKey" in body && body.idempotencyKey !== headerKey) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  const candidate = headerKey ? { ...(body as Record<string, unknown>), idempotencyKey: headerKey } : body;
  let input: { idempotencyKey: string };
  try { input = parseUseRequest(candidate); }
  catch (error) {
    if (error instanceof LessonTemplateUseInputError) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }

  try {
    const result = await useLessonTemplate(session, user.id, id, input.idempotencyKey);
    return NextResponse.json({
      lesson_plan_id: result.clonedLessonPlanId,
      template_id: result.templateId,
      revision_id: result.revisionId,
      replayed: result.replayed,
      provenance: result.provenance,
    }, { status: result.replayed ? 200 : 201 });
  } catch (error) {
    const code = serviceCode(error);
    if (code === "not_found") return NextResponse.json({ error: "not_found" }, { status: 404 });
    if (code === "auth_required") return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    if (code === "revision_not_ready") return NextResponse.json({ error: "revision_not_ready" }, { status: 409 });
    if (error instanceof LessonTemplateUseServiceError || serviceCode(error)) {
      console.error("POST /api/lesson-templates/[id]/use failed", serviceCode(error));
    } else {
      console.error("POST /api/lesson-templates/[id]/use failed", error);
    }
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
