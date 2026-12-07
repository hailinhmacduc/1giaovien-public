import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import {
  LessonTemplateUseInputError,
  parseReportRequest,
  reportLessonTemplate,
} from "../../../../../lib/lesson-templates/use-service.js";

function serviceCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  return "code" in error && typeof error.code === "string" ? error.code : undefined;
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = await createServerSupabase();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "invalid_json" }, { status: 400 }); }
  let input: { reason: "copyright" | "privacy" | "quality" | "incorrect_metadata" | "other"; details: string };
  try { input = parseReportRequest(body); }
  catch (error) {
    if (error instanceof LessonTemplateUseInputError) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }

  try { return NextResponse.json(await reportLessonTemplate(db, user.id, id, input), { status: 201 }); }
  catch (error) {
    const code = serviceCode(error);
    if (code === "duplicate_report") {
      return NextResponse.json({ error: "duplicate_report" }, { status: 409 });
    }
    if (code === "not_found") {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }
    console.error("POST /api/lesson-templates/[id]/report failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
